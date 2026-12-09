const crypto = require('crypto');
const config = require('./config');

const LINE_API_BASE = 'https://api.line.me/v2/bot';

function verifySignature(rawBodyBuffer, signatureHeader) {
  if (!config.LINE_CHANNEL_SECRET) return false;
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', config.LINE_CHANNEL_SECRET)
    .update(rawBodyBuffer)
    .digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signatureHeader), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function lineFetch(endpoint, options = {}) {
  if (!config.LINE_CHANNEL_ACCESS_TOKEN) {
    return { ok: false, skipped: true, error: 'LINE_CHANNEL_ACCESS_TOKEN 未設定' };
  }
  const res = await fetch(`${LINE_API_BASE}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${config.LINE_CHANNEL_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, error: json?.message || text || `HTTP ${res.status}`, data: json };
  }
  return { ok: true, status: res.status, data: json };
}

async function replyMessage(replyToken, messages) {
  const list = Array.isArray(messages) ? messages.slice(0, 5) : [messages];
  return lineFetch('/message/reply', {
    method: 'POST',
    body: JSON.stringify({ replyToken, messages: list })
  });
}

async function pushMessage(to, messages) {
  const list = Array.isArray(messages) ? messages.slice(0, 5) : [messages];
  return lineFetch('/message/push', {
    method: 'POST',
    body: JSON.stringify({ to, messages: list })
  });
}

async function getMemberProfile({ groupId, roomId, userId }) {
  if (!userId || !config.LINE_CHANNEL_ACCESS_TOKEN) return null;
  let endpoint = `/profile/${userId}`;
  if (groupId) {
    endpoint = `/group/${groupId}/member/${userId}`;
  } else if (roomId) {
    endpoint = `/room/${roomId}/member/${userId}`;
  }
  const res = await lineFetch(endpoint, { method: 'GET' });
  if (res.ok && res.data?.displayName) {
    return res.data;
  }
  // 備援嘗試直接抓好友 profile
  if (groupId || roomId) {
    const fallback = await lineFetch(`/profile/${userId}`, { method: 'GET' });
    if (fallback.ok && fallback.data?.displayName) return fallback.data;
  }
  return null;
}

/**
 * 透過 LINE 官方端點驗證前端 LIFF 傳來的 id_token 或 access_token，
 * 防止任何人偽造 userId / displayName 冒充他人或管理員
 */
const verifiedTokenCache = new Map();
async function verifyLiffIdToken(token) {
  if (!token || !config.LIFF_ID) return null;
  const cached = verifiedTokenCache.get(token);
  if (cached && cached.exp * 1000 > Date.now() + 10000) {
    return cached;
  }
  const clientId = String(config.LIFF_ID).split('-')[0];

  // 方式 1：JWT 格式 id_token -> 官方 /oauth2/v2.1/verify
  if (token.split('.').length === 3 && clientId) {
    try {
      const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ id_token: token, client_id: clientId })
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.sub) {
          const verified = {
            userId: data.sub,
            displayName: data.name || '',
            picture: data.picture || '',
            exp: data.exp || Math.floor(Date.now() / 1000) + 300
          };
          verifiedTokenCache.set(token, verified);
          return verified;
        }
      }
    } catch {}
  }

  // 方式 2：LIFF access_token -> 官方 /v2/profile（僅需 profile scope，直接驗證並取得真實身分）
  try {
    const res = await fetch('https://api.line.me/v2/profile', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.userId) return null;
    const verified = {
      userId: data.userId,
      displayName: data.displayName || '',
      picture: data.pictureUrl || '',
      exp: Math.floor(Date.now() / 1000) + 300
    };
    verifiedTokenCache.set(token, verified);
    if (verifiedTokenCache.size > 200) verifiedTokenCache.clear();
    return verified;
  } catch {
    return null;
  }
}

const groupSummaryCache = new Map();
async function getGroupSummary(groupId) {
  if (!groupId || !config.LINE_CHANNEL_ACCESS_TOKEN || !String(groupId).startsWith('C')) return null;
  const cached = groupSummaryCache.get(groupId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const res = await lineFetch(`/group/${groupId}/summary`, { method: 'GET' });
  if (res.ok && res.data?.groupName) {
    groupSummaryCache.set(groupId, { data: res.data, expiresAt: Date.now() + 6 * 3600 * 1000 });
    return res.data;
  }
  return null;
}

module.exports = {
  verifySignature,
  replyMessage,
  pushMessage,
  getMemberProfile,
  getGroupSummary,
  verifyLiffIdToken
};
