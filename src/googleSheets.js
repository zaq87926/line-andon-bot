const crypto = require('crypto');
const config = require('./config');

/**
 * Google Sheets 即時同步引擎（零外部套件依賴）
 * 支援兩種模式：
 * 1. apps_script：透過 Google Apps Script Web App URL 寫入（1 分鐘設定、免 GCP 金鑰）
 * 2. service_account：透過 Google Sheets API v4 + Service Account JWT（企業正式環境推薦）
 */

let cachedToken = { accessToken: null, expiresAt: 0 };
let debounceTimer = null;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getServiceAccountAccessToken() {
  if (cachedToken.accessToken && Date.now() < cachedToken.expiresAt - 60000) {
    return cachedToken.accessToken;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: config.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now
    })
  );

  const unsignedJwt = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(config.GOOGLE_PRIVATE_KEY));
  const assertion = `${unsignedJwt}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth 驗證失敗: ${data.error_description || data.error || res.status}`);
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000
  };
  return cachedToken.accessToken;
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      hour12: false
    });
  } catch {
    return iso;
  }
}

function buildSheetTables(store) {
  const andonStatusLabel = { open: '🔴 亮燈中', in_progress: '🟡 處理中', resolved: '🟢 已復歸' };
  const todoStatusLabel = { pending: '⏳ 待辦', in_progress: '🔄 進行中', pending_review: '👀 待開單人驗收', done: '✅ 已結案' };
  const cmStatusLabel = { planned: '📋 已擬定', in_progress: '🔧 執行中', verifying: '🧪 效果確認中', verified: '✅ 已驗證結案' };

  const andons = store.listAndons({ groupId: 'ALL' });
  const countermeasures = store.listCountermeasures({ groupId: 'ALL' });
  const todos = store.listTodos({ groupId: 'ALL' });
  const meetings = store.listMeetings({ groupId: 'ALL' });
  const stats = store.getStats('ALL');

  const andonRows = [
    ['安燈單號', '群組ID', '產線/站別', '異常類別', '緊急度', '狀態', '異常簡述', '真因分析', '改善對策進度', '通報人', '負責人', '通報時間', '接手時間', '復歸時間', '耗時(分)', '處理對策'],
    ...andons.map((a) => [
      a.id,
      a.groupId,
      a.station,
      a.category,
      a.severity,
      andonStatusLabel[a.status] || a.status,
      a.title,
      a.rootCause || '',
      `${a.countermeasureVerifiedCount}/${a.countermeasureCount} 已驗證`,
      a.reporterName || '',
      a.assigneeName || '',
      formatDateTime(a.createdAt),
      formatDateTime(a.acknowledgedAt),
      formatDateTime(a.resolvedAt),
      a.downtimeMinutes,
      a.resolutionNote || ''
    ])
  ];

  const countermeasureRows = [
    ['對策單號', '關聯安燈', '產線/站別', '安燈問題', '真因分析', '對策類型', '改善對策內容', '負責人', '預計完成日', '狀態', '是否逾期', '效果確認/驗證紀錄', '建立時間', '驗證結案時間'],
    ...countermeasures.map((c) => [
      c.id,
      c.andonId,
      c.station,
      c.andonTitle,
      c.rootCause || '',
      c.type,
      c.action,
      c.ownerName || '',
      c.dueDate || '',
      cmStatusLabel[c.status] || c.status,
      c.isOverdue ? '⚠️ 逾期' : '正常',
      c.effectivenessNote || '',
      formatDateTime(c.createdAt),
      formatDateTime(c.verifiedAt)
    ])
  ];

  const todoRows = [
    ['待辦單號', '群組ID', '待辦事項', '負責人', '優先級', '狀態', '預計回覆時間', '預計完成日', '回覆/結案備註', '關聯安燈', '建立人', '建立時間', '完成時間'],
    ...todos.map((t) => [
      t.id,
      t.groupId,
      t.title,
      t.assigneeName || '',
      t.priority,
      todoStatusLabel[t.status] || t.status,
      t.expectedReply || t.dueDate || '',
      t.dueDate || '',
      t.replyNote || '',
      t.linkedAndonId || '',
      t.creatorName || '',
      formatDateTime(t.createdAt),
      formatDateTime(t.completedAt)
    ])
  ];

  const summaryRows = [
    ['產線安燈、改善對策與待辦統計總覽', '更新時間：' + formatDateTime(new Date().toISOString()), '', '', '', ''],
    [''],
    ['指標項目', '數值', '備註', '', '', ''],
    ['安燈總件數', stats.andon.total, `亮燈中 ${stats.andon.open} / 處理中 ${stats.andon.inProgress} / 已復歸 ${stats.andon.resolved}`, '', '', ''],
    ['平均處理耗時 (MTTR)', `${stats.andon.avgResolutionMinutes} 分鐘`, '已復歸項目平均耗時', '', '', ''],
    ['改善對策總件數', stats.countermeasure.total, `追蹤中 ${stats.countermeasure.active}（逾期 ${stats.countermeasure.overdue}）/ 已驗證結案 ${stats.countermeasure.verified} (${stats.countermeasure.closureRate}%)`, '', '', ''],
    ['待辦總件數', stats.todo.total, `剩餘未完成 ${stats.todo.remaining} / 已完成 ${stats.todo.done} (${stats.todo.completionRate}%)`, '', '', ''],
    [''],
    ['【安燈類別統計】', '總計', '亮燈中', '處理中', '已復歸', ''],
    ...stats.byCategory.map((c) => [c.category, c.total, c.open, c.inProgress, c.resolved, '']),
    [''],
    ['【成員任務負荷】', '角色', '剩餘待辦', '負責中安燈', '追蹤中對策', '已完成待辦'],
    ...stats.byMember.map((m) => [m.displayName, m.role, m.remainingTodos, m.activeAndons, m.activeCountermeasures, m.doneTodos])
  ];

  const meetingStatusLabel = { open: '📅 進行中', cancelled: '❌ 已取消', dismissed: '🚫 非會議' };
  const meetingRows = [
    ['會議編號', '群組ID', '會議主題', '會議時間', '地點/方式', '發起人', '狀態', '已接受', '拒絕/提議改期', '待回覆', '回覆明細', '建立時間'],
    ...meetings.map((m) => [
      m.id,
      m.groupId,
      m.title,
      m.scheduledTime || m.dueDate || '',
      m.location || '',
      m.organizerName || '',
      meetingStatusLabel[m.status] || m.status,
      m.acceptedCount,
      m.declinedCount,
      m.pendingCount,
      (m.responses || [])
        .map((r) => (r.status === 'accepted' ? `${r.displayName}:接受` : r.status === 'declined' ? `${r.displayName}:改期(${r.proposedTime || ''})` : `${r.displayName}:待回覆`))
        .join(' / '),
      formatDateTime(m.createdAt)
    ])
  ];

  return { andonRows, countermeasureRows, todoRows, meetingRows, summaryRows };
}

