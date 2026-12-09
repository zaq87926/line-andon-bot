const fs = require('fs');
const path = require('path');

/**
 * 輕量 .env 讀取器（零外部套件依賴）
 */
function loadDotEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadDotEnv();

const PORT = Number(process.env.PORT) || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

module.exports = {
  PORT,
  BASE_URL,
  LINE_CHANNEL_SECRET: process.env.LINE_CHANNEL_SECRET || '',
  LINE_CHANNEL_ACCESS_TOKEN: process.env.LINE_CHANNEL_ACCESS_TOKEN || '',
  LIFF_ID: process.env.LIFF_ID || '',
  // 是否啟用安燈與改善對策功能（預設 false：純待辦模式；日後要開啟設 ENABLE_ANDON=true 即可）
  ENABLE_ANDON: process.env.ENABLE_ANDON === 'true',
  PREFER_PRIVATE_TODO_PUSH: process.env.PREFER_PRIVATE_TODO_PUSH === 'true',
  ALLOWED_GROUP_IDS: (process.env.ALLOWED_GROUP_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  CROSS_GROUP_ADMINS: (process.env.CROSS_GROUP_ADMINS || '巫育嘉')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  DAILY_REPORT_TIME: (process.env.DAILY_REPORT_TIME || '').trim(), // 例如 "08:30"（台北時間）
  DAILY_REPORT_DAYS: (process.env.DAILY_REPORT_DAYS || '1,2,3,4,5')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => !Number.isNaN(n)),
  REPORT_GROUP_IDS: (process.env.REPORT_GROUP_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  GOOGLE_APPS_SCRIPT_URL: process.env.GOOGLE_APPS_SCRIPT_URL || '',
  GOOGLE_APPS_SCRIPT_TOKEN: process.env.GOOGLE_APPS_SCRIPT_TOKEN || '',
  GOOGLE_SHEETS_ID: process.env.GOOGLE_SHEETS_ID || '',
  GOOGLE_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
  GOOGLE_PRIVATE_KEY: (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  DATA_DIR: path.join(__dirname, '..', 'data'),
  DB_PATH: path.join(__dirname, '..', 'data', 'db.json'),

  getLiffUrl(params = {}) {
    const query = new URLSearchParams(params).toString();
    if (this.LIFF_ID) {
      return `https://liff.line.me/${this.LIFF_ID}${query ? `?${query}` : ''}`;
    }
    return `${this.BASE_URL}/liff.html${query ? `?${query}` : ''}`;
  },

  isLineConfigured() {
    return Boolean(this.LINE_CHANNEL_SECRET && this.LINE_CHANNEL_ACCESS_TOKEN);
  },

  getSheetsMode() {
    if (this.GOOGLE_APPS_SCRIPT_URL) return 'apps_script';
    if (this.GOOGLE_SHEETS_ID && this.GOOGLE_SERVICE_ACCOUNT_EMAIL && this.GOOGLE_PRIVATE_KEY) {
      return 'service_account';
    }
    return 'local_only';
  }
};
