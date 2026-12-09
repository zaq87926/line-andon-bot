const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const config = require('./src/config');
const {
  store,
  DEFAULT_GROUP_ID,
  ANDON_CATEGORIES,
  SEVERITIES,
  COUNTERMEASURE_TYPES,
  COUNTERMEASURE_STATUSES
} = require('./src/store');
const googleSheets = require('./src/googleSheets');
const scheduler = require('./src/scheduler');
const lineClient = require('./src/lineClient');
const botHandler = require('./src/botHandler');
const flex = require('./src/flexTemplates');

const PUBLIC_DIR = path.join(__dirname, 'public');

// 資料異動時自動防抖同步 Google Sheets
store.onChange(() => {
  googleSheets.scheduleAutoSync(store);
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Pragma': 'no-cache',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Line-Signature, X-Admin-Secret'
  });
  res.end(payload);
}

function sendCsv(res, filename, csvContent) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
  });
  res.end(csvContent);
}

function serveStatic(res, pathname, isProdAuth = false) {
  // 正式環境關閉本機模擬器頁面，根目錄直接導向 LIFF
  if (isProdAuth && (pathname === '/' || pathname === '/simulator.html')) {
    res.writeHead(302, { Location: '/liff.html', 'Cache-Control': 'no-store' });
    res.end();
    return true;
  }
  const safePath = pathname === '/' ? '/simulator.html' : pathname;
  const normalized = path.normalize(safePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, normalized);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'Pragma': 'no-cache'
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Line-Signature, X-Admin-Secret'
    });
    return res.end();
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // ===== 1. LINE Webhook Endpoint =====
  if (pathname === '/webhook' && req.method === 'POST') {
    const rawBody = await readRawBody(req);
    const sig = req.headers['x-line-signature'];

    if (config.isLineConfigured() && !lineClient.verifySignature(rawBody, sig)) {
      return sendJson(res, 401, { ok: false, error: 'Invalid X-Line-Signature' });
    }

    let body = {};
    try {
      body = JSON.parse(rawBody.toString('utf8') || '{}');
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
    }

    // LINE Webhook 驗證請求（events 為空陣列時直接回 200）
    if (!Array.isArray(body.events) || body.events.length === 0) {
      return sendJson(res, 200, { ok: true, message: 'Webhook verified' });
    }

    try {
      const results = await botHandler.handleWebhookEvents(body.events, { simulated: false });
      return sendJson(res, 200, { ok: true, handled: results.length });
    } catch (err) {
      console.error('[Webhook] 處理失敗:', err);
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // ===== 2. 系統設定與狀態 =====
  if (pathname === '/api/config' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      liffId: config.LIFF_ID,
      baseUrl: config.BASE_URL,
      defaultGroupId: DEFAULT_GROUP_ID,
      lineConfigured: config.isLineConfigured(),
      enableAndon: config.ENABLE_ANDON,
      sheetsMode: config.getSheetsMode(),
      categories: ANDON_CATEGORIES,
      severities: SEVERITIES,
      countermeasureTypes: COUNTERMEASURE_TYPES,
      countermeasureStatuses: COUNTERMEASURE_STATUSES
    });
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, status: 'healthy', timestamp: new Date().toISOString() });
  }

  // 共用零信任安全驗證函式：正式環境強制驗證 LINE ID Token，單純加好友不可偷看任何群組資料
  const isProdAuth = config.isLineConfigured() && Boolean(config.LIFF_ID);

  async function resolveApiAccess(requestedGroupId = '') {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = bearerToken || parsedUrl.searchParams.get('idToken') || '';
    const adminSecret = req.headers['x-admin-secret'] || '';
    const hasAdminSecret = Boolean(config.LINE_CHANNEL_SECRET && adminSecret && adminSecret === config.LINE_CHANNEL_SECRET);

    if (hasAdminSecret) {
      return {
        authenticated: true,
        isAdmin: true,
        member: store.db.members[0] || { userId: 'ADMIN', displayName: '系統管理員', role: '跨群組管理員' },
        allowedGroupIds: store.db.groups.map((g) => g.groupId),
        effectiveGroupId: requestedGroupId || 'ALL',
        noGroupAccess: false
      };
    }

    let identity = null;
    if (isProdAuth) {
      if (!token) {
        return { authenticated: false, authRequired: true };
      }
      const verified = await lineClient.verifyLiffIdToken(token);
      if (!verified) {
        return { authenticated: false, authRequired: true, error: 'LINE 登入憑證無效或已過期，請重新開啟 LIFF' };
      }
      // 重要：登入 LIFF 本身絕不賦予任何 groupId，僅綁定已驗證的真實 userId/displayName
      const member = store.upsertMember({
        userId: verified.userId,
        displayName: verified.displayName,
        groupId: ''
      });
      identity = {
        userId: verified.userId,
        displayName: verified.displayName || member?.displayName || '',
        member
      };
    } else {
      const qUserId = parsedUrl.searchParams.get('userId') || '';
      const qName = parsedUrl.searchParams.get('displayName') || '';
      const member =
        store.findMemberExact({ userId: qUserId, displayName: qName }) ||
        store.findMember(qUserId) ||
        store.findMember(qName) ||
        store.db.members[0];
      identity = {
        userId: member?.userId || qUserId,
        displayName: member?.displayName || qName,
        member
      };
    }

    const isAdmin = store.isCrossGroupAdmin({
      userId: identity.userId,
      displayName: identity.displayName
    });
    const allowedGroupIds = isAdmin
      ? store.db.groups.map((g) => g.groupId)
      : store.getMemberGroupIds(identity.member);

    let effectiveGroupId = '__NO_GROUP__';
    let noGroupAccess = false;

    if (isAdmin) {
      effectiveGroupId = requestedGroupId || (store.db.groups.length > 1 ? 'ALL' : store.db.groups[0]?.groupId || DEFAULT_GROUP_ID);
    } else if (allowedGroupIds.length === 0) {
      effectiveGroupId = '__NO_GROUP__';
      noGroupAccess = true;
    } else if (requestedGroupId && allowedGroupIds.includes(requestedGroupId)) {
      effectiveGroupId = requestedGroupId;
    } else {
      effectiveGroupId = allowedGroupIds[0];
    }

    return {
      authenticated: true,
      isAdmin,
      member: identity.member || { userId: identity.userId, displayName: identity.displayName, role: '好友（未驗證群組）' },
      allowedGroupIds,
      effectiveGroupId,
      noGroupAccess
    };
  }

  // ===== 3. 資料讀取 API (LIFF & 模擬器共用，強制驗證 LINE 真實身分與所屬群組權限) =====
  if (pathname === '/api/bootstrap' && req.method === 'GET') {
    const requestedGroupId = parsedUrl.searchParams.get('groupId') || '';
    const access = await resolveApiAccess(requestedGroupId);
    if (!access.authenticated) {
      return sendJson(res, 200, {
        ok: true,
        authRequired: true,
        error: access.error || '',
        config: {
          liffId: config.LIFF_ID,
          lineConfigured: config.isLineConfigured(),
          enableAndon: config.ENABLE_ANDON,
          sheetsMode: config.getSheetsMode(),
          requireLineAuth: isProdAuth
        }
      });
    }

    const { isAdmin, member: activeMember, allowedGroupIds, effectiveGroupId, noGroupAccess } = access;
    console.log(`[Auth] bootstrap user=${activeMember?.displayName || activeMember?.userId} admin=${isAdmin} allowed=${allowedGroupIds.length} eff=${effectiveGroupId} noAccess=${noGroupAccess}`);
    const visibleGroups = isAdmin
      ? store.db.groups
      : store.db.groups.filter((g) => allowedGroupIds.includes(g.groupId));

    const currentGroup = noGroupAccess
      ? { groupId: '__NO_GROUP__', name: '尚未驗證任何所屬群組' }
      : store.db.groups.find((g) => g.groupId === effectiveGroupId) || {
          groupId: effectiveGroupId,
          name: effectiveGroupId === 'ALL' ? '全部群組（跨群組總覽）' : effectiveGroupId
        };

    const members = noGroupAccess
      ? [activeMember]
      : isAdmin
        ? store.listMembers('ALL')
        : store.listMembers(effectiveGroupId);

    const emptyStats = {
      andon: { total: 0, open: 0, inProgress: 0, active: 0, resolved: 0, dismissed: 0, avgResolutionMinutes: 0 },
      countermeasure: { total: 0, planned: 0, inProgress: 0, verifying: 0, verified: 0, active: 0, overdue: 0, closureRate: 100 },
      todo: { total: 0, pending: 0, inProgress: 0, pendingReview: 0, remaining: 0, done: 0, completionRate: 100 },
      meeting: { total: 0, open: 0, cancelled: 0 },
      byCategory: [],
      byStation: [],
      byMember: [],
      sync: { mode: config.getSheetsMode(), lastSyncMessage: '尚未驗證群組權限' }
    };

    return sendJson(res, 200, {
      ok: true,
      authRequired: false,
      noGroupAccess,
      groupId: effectiveGroupId,
      currentGroup,
      isCrossGroupAdmin: isAdmin,
      crossGroupAdmins: isAdmin ? store.getCrossGroupAdmins() : [],
      groups: visibleGroups,
      members,
      currentUser: activeMember,
      personal: noGroupAccess
        ? { member: activeMember, remainingTodos: [], doneCount: 0, totalTodoCount: 0, activeAndons: [], activeCountermeasures: [], unclaimedAndons: [], pendingMeetings: [] }
        : store.getPersonalSummary({
            userId: activeMember?.userId,
            displayName: activeMember?.displayName,
            groupId: effectiveGroupId
          }),
      andons: noGroupAccess ? [] : store.listAndons({ groupId: effectiveGroupId }),
      dismissedAndons: noGroupAccess ? [] : store.listAndons({ groupId: effectiveGroupId, status: 'dismissed' }),
      countermeasures: noGroupAccess ? [] : store.listCountermeasures({ groupId: effectiveGroupId }),
      todos: noGroupAccess ? [] : store.listTodos({ groupId: effectiveGroupId }),
      meetings: noGroupAccess ? [] : store.listMeetings({ groupId: effectiveGroupId }),
      stats: noGroupAccess ? emptyStats : store.getStats(effectiveGroupId),
      detectionRules: noGroupAccess ? { enabled: true, issueKeywords: [], helpKeywords: [] } : store.getDetectionRules(),
      privateInbox: store.listSimulatedPrivate(activeMember?.userId),
      categories: ANDON_CATEGORIES,
      severities: SEVERITIES,
      countermeasureTypes: COUNTERMEASURE_TYPES,
      countermeasureStatuses: COUNTERMEASURE_STATUSES,
      config: {
        liffId: config.LIFF_ID,
        lineConfigured: config.isLineConfigured(),
        enableAndon: config.ENABLE_ANDON,
        sheetsMode: config.getSheetsMode(),
        requireLineAuth: isProdAuth
      }
    });
  }

  if (pathname === '/api/admin/cross-group-admins' && req.method === 'PATCH') {
    const access = await resolveApiAccess();
    if (!access.authenticated || !access.isAdmin) {
      return sendJson(res, 403, { ok: false, error: '僅限跨群組管理員修改權限名單' });
    }
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    if (body.add) store.addCrossGroupAdmin(body.add);
    if (body.remove) store.removeCrossGroupAdmin(body.remove);
    return sendJson(res, 200, { ok: true, crossGroupAdmins: store.getCrossGroupAdmins() });
  }

  if (pathname === '/api/stats' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    return sendJson(res, 200, { ok: true, stats: store.getStats(access.effectiveGroupId) });
  }

  // ===== 3.5 自動安燈偵測規則 API =====
  if (pathname === '/api/detection-rules' && req.method === 'GET') {
    const access = await resolveApiAccess();
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    return sendJson(res, 200, { ok: true, rules: store.getDetectionRules() });
  }

  if (pathname === '/api/detection-rules' && req.method === 'PATCH') {
    const access = await resolveApiAccess();
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無修改權限' });
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    if (body.addKeyword) {
      const rules = store.addDetectionKeyword(body.addKeyword, body.bucket || 'issueKeywords');
      return sendJson(res, 200, { ok: true, rules });
    }
    if (body.removeKeyword) {
      const rules = store.removeDetectionKeyword(body.removeKeyword, body.bucket || 'issueKeywords');
      return sendJson(res, 200, { ok: true, rules });
    }
    const rules = store.updateDetectionRules(body);
    return sendJson(res, 200, { ok: true, rules });
  }

  // ===== 4. 成員登入註冊 (正式環境需驗證 Token，僅更新名稱，絕不授予 groupId 權限) =====
  if (pathname === '/api/members' && req.method === 'POST') {
    const access = await resolveApiAccess();
    if (isProdAuth && !access.authenticated) {
      return sendJson(res, 401, { ok: false, error: '需要 LINE 登入憑證' });
    }
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const member = store.upsertMember({
      userId: isProdAuth ? access.member.userId : body.userId,
      displayName: isProdAuth ? (access.member.displayName || body.displayName) : body.displayName,
      role: body.role || '產線成員',
      groupId: ''
    });
    return sendJson(res, 201, { ok: true, member });
  }

  // ===== 5. 安燈 CRUD API =====
  if (pathname === '/api/andons' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    const status = parsedUrl.searchParams.get('status') || 'all';
    const category = parsedUrl.searchParams.get('category') || 'all';
    return sendJson(res, 200, { ok: true, andons: store.listAndons({ groupId: access.effectiveGroupId, status, category }) });
  }

  if (pathname === '/api/andons' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const access = await resolveApiAccess(body.groupId || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無操作權限' });
    body.groupId = access.effectiveGroupId === 'ALL' ? (body.groupId || store.db.groups[0]?.groupId) : access.effectiveGroupId;
    const created = store.createAndon(body);
    if (body.notifyGroup && config.isLineConfigured() && created.groupId && created.groupId !== DEFAULT_GROUP_ID) {
      lineClient.pushMessage(created.groupId, [flex.buildAndonCard(created, created.groupId)]).catch(() => {});
    }
    return sendJson(res, 201, { ok: true, andon: created, stats: store.getStats(created.groupId) });
  }

  function hasGroupAccess(access, targetGroupId) {
    if (!access?.authenticated || access.noGroupAccess) return false;
    if (access.isAdmin) return true;
    return Boolean(targetGroupId && Array.isArray(access.allowedGroupIds) && access.allowedGroupIds.includes(targetGroupId));
  }

  const andonIdMatch = pathname.match(/^\/api\/andons\/(AD-\d+)$/i);
  if (andonIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const existing = store.getAndon(andonIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到安燈項目' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (body.status === 'resolved' && !store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, {
        ok: false,
        error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能將安燈 ${existing.id} 復歸結案`
      });
    }
    const updated = store.updateAndon(andonIdMatch[1], body);
    return sendJson(res, 200, { ok: true, andon: updated, stats: store.getStats(updated.groupId) });
  }

  if (andonIdMatch && req.method === 'DELETE') {
    const existing = store.getAndon(andonIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到安燈項目' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無操作權限' });
    if (!store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, { ok: false, error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能刪除` });
    }
    store.deleteAndon(andonIdMatch[1]);
    return sendJson(res, 200, { ok: true });
  }

  // ===== 5.5 改善對策追蹤 CRUD API =====
  if (pathname === '/api/countermeasures' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    const andonId = parsedUrl.searchParams.get('andonId') || '';
    const status = parsedUrl.searchParams.get('status') || 'all';
    const type = parsedUrl.searchParams.get('type') || 'all';
    const overdueOnly = parsedUrl.searchParams.get('overdueOnly') === 'true';
    return sendJson(res, 200, {
      ok: true,
      countermeasures: store.listCountermeasures({ groupId: access.effectiveGroupId, andonId, status, type, overdueOnly })
    });
  }

  if (pathname === '/api/countermeasures' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    if (!body.andonId) return sendJson(res, 400, { ok: false, error: '請指定關聯安燈單號 (andonId)' });
    const parentAndon = store.getAndon(body.andonId);
    const targetGid = parentAndon?.groupId || body.groupId || '';
    const access = await resolveApiAccess(targetGid);
    if (!hasGroupAccess(access, targetGid || access.effectiveGroupId)) {
      return sendJson(res, 403, { ok: false, error: '無操作權限' });
    }
    body.groupId = parentAndon?.groupId || (access.effectiveGroupId === 'ALL' ? (body.groupId || store.db.groups[0]?.groupId) : access.effectiveGroupId);
    const created = store.createCountermeasure(body);
    return sendJson(res, 201, { ok: true, countermeasure: created, stats: store.getStats(created.groupId) });
  }

  const cmIdMatch = pathname.match(/^\/api\/countermeasures\/(CM-\d+)$/i);
  if (cmIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const existing = store.getCountermeasure(cmIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到改善對策項目' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (body.status === 'verified' && !store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, {
        ok: false,
        error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能驗證結案（負責人請先改為「效果確認中」）`
      });
    }
    const updated = store.updateCountermeasure(cmIdMatch[1], body);
    return sendJson(res, 200, { ok: true, countermeasure: updated, stats: store.getStats(updated.groupId) });
  }

  if (cmIdMatch && req.method === 'DELETE') {
    const existing = store.getCountermeasure(cmIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到改善對策項目' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無操作權限' });
    if (!store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, { ok: false, error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能刪除` });
    }
    store.deleteCountermeasure(cmIdMatch[1]);
    return sendJson(res, 200, { ok: true });
  }

  // ===== 6. 待辦事項 CRUD API =====
  if (pathname === '/api/todos' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    const status = parsedUrl.searchParams.get('status') || 'all';
    const assigneeId = parsedUrl.searchParams.get('assigneeId') || '';
    return sendJson(res, 200, { ok: true, todos: store.listTodos({ groupId: access.effectiveGroupId, status, assigneeId }) });
  }

  if (pathname === '/api/todos' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const access = await resolveApiAccess(body.groupId || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無操作權限' });
    body.groupId = access.effectiveGroupId === 'ALL' ? (body.groupId || store.db.groups[0]?.groupId) : access.effectiveGroupId;
    const created = store.createTodo(body);
    return sendJson(res, 201, { ok: true, todo: created, stats: store.getStats(created.groupId) });
  }

  const todoIdMatch = pathname.match(/^\/api\/todos\/(TD-\d+)$/i);
  if (todoIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const existing = store.getTodo(todoIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到待辦事項' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (body.status === 'done' && !store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, {
        ok: false,
        error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能結案，負責人請點「回報完成待驗收」`
      });
    }
    const updated = store.updateTodo(todoIdMatch[1], body);
    return sendJson(res, 200, { ok: true, todo: updated, stats: store.getStats(updated.groupId) });
  }

  if (todoIdMatch && req.method === 'DELETE') {
    const existing = store.getTodo(todoIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到待辦事項' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (!store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, { ok: false, error: `僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能刪除` });
    }
    store.deleteTodo(todoIdMatch[1]);
    return sendJson(res, 200, { ok: true });
  }

  // ===== 6.5 會議邀請 CRUD & 接受/改期 API（嚴格群組隔離，絕不列為待辦）=====
  if (pathname === '/api/meetings' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無檢視權限' });
    const status = parsedUrl.searchParams.get('status') || 'all';
    return sendJson(res, 200, { ok: true, meetings: store.listMeetings({ groupId: access.effectiveGroupId, status }) });
  }

  if (pathname === '/api/meetings' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const access = await resolveApiAccess(body.groupId || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無操作權限' });
    const targetGid = access.effectiveGroupId === 'ALL'
      ? (body.groupId && body.groupId !== 'ALL' ? body.groupId : store.db.groups[0]?.groupId)
      : access.effectiveGroupId;
    const created = store.createMeeting({
      ...body,
      groupId: targetGid,
      organizerId: access.member?.userId || body.organizerId,
      organizerName: access.member?.displayName || body.organizerName
    });
    if (body.notifyGroup && config.isLineConfigured() && created.groupId && created.groupId !== DEFAULT_GROUP_ID) {
      lineClient.pushMessage(created.groupId, [flex.buildMeetingCard(created, created.groupId)]).catch(() => {});
    }
    return sendJson(res, 201, { ok: true, meeting: created, stats: store.getStats(created.groupId) });
  }

  const meetingRespondMatch = pathname.match(/^\/api\/meetings\/(MT-\d+)\/respond$/i);
  if (meetingRespondMatch && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const existing = store.getMeeting(meetingRespondMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到會議邀請' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    const updated = store.respondMeeting(existing.id, {
      userId: access.member?.userId,
      displayName: access.member?.displayName,
      status: body.status === 'declined' ? 'declined' : 'accepted',
      proposedTime: body.proposedTime || '',
      note: body.note || ''
    });
    return sendJson(res, 200, { ok: true, meeting: updated });
  }

  const meetingIdMatch = pathname.match(/^\/api\/meetings\/(MT-\d+)$/i);
  if (meetingIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const existing = store.getMeeting(meetingIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到會議邀請' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (!store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, { ok: false, error: `僅限發起人【${existing.organizerName}】（或管理員）才能修改或取消此會議` });
    }
    const updated = store.updateMeeting(existing.id, body);
    return sendJson(res, 200, { ok: true, meeting: updated });
  }

  if (meetingIdMatch && req.method === 'DELETE') {
    const existing = store.getMeeting(meetingIdMatch[1]);
    if (!existing) return sendJson(res, 404, { ok: false, error: '找不到會議邀請' });
    const access = await resolveApiAccess(existing.groupId);
    if (!hasGroupAccess(access, existing.groupId)) return sendJson(res, 403, { ok: false, error: '無跨群組操作權限' });
    if (!store.canCloseItem(access.member, existing)) {
      return sendJson(res, 403, { ok: false, error: `僅限發起人【${existing.organizerName}】（或管理員）才能刪除` });
    }
    store.deleteMeeting(existing.id);
    return sendJson(res, 200, { ok: true });
  }

  // ===== 7. Google Sheets 手動同步/回載、早會晨報 & CSV 匯出 =====
  if (pathname === '/api/sync/sheets' && req.method === 'POST') {
    const access = await resolveApiAccess();
    if (!access.authenticated || access.noGroupAccess) {
      return sendJson(res, 403, { ok: false, error: '請先驗證 LINE 群組身分才能同步試算表' });
    }
    const result = await googleSheets.syncNow(store);
    return sendJson(res, result.ok ? 200 : 502, result);
  }

  if (pathname === '/api/sync/restore' && req.method === 'POST') {
    const access = await resolveApiAccess();
    if (!access.authenticated || !access.isAdmin) {
      return sendJson(res, 403, { ok: false, error: '僅限跨群組管理員執行雲端還原' });
    }
    const result = await googleSheets.restoreIfConfigured(store);
    return sendJson(res, result.ok ? 200 : 502, result);
  }

  if (pathname === '/api/admin/export-snapshot' && req.method === 'GET') {
    const access = await resolveApiAccess();
    if (!access.authenticated || !access.isAdmin) {
      return sendJson(res, 403, { ok: false, error: '需要管理員權限或 X-Admin-Secret' });
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(store.exportSnapshot());
  }

  if (pathname === '/api/admin/import-snapshot' && req.method === 'POST') {
    const access = await resolveApiAccess();
    if (!access.authenticated || !access.isAdmin) {
      return sendJson(res, 403, { ok: false, error: '需要管理員權限或 X-Admin-Secret' });
    }
    const raw = (await readRawBody(req)).toString('utf8') || '{}';
    const ok = store.importSnapshot(raw);
    if (!ok) return sendJson(res, 400, { ok: false, error: '無效的快照格式' });
    const syncRes = await googleSheets.syncNow(store);
    return sendJson(res, 200, { ok: true, restored: true, sync: syncRes, stats: store.getStats('ALL') });
  }

  if (pathname === '/api/report/send' && req.method === 'POST') {
    const access = await resolveApiAccess();
    if (!access.authenticated || !access.isAdmin) {
      return sendJson(res, 403, { ok: false, error: '僅限管理員手動發送晨報' });
    }
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const results = await scheduler.sendDailyReport({
      groupId: body.groupId,
      dryRun: Boolean(body.dryRun)
    });
    return sendJson(res, 200, { ok: true, sent: results.length, results });
  }

  if (pathname === '/api/export/andons.csv' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無匯出權限' });
    return sendCsv(res, `安燈統計紀錄_${new Date().toISOString().slice(0, 10)}.csv`, store.exportAndonsCsv(access.effectiveGroupId));
  }

  if (pathname === '/api/export/countermeasures.csv' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無匯出權限' });
    return sendCsv(res, `改善對策追蹤表_${new Date().toISOString().slice(0, 10)}.csv`, store.exportCountermeasuresCsv(access.effectiveGroupId));
  }

  if (pathname === '/api/export/todos.csv' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無匯出權限' });
    return sendCsv(res, `待辦事項清單_${new Date().toISOString().slice(0, 10)}.csv`, store.exportTodosCsv(access.effectiveGroupId));
  }

  if (pathname === '/api/export/meetings.csv' && req.method === 'GET') {
    const access = await resolveApiAccess(parsedUrl.searchParams.get('groupId') || '');
    if (!access.authenticated || access.noGroupAccess) return sendJson(res, 403, { ok: false, error: '無匯出權限' });
    return sendCsv(res, `會議邀請紀錄_${new Date().toISOString().slice(0, 10)}.csv`, store.exportMeetingsCsv(access.effectiveGroupId));
  }

  // ===== 8. 本機 LINE 群組模擬測試 API（正式環境停用重設，防止路人誤清空正式資料）=====
  if (pathname === '/api/sim/event' && req.method === 'POST') {
    if (isProdAuth) {
      const access = await resolveApiAccess();
      if (!access.authenticated || !access.isAdmin) {
        return sendJson(res, 403, { ok: false, error: '正式環境僅限管理員使用模擬器' });
      }
    }
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const groupId = body.groupId || DEFAULT_GROUP_ID;
    const userId = body.userId || 'U_LIN_001';
    const member = store.findMember(userId) || { userId, displayName: body.displayName || '測試成員' };

    let event;
    if (body.kind === 'postback') {
      event = {
        type: 'postback',
        source: { type: 'group', groupId, userId: member.userId },
        displayName: member.displayName,
        postback: { data: body.data || '' }
      };
    } else if (body.kind === 'join') {
      event = {
        type: 'join',
        source: { type: 'group', groupId, userId: member.userId },
        displayName: member.displayName
      };
    } else {
      event = {
        type: 'message',
        source: { type: 'group', groupId, userId: member.userId },
        displayName: member.displayName,
        message: { type: 'text', text: body.text || '' }
      };
    }

    const [result] = await botHandler.handleWebhookEvents([event], { simulated: true });
    return sendJson(res, 200, {
      ok: true,
      actor: result.actor,
      replies: result.replies,
      privatePush: result.privatePush,
      stats: store.getStats(groupId)
    });
  }

  if (pathname === '/api/sim/reset' && req.method === 'POST') {
    if (isProdAuth) {
      return sendJson(res, 403, { ok: false, error: '正式環境已鎖定禁止重設為示範資料' });
    }
    store.resetDemo();
    return sendJson(res, 200, { ok: true, message: '已重設為預設產線示範資料' });
  }

  // ===== 9. 靜態頁面 =====
  if (req.method === 'GET' && serveStatic(res, pathname, isProdAuth)) {
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not Found' });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[Server] 未預期錯誤:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });
});

if (require.main === module) {
  (async () => {
    await googleSheets.restoreIfConfigured(store);
    scheduler.startDailyScheduler();
    server.listen(config.PORT, () => {
      console.log('====================================================');
      console.log(`🏭 LINE 產線安燈 & 待辦機器人已啟動：http://localhost:${config.PORT}`);
      console.log(`📱 本機群組模擬測試台：http://localhost:${config.PORT}/simulator.html`);
      console.log(`📊 LIFF 個人待辦看板： http://localhost:${config.PORT}/liff.html`);
      console.log(`🔗 LINE Webhook URL：  ${config.BASE_URL}/webhook`);
      console.log(`⚙️  LINE 串接狀態：    ${config.isLineConfigured() ? '已設定憑證' : '本機模擬模式（尚未填 .env）'}`);
      console.log(`📑 Google Sheets 模式：${config.getSheetsMode()}`);
      console.log(`⏰ 每日早會晨報排程：  ${config.DAILY_REPORT_TIME || '未啟用（可設 DAILY_REPORT_TIME=08:30）'}`);
      console.log(`🔒 群組白名單限制：    ${config.ALLOWED_GROUP_IDS.length ? config.ALLOWED_GROUP_IDS.join(', ') : '未限制（所有受邀群組皆可回應）'}`);
      console.log('====================================================');
    });
  })();
}

module.exports = { server, handleRequest };
