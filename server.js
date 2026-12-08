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
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Line-Signature'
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

function serveStatic(res, pathname) {
  const safePath = pathname === '/' ? '/simulator.html' : pathname;
  const normalized = path.normalize(safePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, normalized);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

async function handleRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Line-Signature'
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

  // ===== 3. 資料讀取 API (LIFF & 模擬器共用，強制驗證跨群組查看權限) =====
  if (pathname === '/api/bootstrap' && req.method === 'GET') {
    const requestedGroupId = parsedUrl.searchParams.get('groupId') || '';
    const userId = parsedUrl.searchParams.get('userId') || '';
    const displayName = parsedUrl.searchParams.get('displayName') || '';
    const allMembers = store.listMembers('ALL');
    const activeMember = store.findMember(userId) || store.findMember(displayName) || allMembers[0];
    const isAdmin = store.isCrossGroupAdmin({
      userId: userId || activeMember?.userId,
      displayName: displayName || activeMember?.displayName
    });

    const fallbackGroup = store.db.groups[0]?.groupId || DEFAULT_GROUP_ID;
    let effectiveGroupId = requestedGroupId || activeMember?.groupId || fallbackGroup;
    // 嚴格群組隔離：非跨群組管理員不得查詢 ALL（若未帶特定群組則鎖定在其所屬群組）
    if (!isAdmin && effectiveGroupId === 'ALL') {
      effectiveGroupId = activeMember?.groupId && activeMember.groupId !== 'ALL' ? activeMember.groupId : fallbackGroup;
    }

    const visibleGroups = isAdmin
      ? store.db.groups
      : store.db.groups.filter((g) => g.groupId === effectiveGroupId);
    const currentGroup = store.db.groups.find((g) => g.groupId === effectiveGroupId) || {
      groupId: effectiveGroupId,
      name: effectiveGroupId === 'ALL' ? '全部群組（跨群組總覽）' : effectiveGroupId
    };

    const members = isAdmin ? allMembers : store.listMembers(effectiveGroupId);

    return sendJson(res, 200, {
      ok: true,
      groupId: effectiveGroupId,
      currentGroup,
      isCrossGroupAdmin: isAdmin,
      crossGroupAdmins: isAdmin ? store.getCrossGroupAdmins() : [],
      groups: visibleGroups,
      members,
      currentUser: activeMember,
      personal: store.getPersonalSummary({
        userId: activeMember?.userId,
        displayName: activeMember?.displayName,
        groupId: effectiveGroupId
      }),
      andons: store.listAndons({ groupId: effectiveGroupId }),
      dismissedAndons: store.listAndons({ groupId: effectiveGroupId, status: 'dismissed' }),
      countermeasures: store.listCountermeasures({ groupId: effectiveGroupId }),
      todos: store.listTodos({ groupId: effectiveGroupId }),
      stats: store.getStats(effectiveGroupId),
      detectionRules: store.getDetectionRules(),
      privateInbox: store.listSimulatedPrivate(activeMember?.userId),
      categories: ANDON_CATEGORIES,
      severities: SEVERITIES,
      countermeasureTypes: COUNTERMEASURE_TYPES,
      countermeasureStatuses: COUNTERMEASURE_STATUSES,
      config: {
        liffId: config.LIFF_ID,
        lineConfigured: config.isLineConfigured(),
        sheetsMode: config.getSheetsMode()
      }
    });
  }

  if (pathname === '/api/admin/cross-group-admins' && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    if (body.add) store.addCrossGroupAdmin(body.add);
    if (body.remove) store.removeCrossGroupAdmin(body.remove);
    return sendJson(res, 200, { ok: true, crossGroupAdmins: store.getCrossGroupAdmins() });
  }

  if (pathname === '/api/stats' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    return sendJson(res, 200, { ok: true, stats: store.getStats(groupId) });
  }

  // ===== 3.5 自動安燈偵測規則 API =====
  if (pathname === '/api/detection-rules' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, rules: store.getDetectionRules() });
  }

  if (pathname === '/api/detection-rules' && req.method === 'PATCH') {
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

  // ===== 4. 成員登入註冊 (LIFF 自動同步 LINE Profile) =====
  if (pathname === '/api/members' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const member = store.upsertMember({
      userId: body.userId,
      displayName: body.displayName,
      role: body.role || '產線成員',
      groupId: body.groupId || DEFAULT_GROUP_ID
    });
    return sendJson(res, 201, { ok: true, member });
  }

  // ===== 5. 安燈 CRUD API =====
  if (pathname === '/api/andons' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    const status = parsedUrl.searchParams.get('status') || 'all';
    const category = parsedUrl.searchParams.get('category') || 'all';
    return sendJson(res, 200, { ok: true, andons: store.listAndons({ groupId, status, category }) });
  }

  if (pathname === '/api/andons' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const created = store.createAndon(body);
    // 若設定了真實 LINE Token 且為真實群組 ID，主動推播安燈警報卡回群組
    if (body.notifyGroup && config.isLineConfigured() && created.groupId && created.groupId !== DEFAULT_GROUP_ID) {
      lineClient.pushMessage(created.groupId, [flex.buildAndonCard(created, created.groupId)]).catch(() => {});
    }
    return sendJson(res, 201, { ok: true, andon: created, stats: store.getStats(created.groupId) });
  }

  const andonIdMatch = pathname.match(/^\/api\/andons\/(AD-\d+)$/i);
  if (andonIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const updated = store.updateAndon(andonIdMatch[1], body);
    if (!updated) return sendJson(res, 404, { ok: false, error: '找不到安燈項目' });
    return sendJson(res, 200, { ok: true, andon: updated, stats: store.getStats(updated.groupId) });
  }

  if (andonIdMatch && req.method === 'DELETE') {
    const ok = store.deleteAndon(andonIdMatch[1]);
    if (!ok) return sendJson(res, 404, { ok: false, error: '找不到安燈項目' });
    return sendJson(res, 200, { ok: true });
  }

  // ===== 5.5 改善對策追蹤 CRUD API =====
  if (pathname === '/api/countermeasures' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    const andonId = parsedUrl.searchParams.get('andonId') || '';
    const status = parsedUrl.searchParams.get('status') || 'all';
    const type = parsedUrl.searchParams.get('type') || 'all';
    const overdueOnly = parsedUrl.searchParams.get('overdueOnly') === 'true';
    return sendJson(res, 200, {
      ok: true,
      countermeasures: store.listCountermeasures({ groupId, andonId, status, type, overdueOnly })
    });
  }

  if (pathname === '/api/countermeasures' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    if (!body.andonId) return sendJson(res, 400, { ok: false, error: '請指定關聯安燈單號 (andonId)' });
    const created = store.createCountermeasure(body);
    return sendJson(res, 201, { ok: true, countermeasure: created, stats: store.getStats(created.groupId) });
  }

  const cmIdMatch = pathname.match(/^\/api\/countermeasures\/(CM-\d+)$/i);
  if (cmIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const updated = store.updateCountermeasure(cmIdMatch[1], body);
    if (!updated) return sendJson(res, 404, { ok: false, error: '找不到改善對策項目' });
    return sendJson(res, 200, { ok: true, countermeasure: updated, stats: store.getStats(updated.groupId) });
  }

  if (cmIdMatch && req.method === 'DELETE') {
    const ok = store.deleteCountermeasure(cmIdMatch[1]);
    if (!ok) return sendJson(res, 404, { ok: false, error: '找不到改善對策項目' });
    return sendJson(res, 200, { ok: true });
  }

  // ===== 6. 待辦事項 CRUD API =====
  if (pathname === '/api/todos' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    const status = parsedUrl.searchParams.get('status') || 'all';
    const assigneeId = parsedUrl.searchParams.get('assigneeId') || '';
    return sendJson(res, 200, { ok: true, todos: store.listTodos({ groupId, status, assigneeId }) });
  }

  if (pathname === '/api/todos' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const created = store.createTodo(body);
    return sendJson(res, 201, { ok: true, todo: created, stats: store.getStats(created.groupId) });
  }

  const todoIdMatch = pathname.match(/^\/api\/todos\/(TD-\d+)$/i);
  if (todoIdMatch && req.method === 'PATCH') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const updated = store.updateTodo(todoIdMatch[1], body);
    if (!updated) return sendJson(res, 404, { ok: false, error: '找不到待辦事項' });
    return sendJson(res, 200, { ok: true, todo: updated, stats: store.getStats(updated.groupId) });
  }

  if (todoIdMatch && req.method === 'DELETE') {
    const ok = store.deleteTodo(todoIdMatch[1]);
    if (!ok) return sendJson(res, 404, { ok: false, error: '找不到待辦事項' });
    return sendJson(res, 200, { ok: true });
  }

  // ===== 7. Google Sheets 手動同步/回載、早會晨報 & CSV 匯出 =====
  if (pathname === '/api/sync/sheets' && req.method === 'POST') {
    const result = await googleSheets.syncNow(store);
    return sendJson(res, result.ok ? 200 : 502, result);
  }

  if (pathname === '/api/sync/restore' && req.method === 'POST') {
    const result = await googleSheets.restoreIfConfigured(store);
    return sendJson(res, result.ok ? 200 : 502, result);
  }

  if (pathname === '/api/admin/import-snapshot' && req.method === 'POST') {
    const raw = (await readRawBody(req)).toString('utf8') || '{}';
    const ok = store.importSnapshot(raw);
    if (!ok) return sendJson(res, 400, { ok: false, error: '無效的快照格式' });
    const syncRes = await googleSheets.syncNow(store);
    return sendJson(res, 200, { ok: true, restored: true, sync: syncRes, stats: store.getStats('ALL') });
  }

  if (pathname === '/api/report/send' && req.method === 'POST') {
    const body = JSON.parse((await readRawBody(req)).toString('utf8') || '{}');
    const results = await scheduler.sendDailyReport({
      groupId: body.groupId,
      dryRun: Boolean(body.dryRun)
    });
    return sendJson(res, 200, { ok: true, sent: results.length, results });
  }

  if (pathname === '/api/export/andons.csv' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    return sendCsv(res, `安燈統計紀錄_${new Date().toISOString().slice(0, 10)}.csv`, store.exportAndonsCsv(groupId));
  }

  if (pathname === '/api/export/countermeasures.csv' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    return sendCsv(res, `改善對策追蹤表_${new Date().toISOString().slice(0, 10)}.csv`, store.exportCountermeasuresCsv(groupId));
  }

  if (pathname === '/api/export/todos.csv' && req.method === 'GET') {
    const groupId = parsedUrl.searchParams.get('groupId') || DEFAULT_GROUP_ID;
    return sendCsv(res, `待辦事項清單_${new Date().toISOString().slice(0, 10)}.csv`, store.exportTodosCsv(groupId));
  }

  // ===== 8. 本機 LINE 群組模擬測試 API =====
  if (pathname === '/api/sim/event' && req.method === 'POST') {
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
    store.resetDemo();
    return sendJson(res, 200, { ok: true, message: '已重設為預設產線示範資料' });
  }

  // ===== 9. 靜態頁面 =====
  if (req.method === 'GET' && serveStatic(res, pathname)) {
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
