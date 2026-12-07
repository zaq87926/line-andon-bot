const config = require('./config');
const { store, DEFAULT_GROUP_ID } = require('./store');
const flex = require('./flexTemplates');
const lineClient = require('./lineClient');

let timer = null;
let lastSentDateKey = '';

function getTaipeiParts(now = new Date()) {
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
  for (const p of fmt.formatToParts(now)) {
    parts[p.type] = p.value;
  }
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm: `${parts.hour}:${parts.minute}`,
    dayOfWeek: dayMap[parts.weekday] ?? now.getDay()
  };
}

function buildDailyDigestForGroup(groupId) {
  const gid = groupId || DEFAULT_GROUP_ID;
  const stats = store.getStats(gid);
  const openAndons = store.listAndons({ groupId: gid, status: 'active' });
  const overdueCms = store.listCountermeasures({ groupId: gid, overdueOnly: true });
  const todayKey = getTaipeiParts().dateKey;
  const dueTodos = store
    .listTodos({ groupId: gid, status: 'active' })
    .filter((t) => t.isOverdue || (t.dueDate && String(t.dueDate).slice(0, 10) <= todayKey));

  return flex.buildDailyDigestCard(stats, { overdueCms, dueTodos, openAndons }, gid);
}

async function sendDailyReport({ groupId, dryRun = false } = {}) {
  const targetGroups = groupId
    ? [groupId]
    : config.REPORT_GROUP_IDS.length
      ? config.REPORT_GROUP_IDS
      : store.db.groups.map((g) => g.groupId).filter((id) => id && id !== DEFAULT_GROUP_ID);

  const results = [];
  for (const gid of targetGroups) {
    const card = buildDailyDigestForGroup(gid);
    if (dryRun || !config.isLineConfigured() || gid === DEFAULT_GROUP_ID) {
      results.push({ groupId: gid, pushed: false, card });
    } else {
      const res = await lineClient.pushMessage(gid, [card]);
      results.push({ groupId: gid, pushed: res.ok, error: res.error || null, card });
    }
  }
  return results;
}

function startDailyScheduler() {
  if (!config.DAILY_REPORT_TIME) return;
  if (timer) clearInterval(timer);

  console.log(
    `⏰ 每日早會晨報排程已啟用：台北時間 ${config.DAILY_REPORT_TIME}（星期 ${config.DAILY_REPORT_DAYS.join(',')}）`
  );

  timer = setInterval(async () => {
    const { dateKey, hhmm, dayOfWeek } = getTaipeiParts();
    if (lastSentDateKey === dateKey) return;
    if (!config.DAILY_REPORT_DAYS.includes(dayOfWeek)) return;
    if (hhmm !== config.DAILY_REPORT_TIME) return;

    lastSentDateKey = dateKey;
    console.log(`[Scheduler] 觸發 ${dateKey} ${hhmm} 每日早會晨報推播...`);
    try {
      const res = await sendDailyReport({ dryRun: false });
      console.log(`[Scheduler] 已推播至 ${res.length} 個群組`);
    } catch (err) {
      console.error('[Scheduler] 早會推播失敗:', err.message);
    }
  }, 30000);
}

module.exports = {
  buildDailyDigestForGroup,
  sendDailyReport,
  startDailyScheduler,
  getTaipeiParts
};
