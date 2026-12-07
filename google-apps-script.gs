/**
 * ============================================================
 * LINE 群組安燈 & 待辦系統 — Google Apps Script 雙向同步接收器
 * ============================================================
 * 功能：
 * - doPost：寫入「安燈紀錄」「改善對策追蹤」「待辦事項」「統計總覽」「_系統備份」
 * - doGet ：供主機（如免費 Render）重啟時自動從「_系統備份」無損還原資料
 *
 * 使用方式（1 分鐘完成，免設定 Google Cloud Service Account）：
 * 1. 建立一個新的 Google 試算表。
 * 2. 點選上方選單「擴充功能」→「Apps Script」。
 * 3. 將此檔案內容全部貼上並儲存。
 * 4. 點選右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *    - 執行身分：我
 *    - 誰可以存取：所有人
 * 5. 複製部署後的網頁應用程式網址，貼到環境變數 GOOGLE_APPS_SCRIPT_URL 即可！
 */

var OPTIONAL_TOKEN = ''; // 若 .env 有設 GOOGLE_APPS_SCRIPT_TOKEN，請在此填入相同字串

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    if (OPTIONAL_TOKEN && params.token !== OPTIONAL_TOKEN) {
      return jsonOut({ ok: false, error: 'Invalid token' });
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('_系統備份');
    if (!sheet) {
      return jsonOut({ ok: true, snapshot: '' });
    }
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      return jsonOut({ ok: true, snapshot: '' });
    }
    var values = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    var snapshot = values.map(function (r) { return r[0] || ''; }).join('');
    return jsonOut({ ok: true, snapshot: snapshot });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents || '{}');
    if (OPTIONAL_TOKEN && payload.token !== OPTIONAL_TOKEN) {
      return jsonOut({ ok: false, error: 'Invalid token' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (payload.andonRows) writeTab(ss, '安燈紀錄', payload.andonRows, '#dc2626');
    if (payload.countermeasureRows) writeTab(ss, '改善對策追蹤', payload.countermeasureRows, '#7c3aed');
    if (payload.todoRows) writeTab(ss, '待辦事項', payload.todoRows, '#2563eb');
    if (payload.summaryRows) writeTab(ss, '統計總覽', payload.summaryRows, '#0f766e');
    if (payload.snapshotChunks && payload.snapshotChunks.length) {
      var backupRows = [['SNAPSHOT_CHUNK']].concat(
        payload.snapshotChunks.map(function (c) { return [c]; })
      );
      writeTab(ss, '_系統備份', backupRows, '#334155');
    }

    return jsonOut({ ok: true, syncedAt: new Date().toISOString() });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function writeTab(ss, name, rows, headerBg) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  sheet.clearContents();
  if (!rows || !rows.length) return;

  var maxCols = 1;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].length > maxCols) maxCols = rows[i].length;
  }
  var normalized = rows.map(function (r) {
    var copy = r.slice();
    while (copy.length < maxCols) copy.push('');
    return copy;
  });

  sheet.getRange(1, 1, normalized.length, maxCols).setValues(normalized);
  var headerRange = sheet.getRange(1, 1, 1, maxCols);
  headerRange.setBackground(headerBg).setFontColor('#ffffff').setFontWeight('bold');
  sheet.setFrozenRows(1);
}
