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

// 純知會 / 分享 / FYI 訊息（無要求對方動作與期限時不建待辦，避免洗版）
const FYI_ONLY_PATTERN =
  /(?:供了解|供瞭解|供參考|給您參考|給你參考|給大家參考|請知悉|知悉即可|備查|fyi|僅供參考|如附件圖所說|已更新完畢|已上傳完畢)/i;

const ACTION_REQUEST_PATTERN =
  /(?:請確認|請協助|請幫忙|請處理|請整理|請更新|請提供|請回覆|請回復|請回報|請回傳|請指派|請提出|請寄|請轉給|請安排|請補齊|請檢查|請核對|請準備|要完成|給我|轉給我|麻煩|預計|預期|最遲|最晚|截止|期限|下班前|中午前|\d{1,2}[:：]\d{2}前|\d{1,2}點前)/i;

const TASK_HINT_PATTERN =
  /(?:預計|預期|回覆|回復|回報|回傳|確認|協助|幫忙|處理|整理|更新|提供|寄出|發送|轉給|追蹤|檢查|核對|準備|安排|補齊|完成|提交|提出|指派|聯繫|聯絡|盤點|報價|採購|修改|修正|跟進|明天|明日|後天|今日|今天|下班前|中午前|週[一二三四五六日天]|星期[一二三四五六日天]|禮拜[一二三四五六日天]|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}[日號]?|\d{1,2}:\d{2}|\d{1,2}點)/i;

const MEETING_KEYWORD_PATTERN =
  /(?:開會|會議邀請|討論會|檢討會|協調會|溝通會|例會|週會|周會|月會|早會|晨會|線上會|線上會議|視訊會議|約時間|約個時間|約一下|約下|會議室|在\s*[A-Za-z\d]{2,8}\s*討論|teams|google\s*meet|zoom|meeting|sync\s*up|會議)/i;

const MEETING_PAST_PATTERN =
  /(?:昨天|昨日|前天|上次|上週|上周|上禮拜|之前|剛|剛剛|稍早|先前).{0,8}(?:開會|開完會|會議|討論會|檢討會)|(?:剛開完會|開完會了|剛結束會議|會議結束|昨日會議|昨天會議)/i;

const MEETING_STRONG_INVITE_PATTERN =
  /(?:開會|會議邀請|討論會|檢討會|協調會|例會|週會|周會|月會|早會|晨會|線上會|線上會議|視訊會議|約時間|約個時間|約一下|約下|會議室|在\s*[A-Za-z\d]{2,8}\s*討論|teams|google\s*meet|zoom|meeting)/i;

const MEETING_EXCLUDE_TODO_PATTERN =
  /(?:會議紀錄|會議記錄|會議資料|會議簡報|會議報告|開會紀錄|開會記錄|開會資料|開會簡報|整理會議|補會議|交會議|寄會議|發會議)/i;

/**
 * 取得台北時間 (UTC+8) 的年月日時分與星期，避免 Render UTC 伺服器在半夜 00:00-08:00 日期差一天
 */
function getTaipeiDateParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false
  });
  const parts = {};
  for (const p of fmt.formatToParts(now)) parts[p.type] = p.value;
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    dayOfWeek: dayMap[parts.weekday] ?? 0,
    dateStr: `${parts.year}-${parts.month}-${parts.day}`
  };
}

function taipeiVirtualDate(now = new Date()) {
  const p = getTaipeiDateParts(now);
  return new Date(Date.UTC(p.year, p.month - 1, p.day));
}

function formatDate(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base, days) {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function nextWeekdayDate(base, targetDay, forceNextWeek = false) {
  // targetDay: 0=日, 1=一 ... 6=六
  const cur = base.getUTCDay();
  let diff = targetDay - cur;
  if (diff <= 0) diff += 7;
  if (forceNextWeek && diff < 7 && targetDay > cur) diff += 7;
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

function parseDateInClause(clause, baseDate) {
  // 1. YYYY-MM-DD / YYYY/MM/DD
  const ymd = clause.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(Number(ymd[1]), m - 1, d));
    }
  }

  // 2. MM/DD or M月D日（若無年份且落在 60 天以前，例如 12 月寫 1/6，自動進位為明年）
  const md = clause.match(/(?<!\d)(\d{1,2})[\/月](\d{1,2})[日號]?(?!\d)/);
  if (md) {
    const m = Number(md[1]);
    const d = Number(md[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      let year = baseDate.getUTCFullYear();
      let candidate = new Date(Date.UTC(year, m - 1, d));
      const diffDays = (candidate.getTime() - baseDate.getTime()) / 86400000;
      if (diffDays < -60) {
        candidate = new Date(Date.UTC(year + 1, m - 1, d));
      }
      return candidate;
    }
  }

  // 3. 今天 / 明天 / 後天
  if (/今天|今日|今晚/.test(clause)) return baseDate;
  if (/明天|明日/.test(clause)) return addDays(baseDate, 1);
  if (/後天/.test(clause)) return addDays(baseDate, 2);

  // 4. 週一~週日
  const wk = clause.match(/(本|下)?(?:週|周|星期|禮拜)([一二三四五六日天])/);
  if (wk) {
    const map = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
    return nextWeekdayDate(baseDate, map[wk[2]], wk[1] === '下');
  }

  return null;
}

