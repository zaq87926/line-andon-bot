/**
 * 非安燈事件（一般交辦 / 待辦事項）自然語句偵測引擎
 * 範例：
 * - "@王大明 確認一下B廠報價單，預計明天下午3點回覆"
 * - "@陳小美 幫忙整理本週出貨清單 預計 12/10 17:00 回復"
 * - "@張育誠 更新客訴報告，預計週五下班前回覆"
 * - "@林志明 確認明天的排班表 預計今日中午前回復"
 */

const IGNORE_CASUAL_PATTERN =
  /^(?:謝謝|感謝|收到|了解|瞭解|好的|好喔|好哦|沒問題|辛苦了|早安|午安|晚安|安安|哈+|讚|ok|okay|thanks|thx|roger|got it|\+1|👌|👍|🙏|😄|😂|\s|!|！|。|~|～)+$/i;

const TASK_HINT_PATTERN =
  /(?:預計|預期|回覆|回復|回報|回傳|確認|協助|幫忙|處理|整理|更新|提供|寄出|發送|追蹤|檢查|核對|準備|安排|補齊|完成|提交|聯繫|聯絡|盤點|報價|採購|修改|修正|討論|跟進|明天|明日|後天|今日|今天|下班前|中午前|週[一二三四五六日天]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}[日號]?|\d{1,2}:\d{2}|\d{1,2}點)/i;

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base, days) {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function nextWeekdayDate(base, targetDay) {
  // targetDay: 0=日, 1=一 ... 6=六
  const cur = base.getDay();
  let diff = targetDay - cur;
  if (diff <= 0) diff += 7;
  return addDays(base, diff);
}

function parseTimePart(segment) {
  // 15:30 / 09:00
  const hm = segment.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (hm) {
    let h = Number(hm[1]);
    const m = hm[2];
    if (/下午|晚上|晚間/.test(segment) && h < 12) h += 12;
    return `${String(h).padStart(2, '0')}:${m}`;
  }

  // 下午3點半 / 早上10點 / 15點
  const zh = segment.match(/(上午|早上|中午|下午|晚上|晚間)?\s*(\d{1,2}|[一二兩三四五六七八九十]{1,3})\s*點\s*(半|\d{1,2}分)?/);
  if (zh) {
    const period = zh[1] || '';
    const numMap = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
    let h = /^\d+$/.test(zh[2]) ? Number(zh[2]) : (numMap[zh[2]] || 0);
    if ((period === '下午' || period === '晚上' || period === '晚間') && h > 0 && h < 12) {
      h += 12;
    }
    let min = '00';
    if (zh[3] === '半') min = '30';
    else if (zh[3]) min = String(parseInt(zh[3], 10) || 0).padStart(2, '0');
    return `${String(h).padStart(2, '0')}:${min}`;
  }

  if (/中午前|中午/.test(segment)) return '12:00';
  if (/下班前|下班/.test(segment)) return '17:30';
  if (/早上|上午/.test(segment)) return '10:00';
  if (/下午/.test(segment)) return '15:00';
  if (/今晚|晚上/.test(segment)) return '20:00';
  return '';
}

/**
 * 解析中文預計回覆時間，回傳 { dueDate: 'YYYY-MM-DD', expectedReply: '原始/格式化描述', matchedPhrase }
 */
function parseExpectedReply(text, now = new Date()) {
  // 優先抓取「預計 ... 回覆/回復/回報/完成」或「... 前回覆/回復」
  const clauseMatch =
    text.match(/(?:預計|預期)\s*([^，,。\n]{1,24}?)(?:回覆|回復|回報|回傳|完成|給|前|$)/) ||
    text.match(/((?:今天|今日|明天|明日|後天|本?週[一二三四五六日天]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}[日號]?)[^，,。\n]{0,14}?)(?:前)?(?:回覆|回復|回報|回傳)/);

  const probe = clauseMatch ? clauseMatch[1].trim() : text;
  let dateObj = null;

  // 1. YYYY-MM-DD / YYYY/MM/DD
  const ymd = probe.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    dateObj = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  }

  // 2. MM/DD or M月D日
  if (!dateObj) {
    const md = probe.match(/(\d{1,2})[\/月](\d{1,2})[日號]?/);
    if (md) {
      const m = Number(md[1]);
      const d = Number(md[2]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        dateObj = new Date(now.getFullYear(), m - 1, d);
      }
    }
  }

  // 3. 今天 / 明天 / 後天
  if (!dateObj) {
    if (/今天|今日|今晚/.test(probe)) dateObj = now;
    else if (/明天|明日/.test(probe)) dateObj = addDays(now, 1);
    else if (/後天/.test(probe)) dateObj = addDays(now, 2);
  }

  // 4. 週一~週日
  if (!dateObj) {
    const wk = probe.match(/(?:本|下)?(?:週|星期|禮拜)([一二三四五六日天])/);
    if (wk) {
      const map = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
      dateObj = nextWeekdayDate(now, map[wk[1]]);
    }
  }

  const timeStr = parseTimePart(probe);

  if (!clauseMatch && !dateObj && !timeStr) {
    return { dueDate: formatDate(now), expectedReply: '', matchedPhrase: '' };
  }

  const dueDate = formatDate(dateObj || now);
  const rawLabel = clauseMatch ? clauseMatch[0].trim() : '';
  const expectedReply = timeStr ? `${dueDate} ${timeStr}` : (dateObj ? dueDate : (rawLabel || ''));

  return {
    dueDate,
    expectedReply: expectedReply || rawLabel,
    matchedPhrase: rawLabel
  };
}

