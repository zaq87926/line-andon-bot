/**
 * 產線安燈自然語句智慧偵測引擎
 * 支援：
 * 1. 異常名詞 / 現象（異常、SOP1、無法裝配、掉漆、刮傷、卡料、停線、缺料、不良、NG...）
 * 2. 求助 / 處理語氣詞（請協助處理、請協助、請幫忙、請支援、請處理...）
 * 3. 自動擷取站別（如 SOP1、SMT-A線、組裝2站、3號機、包裝站）與異常類別
 */

const DEFAULT_DETECTION_RULES = {
  enabled: true,
  issueKeywords: [
    '異常',
    'SOP1',
    'SOP2',
    'SOP3',
    'SOP',
    '無法裝配',
    '裝配不良',
    '裝不進去',
    '組裝不良',
    '無法組裝',
    '掉漆',
    '刮傷',
    '刮痕',
    '碰傷',
    '壓傷',
    '毛邊',
    '變形',
    '斷裂',
    '龜裂',
    '生鏽',
    '色差',
    '氣泡',
    '起泡',
    '髒污',
    '漏裝',
    '錯料',
    '缺料',
    '斷料',
    '卡料',
    '拋料',
    '停線',
    '停機',
    '故障',
    '當機',
    '異音',
    '漏油',
    '漏氣',
    '連錫',
    '空焊',
    '冷焊',
    '偏移',
    '尺寸超差',
    '公差超標',
    '不良',
    'NG',
    '報廢',
    '治具異常',
    '無法啟動'
  ],
  helpKeywords: [
    '請協助處理',
    '協助處理',
    '請協助',
    '請幫忙處理',
    '請幫忙',
    '幫忙處理',
    '請處理',
    '麻煩處理',
    '麻煩協助',
    '請支援',
    '急需處理',
    '盡速處理',
    '請盡速處理',
    '請確認異常',
    '請過來看看'
  ]
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchKeyword(text, keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return false;
  // 純英數短詞（如 NG、SOP）使用邊界避免誤中英文單字中間，中文直接包含比對
  if (/^[A-Za-z0-9_-]+$/.test(kw)) {
    const re = new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(kw)}(?![A-Za-z])`, 'i');
    return re.test(text);
  }
  return text.toLowerCase().includes(kw.toLowerCase());
}

function inferStation(text) {
  // 優先匹配 SOP1 / SOP-2 / SMT-A線 / 組裝2站 / 包裝1線 / CNC-3號機 / A線 / 2站 等
  const patterns = [
    /\b(SOP[-\s]?\d+[A-Za-z]?)\b/i,
    /(SMT[-\s]?[A-Za-z0-9]+線?)/i,
    /(AOI[檢驗]*站?)/i,
    /([組裝包裝測試塗裝烤漆焊接沖壓射出點膠檢驗]{2,4}[A-Za-z0-9一二三四五六七八九十\-]*[線站區機]?)/,
    /([A-Za-z0-9]+\s*號機)/i,
    /([A-Za-z0-9]+線)/i,
    /(第?[0-9一二三四五六七八九十]+站)/
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) return m[1].replace(/\s+/g, '');
  }
  return '產線現場';
}

function inferCategoryFromText(text) {
  if (/缺料|斷料|補料|備料|錯料|料盤|庫存/i.test(text)) return '缺料';
  if (/漏油|漏氣|工安|冒煙|燒焦|觸電|消防|5S/i.test(text)) return '安全/環境';
  if (/掉漆|刮傷|刮痕|碰傷|壓傷|毛邊|色差|氣泡|起泡|髒污|連錫|空焊|冷焊|尺寸|公差|不良|NG|報廢|品質|外觀|檢驗/i.test(text)) {
    return '品質異常';
  }
  if (/無法裝配|裝配|裝不進去|無法組裝|SOP|治具|換線|參數|漏裝|偏移/i.test(text)) {
    return '製程/其他';
  }
  if (/機台|設備|停線|停機|故障|當機|卡料|拋料|異音|吸嘴|馬達|感測|無法啟動|PLC/i.test(text)) {
    return '設備異常';
  }
  return '設備異常';
}

function inferSeverityFromText(text) {
  if (/停線|停機|緊急|立刻|馬上|急件|嚴重|無法啟動|安全|冒煙|漏電/i.test(text)) return '緊急';
  if (/無法裝配|掉漆|故障|缺料|異常|不良|NG|請協助處理|急需|盡速/i.test(text)) return '高';
  return '一般';
}

/**
 * 偵測自然語句是否應自動開啟安燈
 * @returns {null | { station, category, severity, title, assigneeName, matchedKeywords }}
 */
function detectAndonFromText(rawText, rules = DEFAULT_DETECTION_RULES) {
  if (!rules?.enabled) return null;
  const text = String(rawText || '').trim();
  if (!text || text.length < 2) return null;

  // 避免斜線指令誤觸
  if (text.startsWith('/')) return null;

  const issueHits = [];
  for (const kw of rules.issueKeywords || []) {
    if (matchKeyword(text, kw)) {
      issueHits.push(kw);
    }
  }

  // 額外匹配動態編號如 SOP1, SOP2, SOP-3
  const sopMatch = text.match(/\b(SOP[-\s]?\d+)\b/i);
  if (sopMatch) {
    const tag = sopMatch[1].toUpperCase().replace(/\s+/g, '');
    if (!issueHits.some((k) => k.toUpperCase() === tag)) {
      issueHits.unshift(tag);
    }
  }

  const helpHits = [];
  for (const kw of rules.helpKeywords || []) {
    if (matchKeyword(text, kw)) {
      helpHits.push(kw);
    }
  }

  // 去重（例如「請協助處理」已命中就不再重複列出子字串「請協助」「協助處理」）
  const dedupeHits = (list) => {
    const sorted = [...new Set(list)].sort((a, b) => b.length - a.length);
    const out = [];
    for (const item of sorted) {
      if (!out.some((kept) => kept.toLowerCase().includes(item.toLowerCase()))) {
        out.push(item);
      }
    }
    return out;
  };

  const finalIssues = dedupeHits(issueHits);
  const finalHelps = dedupeHits(helpHits);
  const matchedKeywords = [...finalIssues, ...finalHelps];

  if (matchedKeywords.length === 0) return null;

  let assigneeName = '';
  const cleanedTitle = text
    .replace(/@(\S+)/, (_, name) => {
      assigneeName = name.trim();
      return '';
    })
    .trim();

  return {
    station: inferStation(text),
    category: inferCategoryFromText(text),
    severity: inferSeverityFromText(text),
    title: cleanedTitle.slice(0, 80),
    description: cleanedTitle.length > 80 ? cleanedTitle : '',
    assigneeName,
    matchedKeywords,
    issueHits: finalIssues,
    helpHits: finalHelps
  };
}

module.exports = {
  DEFAULT_DETECTION_RULES,
  detectAndonFromText,
  inferStation,
  inferCategoryFromText
};