/**
 * 解析中文預計回覆時間（嚴格以台北時區 Asia/Taipei 基準計算，且分句配對避免抓到「之前押12/10」等歷史日期）
 * 回傳 { dueDate: 'YYYY-MM-DD', expectedReply: '原始/格式化描述', matchedPhrase }
 */
function parseExpectedReply(text, now = new Date()) {
  const baseDate = taipeiVirtualDate(now);
  const rawText = String(text || '').trim();
  if (!rawText) return { dueDate: formatDate(baseDate), expectedReply: '', matchedPhrase: '' };

  // 先分句，避免把前一句歷史日期（例：「之前押12/10完成」）和後一句時間（例：「今天16:00前要完成」）誤拼在一起
  const clauses = rawText
    .split(/[，,。！？!?\n；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const PAST_CONTEXT_RE = /(?:之前|原本|本來|先前|上次|上週|上周|上禮拜|上個月|昨天|昨日|前天|已經|剛才|剛剛|稍早)/;
  const DEADLINE_CUE_RE = /(?:預計|預期|最遲|最晚|截止|期限|押|改到|改為|改期|延至|延到|前要|前須|前需|前完成|前提出|前回覆|前回復|前回報|前回傳|前給我|前交|前提交|前報名|前安排|前更新|下班前|中午前|\d{1,2}[:：]\d{2}前|\d{1,2}點半?前)/;
  const OVERRIDE_CUE_RE = /(?:今天|今日|明天|明日|後天|改到|改為|延至|延到)/;

  let best = null;

  for (let i = 0; i < clauses.length; i++) {
    const c = clauses[i];
    const dateObj = parseDateInClause(c, baseDate);
    const timeStr = parseTimePart(c);
    if (!dateObj && !timeStr) continue;

    const isPastContext = PAST_CONTEXT_RE.test(c) && !OVERRIDE_CUE_RE.test(c);
    const hasDeadlineCue = DEADLINE_CUE_RE.test(c);
    const isPastDate = dateObj && dateObj.getTime() < baseDate.getTime();

    let score = 0;
    if (isPastContext) score -= 20;
    if (isPastDate) score -= 8;
    if (hasDeadlineCue) score += 12;
    if (dateObj && timeStr) score += 5;
    else if (dateObj) score += 2;
    else if (timeStr) score += 3;
    // 越靠後的有效子句越可能是最新期限（例：背景說明 -> 新期限）
    score += i * 0.25;

    if (!best || score > best.score) {
      best = { clause: c, dateObj, timeStr, score, isPastContext };
    }
  }

  // 若全部只有歷史語境（例如「昨天開會的資料可以給我嗎？」），不要拿過去日期當期限
  if (!best || (best.isPastContext && best.score < 0)) {
    return { dueDate: formatDate(baseDate), expectedReply: '', matchedPhrase: '' };
  }

  const dueDate = formatDate(best.dateObj || baseDate);
  const expectedReply = best.timeStr ? `${dueDate} ${best.timeStr}` : (best.dateObj ? dueDate : '');

  // 若整段最後只是單純「預計明天下午3點回覆」這種附註子句，回傳 matchedPhrase 供標題精簡
  const tailClauseMatch = rawText.match(
    /(?:預計|預期)\s*([^，,。\n]{1,24}?)(?:回覆|回復|回報|回傳|完成|給|前|$)/
  );

  return {
    dueDate,
    expectedReply,
    matchedPhrase: tailClauseMatch ? tailClauseMatch[0].trim() : ''
  };
}

function extractMentions(text, { knownMembers = [], lineMentionees = [] } = {}) {
  const mentions = [];
  let stripped = text;
  let mentionAll = false;

  if (Array.isArray(lineMentionees) && lineMentionees.length > 0) {
    const sorted = [...lineMentionees]
      .filter((m) => m.type === 'user' || m.type === 'all' || m.userId)
      .sort((a, b) => b.index - a.index);
    for (const m of sorted) {
      const slice = text.slice(m.index, m.index + m.length);
      if (m.type === 'all' || /^@(?:all|所有人|大家|全體)$/i.test(slice.trim())) {
        mentionAll = true;
      } else {
        const rawName = slice.replace(/^@/, '').trim();
        mentions.unshift({ rawName, userId: m.userId || '' });
      }
      stripped = stripped.slice(0, m.index) + stripped.slice(m.index + m.length);
    }
  }

  if (mentions.length === 0) {
    if (/@(?:all|所有人|大家|全體)(?=[\s,，。：:、@]|$)/i.test(stripped)) {
      mentionAll = true;
      stripped = stripped.replace(/@(?:all|所有人|大家|全體)(?=[\s,，。：:、@]|$)/gi, ' ');
    }
    const sortedMembers = [...knownMembers].sort((a, b) => b.displayName.length - a.displayName.length);
    for (const mem of sortedMembers) {
      const re = new RegExp(`@${mem.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,，。：:、@]|$)`, 'gi');
      if (re.test(stripped)) {
        mentions.push({ rawName: mem.displayName, userId: mem.userId || '' });
        stripped = stripped.replace(re, ' ');
      }
    }
    const regex = /@([^\s,，。：:、@]{1,24})/g;
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      const rawName = match[1].trim();
      if (/^(?:all|所有人|大家|全體)$/i.test(rawName)) {
        mentionAll = true;
      } else {
        mentions.push({ rawName, userId: '' });
      }
    }
    stripped = stripped.replace(regex, ' ');
  }

  return { mentions, stripped, mentionAll };
}

/**
 * 偵測群組內的「會議邀請」自然語句（優先於待辦偵測，命中則不建立待辦！）
 * 範例：
 * - "@Allen @Bryan 明天下午2點開會討論客訴"
 * - "@All 週五 10:00 一樓會議室開品保週會"
 * - "明天下午3點請大家一起線上開會討論良率"
 */
function detectMeetingFromText(rawText, { knownMembers = [], lineMentionees = [], now = new Date() } = {}) {
  const text = String(rawText || '').trim();
  if (!text || text.startsWith('/')) return null;
  if (!MEETING_KEYWORD_PATTERN.test(text)) return null;
  // 若是在指派「整理會議紀錄 / 準備開會簡報」等產出文件工作，應歸類為待辦而非會議邀請
  if (MEETING_EXCLUDE_TODO_PATTERN.test(text)) return null;
  // 排除回憶過去的會議（例如「昨天開會的 PL 資料可以轉給我嗎？」）
  if (MEETING_PAST_PATTERN.test(text)) return null;

  const { mentions, stripped, mentionAll } = extractMentions(text, { knownMembers, lineMentionees });
  const afterMention = stripped.replace(/^[,，：:、\s]+/, '').replace(/\s{2,}/g, ' ').trim();
  if (!afterMention || afterMention.length < 3) return null;

  // 若句子主體是交辦任務（請指派/請更新/轉給我/整理報告）且只是順口提到「XX會議看一下」，應歸類為待辦而非純會議邀請
  const isStrongTaskAssignment =
    /(?:請指派|請更新|請整理|請提供|請補齊|請修正|轉給我|寄給我|給我初稿)/.test(afterMention) &&
    !MEETING_STRONG_INVITE_PATTERN.test(afterMention);
  if (isStrongTaskAssignment) return null;

  const { dueDate, expectedReply } = parseExpectedReply(afterMention, now);
  const hasExplicitAudience = mentions.length > 0 || mentionAll || /大家|各位|同仁|主管們|全員/.test(afterMention);
  if (!hasExplicitAudience && !expectedReply) return null;
  // 若僅出現泛詞「會議」但沒有明確邀約/時間（例如「會議再說」），避免誤判
  if (!MEETING_STRONG_INVITE_PATTERN.test(afterMention) && !expectedReply) return null;

  let location = '';
  const locMatch =
    afterMention.match(/((?:[一二三四五六七八九十\d]+[樓F](?:大|小|[A-Za-z\d])?|[A-Za-z]\d?|第一|第二|第三|大|小)?會議室)/i) ||
    afterMention.match(/在\s*([A-Za-z]?\d{3,5})\s*(?:討論|開會|會議)/i) ||
    afterMention.match(/(Teams|Google\s*Meet|Zoom|線上會議|視訊)/i);
  if (locMatch) location = locMatch[1].trim();

  const seenNames = new Set();
  const invitees = [];
  for (const m of mentions) {
    const matchedMember =
      knownMembers.find((km) => m.userId && km.userId === m.userId) ||
      knownMembers.find(
        (km) =>
          km.displayName.toLowerCase() === m.rawName.toLowerCase() ||
          km.displayName.toLowerCase().includes(m.rawName.toLowerCase()) ||
          m.rawName.toLowerCase().includes(km.displayName.toLowerCase())
      );
    const finalName = matchedMember?.displayName || m.rawName;
    if (!finalName || seenNames.has(finalName)) continue;
    seenNames.add(finalName);
    invitees.push({
      userId: m.userId || matchedMember?.userId || '',
      displayName: finalName
    });
  }

  return {
    title: afterMention.slice(0, 120),
    dueDate,
    scheduledTime: expectedReply || dueDate,
    location,
    invitees,
    allMembers: mentionAll || invitees.length === 0,
    autoDetected: true
  };
}

/**
 * 偵測「@誰誰誰 做什麼事情，預計何時回覆」類型的非安燈交辦待辦
 * 支援單則訊息同時 @多位成員，以及 LINE 原生 event.message.mention.mentionees（含空白姓名如 @Allen 黃偉倫、@Orange Hsu）
 * @returns {null | Array<{ assigneeId, assigneeName, title, dueDate, expectedReply, priority, autoDetected }>}
 */
function detectNonAndonTodosFromText(rawText, { knownMembers = [], lineMentionees = [], now = new Date() } = {}) {
  const text = String(rawText || '').trim();
  if (!text || text.startsWith('/')) return null;

  // 若屬於會議邀請語句，交給會議邀請模組處理，絕不列為待辦事項！
  if (detectMeetingFromText(text, { knownMembers, lineMentionees, now })) return null;

  const { mentions, stripped } = extractMentions(text, { knownMembers, lineMentionees });

  if (mentions.length === 0) return null;

  const afterMention = stripped.replace(/^[,，：:、\s]+/, '').replace(/\s{2,}/g, ' ').trim();
  if (!afterMention || afterMention.length < 3) return null;
  if (IGNORE_CASUAL_PATTERN.test(afterMention)) return null;
  // 過濾純知會／供了解／供參考訊息（沒有動作要求也沒有明確期限時，不建立待辦以免洗版）
  if (FYI_ONLY_PATTERN.test(afterMention) && !ACTION_REQUEST_PATTERN.test(afterMention)) return null;

  const hasHint = TASK_HINT_PATTERN.test(afterMention);
  if (!hasHint && afterMention.length < 6) return null;

  const { dueDate, expectedReply, matchedPhrase } = parseExpectedReply(afterMention, now);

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

  const seenNames = new Set();
  const tasks = [];
  for (const m of mentions) {
    const matchedMember =
      knownMembers.find((km) => m.userId && km.userId === m.userId) ||
      knownMembers.find(
        (km) =>
          km.displayName.toLowerCase() === m.rawName.toLowerCase() ||
          km.displayName.toLowerCase().includes(m.rawName.toLowerCase()) ||
          m.rawName.toLowerCase().includes(km.displayName.toLowerCase())
      );
    const finalName = matchedMember?.displayName || m.rawName;
    if (!finalName || seenNames.has(finalName)) continue;
    seenNames.add(finalName);
    tasks.push({
      assigneeId: m.userId || matchedMember?.userId || '',
      assigneeName: finalName,
      title: title.slice(0, 140),
      dueDate,
      expectedReply: expectedReply || '',
      priority,
      autoDetected: true
    });
  }

  return tasks.length ? tasks : null;
}

function detectNonAndonTodoFromText(rawText, opts = {}) {
  const list = detectNonAndonTodosFromText(rawText, opts);
  return list ? list[0] : null;
}

module.exports = {
  detectNonAndonTodoFromText,
  detectNonAndonTodosFromText,
  detectMeetingFromText,
  extractMentions,
  parseExpectedReply,
  getTaipeiDateParts
};