async function ensureSheetTabs(accessToken, sheetNames) {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${config.GOOGLE_SHEETS_ID}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const meta = await metaRes.json();
  if (!metaRes.ok) {
    throw new Error(`無法讀取試算表資訊: ${meta.error?.message || metaRes.status}`);
  }
  const existing = new Set((meta.sheets || []).map((s) => s.properties.title));
  const missing = sheetNames.filter((n) => !existing.has(n));
  if (!missing.length) return;

  const addRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${config.GOOGLE_SHEETS_ID}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        requests: missing.map((title) => ({ addSheet: { properties: { title } } }))
      })
    }
  );
  if (!addRes.ok) {
    const err = await addRes.json().catch(() => ({}));
    throw new Error(`建立工作表失敗: ${err.error?.message || addRes.status}`);
  }
}

function chunkString(str, size = 40000) {
  const chunks = [];
  for (let i = 0; i < str.length; i += size) {
    chunks.push([str.slice(i, i + size)]);
  }
  return chunks.length ? chunks : [['']];
}

async function syncViaServiceAccount(store) {
  const accessToken = await getServiceAccountAccessToken();
  const { andonRows, countermeasureRows, todoRows, meetingRows, summaryRows } = buildSheetTables(store);
  const backupRows = [['SNAPSHOT_CHUNK'], ...chunkString(store.exportSnapshot())];
  const tabs = ['安燈紀錄', '改善對策追蹤', '待辦事項', '會議邀請', '統計總覽', '_系統備份'];
  await ensureSheetTabs(accessToken, tabs);

  // 先清除舊內容再寫入，避免刪除項目後殘留尾行
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${config.GOOGLE_SHEETS_ID}/values:batchClear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ranges: tabs.map((t) => `'${t}'!A1:Z2000`) })
    }
  );

  const writeRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${config.GOOGLE_SHEETS_ID}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: "'安燈紀錄'!A1", values: andonRows },
          { range: "'改善對策追蹤'!A1", values: countermeasureRows },
          { range: "'待辦事項'!A1", values: todoRows },
          { range: "'會議邀請'!A1", values: meetingRows },
          { range: "'統計總覽'!A1", values: summaryRows },
          { range: "'_系統備份'!A1", values: backupRows }
        ]
      })
    }
  );

  if (!writeRes.ok) {
    const err = await writeRes.json().catch(() => ({}));
    throw new Error(`寫入 Google 試算表失敗: ${err.error?.message || writeRes.status}`);
  }
  return {
    ok: true,
    mode: 'service_account',
    message: config.ENABLE_ANDON
      ? `已透過 Service Account 同步 ${andonRows.length - 1} 筆安燈、${countermeasureRows.length - 1} 筆改善對策、${todoRows.length - 1} 筆待辦（含雲端備份）`
      : `已透過 Service Account 同步 ${todoRows.length - 1} 筆待辦事項（含雲端備份）`
  };
}

