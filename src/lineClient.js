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

module.exports = {
  verifySignature,
  replyMessage,
  pushMessage,
  getMemberProfile
};