/**
 * 偵測「@誰誰誰 做什麼事情，預計何時回覆」類型的非安燈交辦待辦
 * @returns {null | { assigneeName, title, dueDate, expectedReply, priority, autoDetected }}
 */
function detectNonAndonTodoFromText(rawText, { knownMembers = [] } = {}) {
  const text = String(rawText || '').trim();
  if (!text || text.startsWith('/')) return null;

  // 必須包含 @某人
  const mentionMatch = text.match(/@([^\s,，。：:、@]{1,20})/);
  if (!mentionMatch) return null;

  const rawMention = mentionMatch[1].trim();
  // 去掉 @人名 後的實際交辦內容
  const afterMention = text.replace(mentionMatch[0], '').trim().replace(/^[,，：:、\s]+/, '');
  if (!afterMention || afterMention.length < 3) return null;

  // 過濾純打招呼 / 寒暄
  if (IGNORE_CASUAL_PATTERN.test(afterMention)) return null;

  // 若沒有任何任務線索詞（例如「預計/回覆/確認/幫忙/整理/日期」等）且句子過短，不誤判
  const hasHint = TASK_HINT_PATTERN.test(afterMention);
  if (!hasHint && afterMention.length < 6) return null;

  const { dueDate, expectedReply, matchedPhrase } = parseExpectedReply(afterMention);

  // 整理乾淨標題：去掉尾端「，預計...回覆」避免重複（保留核心事項）
  let title = afterMention;
  if (matchedPhrase && title.length > matchedPhrase.length + 3) {
    title = title
      .replace(new RegExp(`[，,。\\s]*${matchedPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[，,。\\s]*$`), '')
      .trim();
  }
  if (!title) title = afterMention;

  let priority = '一般';
  if (/緊急|急件|馬上|立刻|今天內|今日內|盡速/i.test(afterMention)) priority = '緊急';
  else if (/重要|儘快|盡快|明天|下班前/i.test(afterMention)) priority = '高';

  // 若可對應到已知群組成員名稱，優先正規化姓名
  const matchedMember = knownMembers.find(
    (m) =>
      m.displayName.toLowerCase() === rawMention.toLowerCase() ||
      m.displayName.toLowerCase().includes(rawMention.toLowerCase()) ||
      rawMention.toLowerCase().includes(m.displayName.toLowerCase())
  );

  return {
    assigneeId: matchedMember?.userId || '',
    assigneeName: matchedMember?.displayName || rawMention,
    title: title.slice(0, 100),
    dueDate,
    expectedReply: expectedReply || '',
    priority,
    autoDetected: true
  };
}

module.exports = {
  detectNonAndonTodoFromText,
  parseExpectedReply
};