async function syncViaAppsScript(store) {
  const { andonRows, countermeasureRows, todoRows, meetingRows, summaryRows } = buildSheetTables(store);
  const res = await fetch(config.GOOGLE_APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'follow',
    body: JSON.stringify({
      token: config.GOOGLE_APPS_SCRIPT_TOKEN || '',
      action: 'syncAll',
      andonRows,
      countermeasureRows,
      todoRows,
      meetingRows,
      summaryRows,
      snapshotChunks: chunkString(store.exportSnapshot()).map((r) => r[0])
    })
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Apps Script 回傳錯誤 (${res.status}): ${text.slice(0, 120)}`);
  }
  return {
    ok: true,
    mode: 'apps_script',
    message: config.ENABLE_ANDON
      ? `已透過 Apps Script 同步 ${andonRows.length - 1} 筆安燈、${countermeasureRows.length - 1} 筆改善對策、${todoRows.length - 1} 筆待辦（含雲端備份）`
      : `已透過 Apps Script 同步 ${todoRows.length - 1} 筆待辦事項（含雲端備份）`
  };
}

/**
 * 伺服器啟動時自動從 Google 試算表的 `_系統備份` 分頁回載資料
 * 解決 Render 等免費主機休眠重啟後本機檔案清空的問題！
 */
async function restoreIfConfigured(store) {
  const mode = config.getSheetsMode();
  if (mode === 'local_only') {
    return { ok: true, restored: false, mode, message: '本機模式，略過雲端回載' };
  }

  try {
    let rawSnapshot = '';
    if (mode === 'apps_script') {
      const url = new URL(config.GOOGLE_APPS_SCRIPT_URL);
      url.searchParams.set('action', 'loadSnapshot');
      if (config.GOOGLE_APPS_SCRIPT_TOKEN) url.searchParams.set('token', config.GOOGLE_APPS_SCRIPT_TOKEN);
      const res = await fetch(url.toString(), { redirect: 'follow' });
      const data = await res.json();
      if (data?.ok && data.snapshot) rawSnapshot = data.snapshot;
    } else if (mode === 'service_account') {
      const accessToken = await getServiceAccountAccessToken();
      const res = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${config.GOOGLE_SHEETS_ID}/values/${encodeURIComponent("'_系統備份'!A2:A200")}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (res.ok) {
        const data = await res.json();
        rawSnapshot = (data.values || []).map((r) => r[0] || '').join('');
      }
    }

    if (rawSnapshot && store.importSnapshot(rawSnapshot)) {
      console.log('[GoogleSheets] ✅ 已於啟動時從雲端試算表還原資料！');
      return { ok: true, restored: true, mode, message: '已從 Google 試算表還原資料' };
    }
    return { ok: true, restored: false, mode, message: '試算表尚無雲端備份，使用目前資料' };
  } catch (err) {
    console.warn('[GoogleSheets] 啟動回載略過:', err.message);
    return { ok: false, restored: false, mode, message: err.message };
  }
}

async function syncNow(store) {
  const mode = config.getSheetsMode();
  if (mode === 'local_only') {
    const msg = '目前為本機模式（尚未填入 GOOGLE_APPS_SCRIPT_URL 或 GOOGLE_SHEETS_ID），資料已安全儲存於 data/db.json';
    store.updateSyncMeta({ status: 'local', message: msg });
    return { ok: true, mode, message: msg };
  }

  try {
    const result =
      mode === 'apps_script'
        ? await syncViaAppsScript(store)
        : await syncViaServiceAccount(store);
    store.updateSyncMeta({ status: 'success', message: result.message });
    return result;
  } catch (err) {
    console.error('[GoogleSheets] 同步失敗:', err.message);
    store.updateSyncMeta({ status: 'error', message: err.message });
    return { ok: false, mode, message: err.message };
  }
}

function scheduleAutoSync(store) {
  if (config.getSheetsMode() === 'local_only') return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    syncNow(store).catch(() => {});
  }, 1500);
}

module.exports = {
  syncNow,
  scheduleAutoSync,
  restoreIfConfigured,
  buildSheetTables
};
