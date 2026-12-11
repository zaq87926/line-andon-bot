const fs = require('fs');
const config = require('./config');
const { DEFAULT_DETECTION_RULES } = require('./andonDetector');

const DEFAULT_GROUP_ID = 'DEMO-GROUP-01';

const ANDON_CATEGORIES = [
  { key: '設備異常', icon: '🔧', color: '#ef4444' },
  { key: '缺料', icon: '📦', color: '#f97316' },
  { key: '品質異常', icon: '🔍', color: '#a855f7' },
  { key: '安全/環境', icon: '⚠️', color: '#eab308' },
  { key: '製程/其他', icon: '⚙️', color: '#3b82f6' }
];

const SEVERITIES = ['緊急', '高', '一般'];

const COUNTERMEASURE_TYPES = ['暫時對策', '永久對策', '水平展開'];

const COUNTERMEASURE_STATUSES = [
  { key: 'planned', label: '📋 已擬定' },
  { key: 'in_progress', label: '🔧 執行中' },
  { key: 'verifying', label: '🧪 效果確認中' },
  { key: 'verified', label: '✅ 已驗證結案' }
];

function normalizeCategory(raw = '') {
  const s = String(raw).trim();
  if (!s) return '設備異常';
  if (/設備|機台|故障|停機|維修|馬達|感測|吸嘴|PLC/i.test(s)) return '設備異常';
  if (/料|缺料|備料|補料|庫存|供料|包裝材/i.test(s)) return '缺料';
  if (/品|不良|良率|外觀|尺寸|檢驗|QC|QA/i.test(s)) return '品質異常';
  if (/安|環|漏油|漏氣|工安|消防|5S/i.test(s)) return '安全/環境';
  if (/製程|參數|治具|換線|其他/i.test(s)) return '製程/其他';
  const exact = ANDON_CATEGORIES.find((c) => c.key === s);
  return exact ? exact.key : '製程/其他';
}

function normalizeSeverity(raw = '') {
  const s = String(raw).trim();
  if (/緊急|急|critical|P0|紅/i.test(s)) return '緊急';
  if (/高|重要|high|P1/i.test(s)) return '高';
  return '一般';
}

function normalizeCountermeasureType(raw = '') {
  const s = String(raw).trim();
  if (/暫時|臨時|應急|圍堵|containment/i.test(s)) return '暫時對策';
  if (/水平|展開|防呆|橫展|yokoten/i.test(s)) return '水平展開';
  return '永久對策';
}

function minutesBetween(startIso, endIso) {
  if (!startIso) return 0;
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, Math.round((end - start) / 60000));
}

function todayIsoDate(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return fmt.format(now);
}

function isDateOverdue(dueDate, status) {
  if (!dueDate || status === 'verified') return false;
  return String(dueDate).slice(0, 10) < todayIsoDate();
}

function createSeedData() {
  const now = Date.now();
  const minsAgo = (m) => new Date(now - m * 60000).toISOString();
  const dayOffset = (d) => new Date(now + d * 86400000).toISOString().slice(0, 10);
  const today = dayOffset(0);
  const tomorrow = dayOffset(1);
  const yesterday = dayOffset(-1);
  const plus3 = dayOffset(3);

  return {
    meta: {
      nextAndonSeq: 6,
      nextTodoSeq: 7,
      nextCountermeasureSeq: 6,
      nextMeetingSeq: 1,
      lastSyncAt: null,
      lastSyncStatus: 'idle',
      lastSyncMessage: '尚未設定 Google 試算表同步（目前使用本機儲存）'
    },
    crossGroupAdmins: [...config.CROSS_GROUP_ADMINS],
    detectionRules: JSON.parse(JSON.stringify(DEFAULT_DETECTION_RULES)),
    groups: [
      {
        groupId: DEFAULT_GROUP_ID,
        name: '一廠 SMT & 組裝產線安燈群',
        createdAt: minsAgo(1440)
      }
    ],
    members: [
      {
        userId: 'U_LIN_001',
        displayName: '林志明',
        role: '產線領班',
        avatarColor: '#0ea5e9',
        groupId: DEFAULT_GROUP_ID
      },
      {
        userId: 'U_WANG_002',
        displayName: '王大明',
        role: '設備工程師',
        avatarColor: '#ef4444',
        groupId: DEFAULT_GROUP_ID
      },
      {
        userId: 'U_CHEN_003',
        displayName: '陳小美',
        role: '物料專員',
        avatarColor: '#f59e0b',
        groupId: DEFAULT_GROUP_ID
      },
      {
        userId: 'U_ZHANG_004',
        displayName: '張育誠',
        role: '品管工程師',
        avatarColor: '#8b5cf6',
        groupId: DEFAULT_GROUP_ID
      }
    ],
    andons: [
      {
        id: 'AD-001',
        groupId: DEFAULT_GROUP_ID,
        station: 'SMT-A線',
        category: '設備異常',
        severity: '緊急',
        title: '貼片機 3 號吸嘴真空壓力不足停線',
        description: '連續拋料 8 次觸發停線保護，需要設備工程師確認電磁閥與吸嘴狀態。',
        rootCause: '3 號頭真空電磁閥 O-Ring 老化漏氣，且目前缺乏定期真空衰減點檢項目。',
        reporterId: 'U_LIN_001',
        reporterName: '林志明',
        assigneeId: 'U_WANG_002',
        assigneeName: '王大明',
        status: 'in_progress',
        createdAt: minsAgo(48),
        acknowledgedAt: minsAgo(35),
        resolvedAt: null,
        resolutionNote: ''
      },
      {
        id: 'AD-002',
        groupId: DEFAULT_GROUP_ID,
        station: '組裝2站',
        category: '缺料',
        severity: '高',
        title: 'M3 防鬆螺絲安全庫存剩餘不足 20 分鐘',
        description: '線邊倉剩最後 1 盒，請物料盡速從 B 區主倉補料。',
        rootCause: '線邊看板安全水位仍沿用舊工單產能設定，未依本週增產 30% 調整。',
        reporterId: 'U_LIN_001',
        reporterName: '林志明',
        assigneeId: 'U_CHEN_003',
        assigneeName: '陳小美',
        status: 'open',
        createdAt: minsAgo(19),
        acknowledgedAt: null,
        resolvedAt: null,
        resolutionNote: ''
      },
      {
        id: 'AD-003',
        groupId: DEFAULT_GROUP_ID,
        station: 'AOI檢驗站',
        category: '品質異常',
        severity: '高',
        title: '主機板 U12 腳位連錫不良率上升至 2.4%',
        description: '抽檢 50 片發現 2 片橋接，需確認鋼網清潔與錫膏印刷偏移。',
        rootCause: '鋼網底面自動擦拭週期設為 15 片偏長，導致細間距腳位錫膏殘留。',
        reporterId: 'U_ZHANG_004',
        reporterName: '張育誠',
        assigneeId: 'U_ZHANG_004',
        assigneeName: '張育誠',
        status: 'open',
        createdAt: minsAgo(27),
        acknowledgedAt: null,
        resolvedAt: null,
        resolutionNote: ''
      },
      {
        id: 'AD-004',
        groupId: DEFAULT_GROUP_ID,
        station: '包裝1線',
        category: '設備異常',
        severity: '一般',
        title: '條碼列印機碳帶偏移導致模糊',
        description: '外箱標籤掃描槍讀取率下降。',
        rootCause: '碳帶軸心固定彈簧疲乏造成張力不均。',
        reporterId: 'U_CHEN_003',
        reporterName: '陳小美',
        assigneeId: 'U_WANG_002',
        assigneeName: '王大明',
        status: 'resolved',
        createdAt: minsAgo(220),
        acknowledgedAt: minsAgo(212),
        resolvedAt: minsAgo(188),
        resolutionNote: '已重新校正碳帶張力並清潔列印頭，掃描率恢復 100%。'
      },
      {
        id: 'AD-005',
        groupId: DEFAULT_GROUP_ID,
        station: 'SMT-B線',
        category: '製程/其他',
        severity: '一般',
        title: '換線治具定位銷鬆動需微調',
        description: '切換工單 WO-20261208 時治具密合度偏緊。',
        rootCause: '定位銷鎖附螺絲未使用螺絲膠，反覆拆裝後鬆動。',
        reporterId: 'U_LIN_001',
        reporterName: '林志明',
        assigneeId: 'U_WANG_002',
        assigneeName: '王大明',
        status: 'resolved',
        createdAt: minsAgo(360),
        acknowledgedAt: minsAgo(355),
        resolvedAt: minsAgo(325),
        resolutionNote: '已鎖固並更換墊片，首件量測 OK。'
      }
    ],
    countermeasures: [
      {
        id: 'CM-001',
        andonId: 'AD-001',
        groupId: DEFAULT_GROUP_ID,
        type: '暫時對策',
        action: '立即更換 3 號頭備用電磁閥與吸嘴，確認真空壓力恢復 > 80kPa',
        ownerId: 'U_WANG_002',
        ownerName: '王大明',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        dueDate: today,
        status: 'in_progress',
        effectivenessNote: '',
        createdAt: minsAgo(32),
        completedAt: null,
        verifiedAt: null
      },
      {
        id: 'CM-002',
        andonId: 'AD-001',
        groupId: DEFAULT_GROUP_ID,
        type: '永久對策',
        action: '將 SMT-A/B 線全數電磁閥 O-Ring 納入每季預防保養(PM)強制更換表',
        ownerId: 'U_WANG_002',
        ownerName: '王大明',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        dueDate: plus3,
        status: 'planned',
        effectivenessNote: '',
        createdAt: minsAgo(28),
        completedAt: null,
        verifiedAt: null
      },
      {
        id: 'CM-003',
        andonId: 'AD-002',
        groupId: DEFAULT_GROUP_ID,
        type: '永久對策',
        action: '調高組裝2站 M3 螺絲線邊安全庫存上限由 2 盒改為 5 盒並貼補料警示線',
        ownerId: 'U_CHEN_003',
        ownerName: '陳小美',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        dueDate: yesterday,
        status: 'in_progress',
        effectivenessNote: '',
        createdAt: minsAgo(15),
        completedAt: null,
        verifiedAt: null
      },
      {
        id: 'CM-004',
        andonId: 'AD-003',
        groupId: DEFAULT_GROUP_ID,
        type: '永久對策',
        action: '縮短鋼網底面自動擦拭週期由 15 片改為 8 片，連續抽檢 3 班驗證連錫率 < 0.2%',
        ownerId: 'U_ZHANG_004',
        ownerName: '張育誠',
        creatorId: 'U_ZHANG_004',
        creatorName: '張育誠',
        dueDate: tomorrow,
        status: 'verifying',
        effectivenessNote: '已完成參數修改，目前追蹤第 1 班 300 片無連錫。',
        createdAt: minsAgo(20),
        completedAt: minsAgo(5),
        verifiedAt: null
      },
      {
        id: 'CM-005',
        andonId: 'AD-004',
        groupId: DEFAULT_GROUP_ID,
        type: '水平展開',
        action: '包裝 1~3 線全數條碼機更換加強型碳帶張力彈簧並增設每週清潔點檢',
        ownerId: 'U_WANG_002',
        ownerName: '王大明',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        dueDate: today,
        status: 'verified',
        effectivenessNote: '已水平展開至包裝 1~3 線，連續掃描 1,200 箱讀取率 100%，確認結案。',
        createdAt: minsAgo(190),
        completedAt: minsAgo(140),
        verifiedAt: minsAgo(90)
      }
    ],
    todos: [
      {
        id: 'TD-001',
        groupId: DEFAULT_GROUP_ID,
        title: '更換 SMT-A線 3 號吸嘴並做真空值點檢',
        assigneeId: 'U_WANG_002',
        assigneeName: '王大明',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        priority: '緊急',
        dueDate: today,
        linkedAndonId: 'AD-001',
        status: 'in_progress',
        createdAt: minsAgo(40),
        completedAt: null
      },
      {
        id: 'TD-002',
        groupId: DEFAULT_GROUP_ID,
        title: '補充組裝2站 M3 防鬆螺絲 5 盒並更新安全庫存警示值',
        assigneeId: 'U_CHEN_003',
        assigneeName: '陳小美',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        priority: '緊急',
        dueDate: today,
        linkedAndonId: 'AD-002',
        status: 'pending',
        createdAt: minsAgo(18),
        completedAt: null
      },
      {
        id: 'TD-003',
        groupId: DEFAULT_GROUP_ID,
        title: '整理 U12 連錫不良品照片並發出 8D 異常通知單',
        assigneeId: 'U_ZHANG_004',
        assigneeName: '張育誠',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        priority: '高',
        dueDate: today,
        linkedAndonId: 'AD-003',
        status: 'pending',
        createdAt: minsAgo(25),
        completedAt: null
      },
      {
        id: 'TD-004',
        groupId: DEFAULT_GROUP_ID,
        title: '盤點下週工單 SMT 備用吸嘴與濾芯庫存',
        assigneeId: 'U_WANG_002',
        assigneeName: '王大明',
        creatorId: 'U_WANG_002',
        creatorName: '王大明',
        priority: '一般',
        dueDate: tomorrow,
        expectedReply: `${tomorrow} 15:00`,
        replyNote: '',
        autoDetected: false,
        linkedAndonId: '',
        status: 'pending',
        createdAt: minsAgo(150),
        completedAt: null
      },
      {
        id: 'TD-005',
        groupId: DEFAULT_GROUP_ID,
        title: '確認晚班交接表與今日安燈復歸紀錄簽核',
        assigneeId: 'U_LIN_001',
        assigneeName: '林志明',
        creatorId: 'U_LIN_001',
        creatorName: '林志明',
        priority: '高',
        dueDate: today,
        expectedReply: `${today} 17:30`,
        replyNote: '',
        autoDetected: false,
        linkedAndonId: '',
        status: 'pending',
        createdAt: minsAgo(90),
        completedAt: null
      },
      {
        id: 'TD-006',
        groupId: DEFAULT_GROUP_ID,
        title: '核對包裝線備用碳帶批號並上架',
        assigneeId: 'U_CHEN_003',
        assigneeName: '陳小美',
        creatorId: 'U_CHEN_003',
        creatorName: '陳小美',
        priority: '一般',
        dueDate: today,
        linkedAndonId: 'AD-004',
        status: 'done',
        createdAt: minsAgo(200),
        completedAt: minsAgo(120)
      }
    ],
    privateInbox: []
  };
}

class DataStore {
  constructor() {
    this.db = null;
    this.changeListeners = [];
    this.load();
  }

  onChange(fn) {
    this.changeListeners.push(fn);
  }

  emitChange(reason) {
    for (const fn of this.changeListeners) {
      try {
        fn(reason, this.db);
      } catch (err) {
        console.error('[Store] listener error:', err.message);
      }
    }
  }

  load() {
    if (!fs.existsSync(config.DATA_DIR)) {
      fs.mkdirSync(config.DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(config.DB_PATH)) {
      try {
        this.db = JSON.parse(fs.readFileSync(config.DB_PATH, 'utf8'));
        let migrated = false;
        if (!Array.isArray(this.db.privateInbox)) { this.db.privateInbox = []; migrated = true; }
        if (!Array.isArray(this.db.countermeasures)) {
          const seed = createSeedData();
          this.db.countermeasures = seed.countermeasures;
          this.db.meta.nextCountermeasureSeq = seed.meta.nextCountermeasureSeq;
          migrated = true;
        }
        if (!this.db.meta.nextCountermeasureSeq) {
          this.db.meta.nextCountermeasureSeq = (this.db.countermeasures.length || 0) + 1;
          migrated = true;
        }
        for (const a of this.db.andons || []) {
          if (a.rootCause === undefined) { a.rootCause = ''; migrated = true; }
          if (a.autoDetected === undefined) { a.autoDetected = false; migrated = true; }
          if (!Array.isArray(a.matchedKeywords)) { a.matchedKeywords = []; migrated = true; }
        }
        if (!this.db.detectionRules) {
          this.db.detectionRules = JSON.parse(JSON.stringify(DEFAULT_DETECTION_RULES));
          migrated = true;
        }
        if (!Array.isArray(this.db.meetings)) {
          this.db.meetings = [];
          migrated = true;
        }
        if (!this.db.meta.nextMeetingSeq) {
          this.db.meta.nextMeetingSeq = (this.db.meetings.length || 0) + 1;
          migrated = true;
        }
        if (!Array.isArray(this.db.crossGroupAdmins)) {
          this.db.crossGroupAdmins = [...config.CROSS_GROUP_ADMINS];
          migrated = true;
        }
        for (const m of this.db.members || []) {
          if (!Array.isArray(m.groupIds)) {
            m.groupIds = m.groupId && m.groupId !== 'SHARED' ? [m.groupId] : [];
            migrated = true;
          }
        }
        if (migrated) this.save(false);
        return;
      } catch (err) {
        console.error('[Store] 讀取 db.json 失敗，重建預設資料:', err.message);
      }
    }
    this.db = createSeedData();
    this.save(false);
  }

  save(notify = true, reason = 'update') {
    if (!fs.existsSync(config.DATA_DIR)) {
      fs.mkdirSync(config.DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(config.DB_PATH, JSON.stringify(this.db, null, 2), 'utf8');
    if (notify) this.emitChange(reason);
  }

  resetDemo() {
    this.db = createSeedData();
    this.save(true, 'reset');
    return this.db;
  }

  exportSnapshot() {
    return JSON.stringify({
      version: 2,
      exportedAt: new Date().toISOString(),
      meta: this.db.meta,
      crossGroupAdmins: this.getCrossGroupAdmins(),
      detectionRules: this.getDetectionRules(),
      groups: this.db.groups,
      members: this.db.members,
      andons: this.db.andons,
      countermeasures: this.db.countermeasures,
      todos: this.db.todos,
      meetings: this.db.meetings || []
    });
  }

  importSnapshot(rawJson) {
    if (!rawJson) return false;
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!parsed || !Array.isArray(parsed.andons) || !Array.isArray(parsed.todos)) {
      return false;
    }
    this.db = {
      meta: {
        nextAndonSeq: parsed.meta?.nextAndonSeq || parsed.andons.length + 1,
        nextTodoSeq: parsed.meta?.nextTodoSeq || parsed.todos.length + 1,
        nextCountermeasureSeq: parsed.meta?.nextCountermeasureSeq || (parsed.countermeasures?.length || 0) + 1,
        nextMeetingSeq: parsed.meta?.nextMeetingSeq || (parsed.meetings?.length || 0) + 1,
        lastSyncAt: new Date().toISOString(),
        lastSyncStatus: 'restored',
        lastSyncMessage: '已於啟動時從 Google 試算表自動回載完整資料'
      },
      crossGroupAdmins:
        Array.isArray(parsed.crossGroupAdmins) && parsed.crossGroupAdmins.length
          ? parsed.crossGroupAdmins
          : [...config.CROSS_GROUP_ADMINS],
      detectionRules: parsed.detectionRules || JSON.parse(JSON.stringify(DEFAULT_DETECTION_RULES)),
      groups: Array.isArray(parsed.groups) && parsed.groups.length ? parsed.groups : createSeedData().groups,
      members: (Array.isArray(parsed.members) && parsed.members.length ? parsed.members : createSeedData().members).map((m) => ({
        ...m,
        groupIds: Array.isArray(m.groupIds)
          ? m.groupIds.filter((g) => g && g !== 'ALL' && g !== 'SHARED')
          : m.groupId && m.groupId !== 'ALL' && m.groupId !== 'SHARED'
            ? [m.groupId]
            : []
      })),
      andons: parsed.andons,
      countermeasures: Array.isArray(parsed.countermeasures) ? parsed.countermeasures : [],
      todos: parsed.todos,
      meetings: Array.isArray(parsed.meetings) ? parsed.meetings : [],
      privateInbox: []
    };
    this.save(false);
    return true;
  }

  // ===== Cross-Group Admin Permissions (限定跨群組查看權限) =====

  getCrossGroupAdmins() {
    const combined = new Set([
      ...(Array.isArray(this.db.crossGroupAdmins) ? this.db.crossGroupAdmins : []),
      ...(config.CROSS_GROUP_ADMINS || [])
    ]);
    return Array.from(combined).filter(Boolean);
  }

  isCrossGroupAdminLegacyRemoved() { return false; }

  addCrossGroupAdmin(identifier) {
    const clean = String(identifier || '').replace(/^@/, '').trim();
    if (!clean) return this.getCrossGroupAdmins();
    if (!Array.isArray(this.db.crossGroupAdmins)) this.db.crossGroupAdmins = [...config.CROSS_GROUP_ADMINS];
    if (!this.db.crossGroupAdmins.includes(clean)) {
      this.db.crossGroupAdmins.push(clean);
      this.save(true, `addAdmin:${clean}`);
    }
    return this.getCrossGroupAdmins();
  }

  removeCrossGroupAdmin(identifier) {
    const clean = String(identifier || '').replace(/^@/, '').trim().toLowerCase();
    if (!Array.isArray(this.db.crossGroupAdmins)) this.db.crossGroupAdmins = [];
    this.db.crossGroupAdmins = this.db.crossGroupAdmins.filter((a) => a.toLowerCase() !== clean);
    this.save(true, `removeAdmin:${clean}`);
    return this.getCrossGroupAdmins();
  }

  /**
   * 將原本匯入的舊群組資料（依群組名稱或舊 ID）精準綁定到目前真實 LINE 群組 ID
   */
  bindGroupData(sourceQuery, targetGroupId) {
    const q = String(sourceQuery || '').trim().toLowerCase();
    if (!q || !targetGroupId) return null;
    const sourceGroup = this.db.groups.find(
      (g) => g.groupId.toLowerCase() === q || g.name.toLowerCase() === q || g.name.toLowerCase().includes(q)
    );
    if (!sourceGroup) return null;
    const oldId = sourceGroup.groupId;
    if (oldId === targetGroupId) {
      return { groupName: sourceGroup.name, movedAndons: 0, movedTodos: 0, movedCms: 0 };
    }

    let movedAndons = 0;
    let movedTodos = 0;
    let movedCms = 0;

    for (const a of this.db.andons) {
      if (a.groupId === oldId) { a.groupId = targetGroupId; movedAndons++; }
    }
    for (const t of this.db.todos) {
      if (t.groupId === oldId) { t.groupId = targetGroupId; movedTodos++; }
    }
    for (const c of this.db.countermeasures || []) {
      if (c.groupId === oldId) { c.groupId = targetGroupId; movedCms++; }
    }
    for (const m of this.db.members) {
      if (m.groupId === oldId) m.groupId = targetGroupId;
      if (Array.isArray(m.groupIds) && m.groupIds.includes(oldId)) {
        m.groupIds = [...new Set(m.groupIds.map((g) => (g === oldId ? targetGroupId : g)))];
      }
    }

    // 合併群組紀錄（保留友善中文名稱）
    const existingTarget = this.db.groups.find((g) => g.groupId === targetGroupId);
    if (existingTarget) {
      existingTarget.name = sourceGroup.name;
      this.db.groups = this.db.groups.filter((g) => g.groupId !== oldId);
    } else {
      sourceGroup.groupId = targetGroupId;
    }

    this.save(true, `bindGroup:${sourceGroup.name}->${targetGroupId}`);
    return { groupName: sourceGroup.name, movedAndons, movedTodos, movedCms };
  }

  // ===== Groups & Members =====

  ensureGroup(groupId, name = '') {
    const gid = groupId || DEFAULT_GROUP_ID;
    let group = this.db.groups.find((g) => g.groupId === gid);
    if (!group) {
      group = {
        groupId: gid,
        name: name || `LINE 群組 (${gid.slice(-6)})`,
        createdAt: new Date().toISOString()
      };
      this.db.groups.push(group);
      this.save(false);
    } else if (name && (!group.name || /^LINE 群組 \(/.test(group.name))) {
      group.name = name;
      this.save(true, `renameGroup:${gid}`);
    }
    return group;
  }

  updateGroupName(groupId, name) {
    if (!groupId || !name) return null;
    const group = this.ensureGroup(groupId, name);
    if (group.name !== name) {
      group.name = String(name).trim();
      this.save(true, `renameGroup:${groupId}`);
    }
    return group;
  }

  removeMemberFromGroup(userId, groupId) {
    if (!userId || !groupId) return false;
    const member = this.findMemberExact({ userId });
    if (!member) return false;
    let changed = false;
    if (Array.isArray(member.groupIds) && member.groupIds.includes(groupId)) {
      member.groupIds = member.groupIds.filter((g) => g !== groupId);
      changed = true;
    }
    if (member.groupId === groupId) {
      member.groupId = member.groupIds?.[0] || '';
      changed = true;
    }
    if (changed) this.save(true, `memberLeft:${userId}:${groupId}`);
    return changed;
  }

  upsertMember({ userId, displayName, role = '產線成員', groupId = '' }) {
    if (!userId && !displayName) return null;
    const validGroupId = groupId && groupId !== 'ALL' && groupId !== 'SHARED' ? groupId : '';
    if (validGroupId) this.ensureGroup(validGroupId);

    let member = userId
      ? this.db.members.find(
          (m) => m.userId === userId || (Array.isArray(m.userIds) && m.userIds.includes(userId))
        )
      : null;
    if (!member && displayName) {
      member = this.db.members.find((m) => m.displayName.toLowerCase() === String(displayName).trim().toLowerCase());
    }
    const palette = ['#0ea5e9', '#ef4444', '#f59e0b', '#8b5cf6', '#10b981', '#ec4899', '#6366f1'];
    if (!member) {
      member = {
        userId: userId || `U_${Date.now().toString(36)}`,
        displayName: displayName || `成員-${String(userId).slice(-4)}`,
        role,
        avatarColor: palette[this.db.members.length % palette.length],
        groupId: validGroupId,
        groupIds: validGroupId ? [validGroupId] : []
      };
      this.db.members.push(member);
      this.save(false);
    } else {
      let dirty = false;
      if (!Array.isArray(member.groupIds)) {
        member.groupIds = member.groupId ? [member.groupId] : [];
        dirty = true;
      }
      // 若原本是舊 Provider 匯入的成員，新 Provider 真實 userId 登入時自動補記 alias
      if (userId && member.userId !== userId && !userId.startsWith('U_')) {
        if (!Array.isArray(member.userIds)) member.userIds = [member.userId];
        if (!member.userIds.includes(userId)) {
          member.userIds.push(userId);
          dirty = true;
        }
      }
      if (displayName && member.displayName !== displayName && !displayName.startsWith('成員-')) {
        member.displayName = displayName;
        dirty = true;
      }
      if (validGroupId && !member.groupIds.includes(validGroupId)) {
        member.groupIds.push(validGroupId);
        if (!member.groupId) member.groupId = validGroupId;
        dirty = true;
      }
      if (dirty) this.save(false);
    }
    return member;
  }

  getMemberGroupIds(member) {
    if (!member) return [];
    const set = new Set();
    if (Array.isArray(member.groupIds)) {
      for (const gid of member.groupIds) {
        if (gid && gid !== 'ALL' && gid !== 'SHARED') set.add(gid);
      }
    }
    if (member.groupId && member.groupId !== 'ALL' && member.groupId !== 'SHARED') {
      set.add(member.groupId);
    }
    return Array.from(set);
  }

  findMemberExact({ userId = '', displayName = '' } = {}) {
    const uid = String(userId || '').trim().toLowerCase();
    const name = String(displayName || '').trim().toLowerCase();
    if (uid) {
      const byUid =
        this.db.members.find((m) => m.userId.toLowerCase() === uid) ||
        this.db.members.find((m) => Array.isArray(m.userIds) && m.userIds.some((u) => u.toLowerCase() === uid));
      if (byUid) return byUid;
    }
    if (name) {
      const byName = this.db.members.find((m) => m.displayName.trim().toLowerCase() === name);
      if (byName) return byName;
    }
    return null;
  }

  canAccessGroup(actor, targetGroupId) {
    if (this.isCrossGroupAdmin(actor)) return true;
    if (!targetGroupId || targetGroupId === 'ALL' || targetGroupId === '__PERSONAL_ONLY__') return false;
    const member = this.findMemberExact(actor);
    if (!member) return false;
    return this.getMemberGroupIds(member).includes(targetGroupId);
  }

  isCrossGroupAdmin({ userId = '', displayName = '' } = {}) {
    const admins = this.getCrossGroupAdmins();
    if (!admins.length) return false;
    const uid = String(userId || '').trim().toLowerCase();
    const name = String(displayName || '').trim().toLowerCase();
    return admins.some((a) => {
      const target = String(a).trim().toLowerCase();
      if (!target) return false;
      if (uid && uid === target) return true;
      if (name && name === target) return true;
      return false;
    });
  }

  canCloseItem(actor, item) {
    if (!actor || !item) return false;
    if (this.isCrossGroupAdmin(actor)) return true;

    const actorIds = new Set(
      [actor.userId, ...(Array.isArray(actor.userIds) ? actor.userIds : [])]
        .filter(Boolean)
        .map((s) => String(s).trim().toLowerCase())
    );
    const matchedMember = this.findMemberExact(actor);
    if (matchedMember) {
      actorIds.add(matchedMember.userId.toLowerCase());
      for (const u of matchedMember.userIds || []) actorIds.add(String(u).toLowerCase());
    }
    const actorName = String(actor.displayName || matchedMember?.displayName || '').trim().toLowerCase();

    const openerId = String(item.reporterId || item.creatorId || item.organizerId || '').trim().toLowerCase();
    const openerName = String(item.reporterName || item.creatorName || item.organizerName || '').trim().toLowerCase();

    if (openerId && actorIds.has(openerId)) return true;
    if (openerName && actorName && openerName === actorName) return true;
    return false;
  }

  getOpenerName(item) {
    return item?.reporterName || item?.creatorName || item?.organizerName || '開單人';
  }

  listMembers(groupId) {
    if (!groupId || groupId === 'ALL') return this.db.members;
    return this.db.members.filter((m) => this.getMemberGroupIds(m).includes(groupId));
  }

  findMember(query) {
    if (!query) return null;
    const clean = String(query).replace(/^@/, '').trim().toLowerCase();
    if (!clean) return null;
    return (
      this.db.members.find((m) => m.userId.toLowerCase() === clean) ||
      this.db.members.find((m) => Array.isArray(m.userIds) && m.userIds.some((u) => u.toLowerCase() === clean)) ||
      this.db.members.find((m) => m.displayName.toLowerCase() === clean) ||
      this.db.members.find((m) => m.displayName.toLowerCase().includes(clean)) ||
      this.db.members.find((m) => clean.includes(m.displayName.toLowerCase())) ||
      null
    );
  }

  // ===== Detection Rules (自動偵測安燈關鍵字規則) =====

  getDetectionRules() {
    if (!this.db.detectionRules) {
      this.db.detectionRules = JSON.parse(JSON.stringify(DEFAULT_DETECTION_RULES));
    }
    return this.db.detectionRules;
  }

  updateDetectionRules(patch = {}) {
    const rules = this.getDetectionRules();
    if (typeof patch.enabled === 'boolean') rules.enabled = patch.enabled;
    if (Array.isArray(patch.issueKeywords)) {
      rules.issueKeywords = [...new Set(patch.issueKeywords.map((s) => String(s).trim()).filter(Boolean))];
    }
    if (Array.isArray(patch.helpKeywords)) {
      rules.helpKeywords = [...new Set(patch.helpKeywords.map((s) => String(s).trim()).filter(Boolean))];
    }
    this.save(true, 'updateDetectionRules');
    return rules;
  }

  addDetectionKeyword(keyword, bucket = 'issueKeywords') {
    const kw = String(keyword || '').trim();
    if (!kw) return this.getDetectionRules();
    const rules = this.getDetectionRules();
    const key = bucket === 'helpKeywords' ? 'helpKeywords' : 'issueKeywords';
    if (!rules[key].includes(kw)) {
      rules[key].unshift(kw);
      this.save(true, `addKeyword:${kw}`);
    }
    return rules;
  }

  removeDetectionKeyword(keyword, bucket = 'issueKeywords') {
    const kw = String(keyword || '').trim();
    const rules = this.getDetectionRules();
    const key = bucket === 'helpKeywords' ? 'helpKeywords' : 'issueKeywords';
    rules[key] = rules[key].filter((k) => k !== kw);
    this.save(true, `removeKeyword:${kw}`);
    return rules;
  }

  // ===== Andons =====

  decorateAndon(raw) {
    const cms = this.listCountermeasures({ andonId: raw.id });
    const verifiedCount = cms.filter((c) => c.status === 'verified').length;
    const overdueCount = cms.filter((c) => c.isOverdue).length;
    let capaStatus = 'none';
    if (cms.length > 0) {
      if (verifiedCount === cms.length) capaStatus = 'closed';
      else if (overdueCount > 0) capaStatus = 'overdue';
      else capaStatus = 'tracking';
    }
    return {
      ...raw,
      rootCause: raw.rootCause || '',
      autoDetected: Boolean(raw.autoDetected),
      matchedKeywords: Array.isArray(raw.matchedKeywords) ? raw.matchedKeywords : [],
      dismissedAt: raw.dismissedAt || null,
      dismissedBy: raw.dismissedBy || '',
      downtimeMinutes: raw.status === 'dismissed' ? 0 : minutesBetween(raw.createdAt, raw.resolvedAt),
      countermeasureCount: cms.length,
      countermeasureVerifiedCount: verifiedCount,
      countermeasureOverdueCount: overdueCount,
      capaStatus,
      countermeasures: cms
    };
  }

  listAndons({ groupId, status, category, assigneeId, includeDismissed = false } = {}) {
    return this.db.andons
      .filter((a) => (!groupId || groupId === 'ALL' ? true : a.groupId === groupId))
      .filter((a) => {
        if (status === 'dismissed') return a.status === 'dismissed';
        if (!includeDismissed && a.status === 'dismissed') return false;
        if (!status || status === 'all') return true;
        if (status === 'active') return a.status === 'open' || a.status === 'in_progress';
        return a.status === status;
      })
      .filter((a) => (!category || category === 'all' ? true : a.category === category))
      .filter((a) => (!assigneeId ? true : a.assigneeId === assigneeId || a.assigneeName === assigneeId))
      .map((a) => this.decorateAndon(a))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  getLatestDismissableAndon(groupId) {
    const candidates = this.db.andons
      .filter((a) => (!groupId || groupId === 'ALL' ? true : a.groupId === groupId))
      .filter((a) => a.status !== 'dismissed')
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    // 優先找最新一筆自動偵測開啟的，若無則取最新一筆未排除安燈
    const found = candidates.find((a) => a.autoDetected) || candidates[0];
    return found ? this.decorateAndon(found) : null;
  }

  getAndon(id) {
    const found = this.db.andons.find((a) => a.id.toUpperCase() === String(id).toUpperCase());
    if (!found) return null;
    return this.decorateAndon(found);
  }

  createAndon(payload) {
    const seq = this.db.meta.nextAndonSeq++;
    const id = `AD-${String(seq).padStart(3, '0')}`;
    const groupId = payload.groupId || DEFAULT_GROUP_ID;
    this.ensureGroup(groupId);

    let assigneeId = payload.assigneeId || '';
    let assigneeName = payload.assigneeName || '';
    if (!assigneeId && assigneeName) {
      const m = this.findMember(assigneeName);
      if (m) {
        assigneeId = m.userId;
        assigneeName = m.displayName;
      }
    } else if (assigneeId && !assigneeName) {
      const m = this.findMember(assigneeId);
      if (m) assigneeName = m.displayName;
    }

    const andon = {
      id,
      groupId,
      station: (payload.station || '未指定站別').trim(),
      category: normalizeCategory(payload.category),
      severity: normalizeSeverity(payload.severity || '高'),
      title: (payload.title || '產線異常通報').trim(),
      description: (payload.description || '').trim(),
      rootCause: (payload.rootCause || '').trim(),
      reporterId: payload.reporterId || '',
      reporterName: payload.reporterName || '群組成員',
      assigneeId,
      assigneeName: assigneeName || '待認領',
      autoDetected: Boolean(payload.autoDetected),
      matchedKeywords: Array.isArray(payload.matchedKeywords) ? payload.matchedKeywords : [],
      status: 'open',
      createdAt: new Date().toISOString(),
      acknowledgedAt: null,
      resolvedAt: null,
      dismissedAt: null,
      dismissedBy: '',
      resolutionNote: ''
    };

    this.db.andons.unshift(andon);
    this.save(true, `createAndon:${id}`);
    return this.decorateAndon(andon);
  }

  updateAndon(id, patch) {
    const idx = this.db.andons.findIndex((a) => a.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return null;
    const item = this.db.andons[idx];
    const nowIso = new Date().toISOString();

    if (patch.station !== undefined) item.station = String(patch.station).trim();
    if (patch.category !== undefined) item.category = normalizeCategory(patch.category);
    if (patch.severity !== undefined) item.severity = normalizeSeverity(patch.severity);
    if (patch.title !== undefined) item.title = String(patch.title).trim();
    if (patch.description !== undefined) item.description = String(patch.description).trim();
    if (patch.rootCause !== undefined) item.rootCause = String(patch.rootCause).trim();
    if (patch.resolutionNote !== undefined) item.resolutionNote = String(patch.resolutionNote).trim();

    if (patch.assigneeId !== undefined || patch.assigneeName !== undefined) {
      const m = this.findMember(patch.assigneeId || patch.assigneeName);
      item.assigneeId = m ? m.userId : (patch.assigneeId || '');
      item.assigneeName = m ? m.displayName : (patch.assigneeName || '待認領');
    }

    if (patch.status && ['open', 'in_progress', 'resolved', 'dismissed'].includes(patch.status)) {
      item.status = patch.status;
      if (patch.status === 'in_progress' && !item.acknowledgedAt) {
        item.acknowledgedAt = nowIso;
      }
      if (patch.status === 'resolved') {
        if (!item.acknowledgedAt) item.acknowledgedAt = nowIso;
        item.resolvedAt = nowIso;
        item.dismissedAt = null;
        item.dismissedBy = '';
      }
      if (patch.status === 'open') {
        item.resolvedAt = null;
        item.dismissedAt = null;
        item.dismissedBy = '';
      }
      if (patch.status === 'dismissed') {
        item.dismissedAt = nowIso;
        item.dismissedBy = patch.dismissedBy || item.dismissedBy || '群組成員';
      }
    }

    this.save(true, `updateAndon:${item.id}`);
    return this.decorateAndon(item);
  }

  deleteAndon(id) {
    const idx = this.db.andons.findIndex((a) => a.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return false;
    this.db.andons.splice(idx, 1);
    this.save(true, `deleteAndon:${id}`);
    return true;
  }

  // ===== Countermeasures (安燈改善對策追蹤) =====

  decorateCountermeasure(cm) {
    const andon = this.db.andons.find((a) => a.id === cm.andonId);
    return {
      ...cm,
      station: andon?.station || '',
      andonTitle: andon?.title || '',
      andonCategory: andon?.category || '',
      rootCause: andon?.rootCause || '',
      isOverdue: isDateOverdue(cm.dueDate, cm.status)
    };
  }

  listCountermeasures({ groupId, andonId, status, type, ownerId, ownerName, overdueOnly } = {}) {
    const rank = { in_progress: 0, planned: 1, verifying: 2, verified: 3 };
    return (this.db.countermeasures || [])
      .filter((c) => (!groupId || groupId === 'ALL' ? true : c.groupId === groupId))
      .filter((c) => (!andonId ? true : c.andonId.toUpperCase() === String(andonId).toUpperCase()))
      .filter((c) => (!status || status === 'all' ? true : status === 'active' ? c.status !== 'verified' : c.status === status))
      .filter((c) => (!type || type === 'all' ? true : c.type === type))
      .filter((c) => {
        if (!ownerId && !ownerName) return true;
        if (ownerId && c.ownerId === ownerId) return true;
        if (ownerName && c.ownerName === ownerName) return true;
        return false;
      })
      .map((c) => this.decorateCountermeasure(c))
      .filter((c) => (overdueOnly ? c.isOverdue : true))
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if ((rank[a.status] ?? 9) !== (rank[b.status] ?? 9)) return (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
        return String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'));
      });
  }

  getCountermeasure(id) {
    const found = (this.db.countermeasures || []).find((c) => c.id.toUpperCase() === String(id).toUpperCase());
    return found ? this.decorateCountermeasure(found) : null;
  }

  createCountermeasure(payload) {
    const seq = this.db.meta.nextCountermeasureSeq++;
    const id = `CM-${String(seq).padStart(3, '0')}`;
    const andon = this.db.andons.find((a) => a.id.toUpperCase() === String(payload.andonId || '').toUpperCase());
    const groupId = payload.groupId || andon?.groupId || DEFAULT_GROUP_ID;
    this.ensureGroup(groupId);

    // 若一併填寫真因，同步寫回該筆安燈
    if (andon && payload.rootCause && String(payload.rootCause).trim()) {
      andon.rootCause = String(payload.rootCause).trim();
    }

    let ownerId = payload.ownerId || '';
    let ownerName = payload.ownerName || '';
    if (!ownerId && ownerName) {
      const m = this.findMember(ownerName);
      if (m) { ownerId = m.userId; ownerName = m.displayName; }
    } else if (ownerId && !ownerName) {
      const m = this.findMember(ownerId);
      if (m) ownerName = m.displayName;
    }
    if (!ownerName) {
      ownerId = payload.creatorId || andon?.assigneeId || '';
      ownerName = payload.creatorName || andon?.assigneeName || '未指派';
    }

    const cm = {
      id,
      andonId: andon ? andon.id : String(payload.andonId || '').toUpperCase(),
      groupId,
      type: normalizeCountermeasureType(payload.type || '永久對策'),
      action: (payload.action || '未命名改善對策').trim(),
      ownerId,
      ownerName,
      creatorId: payload.creatorId || '',
      creatorName: payload.creatorName || '群組成員',
      dueDate: (payload.dueDate || todayIsoDate()).trim(),
      status: ['planned', 'in_progress', 'verifying', 'verified'].includes(payload.status) ? payload.status : 'planned',
      effectivenessNote: (payload.effectivenessNote || '').trim(),
      createdAt: new Date().toISOString(),
      completedAt: null,
      verifiedAt: null
    };

    this.db.countermeasures.unshift(cm);
    this.save(true, `createCountermeasure:${id}`);
    return this.decorateCountermeasure(cm);
  }

  updateCountermeasure(id, patch) {
    const idx = (this.db.countermeasures || []).findIndex((c) => c.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return null;
    const item = this.db.countermeasures[idx];
    const nowIso = new Date().toISOString();

    if (patch.type !== undefined) item.type = normalizeCountermeasureType(patch.type);
    if (patch.action !== undefined) item.action = String(patch.action).trim();
    if (patch.dueDate !== undefined) item.dueDate = String(patch.dueDate).trim();
    if (patch.effectivenessNote !== undefined) item.effectivenessNote = String(patch.effectivenessNote).trim();

    if (patch.ownerId !== undefined || patch.ownerName !== undefined) {
      const m = this.findMember(patch.ownerId || patch.ownerName);
      item.ownerId = m ? m.userId : (patch.ownerId || '');
      item.ownerName = m ? m.displayName : (patch.ownerName || '未指派');
    }

    if (patch.status && ['planned', 'in_progress', 'verifying', 'verified'].includes(patch.status)) {
      item.status = patch.status;
      if (patch.status === 'verifying' && !item.completedAt) {
        item.completedAt = nowIso;
      }
      if (patch.status === 'verified') {
        if (!item.completedAt) item.completedAt = nowIso;
        item.verifiedAt = nowIso;
      }
      if (patch.status === 'planned' || patch.status === 'in_progress') {
        item.verifiedAt = null;
      }
    }

    this.save(true, `updateCountermeasure:${item.id}`);
    return this.decorateCountermeasure(item);
  }

  deleteCountermeasure(id) {
    const idx = (this.db.countermeasures || []).findIndex((c) => c.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return false;
    this.db.countermeasures.splice(idx, 1);
    this.save(true, `deleteCountermeasure:${id}`);
    return true;
  }

  // ===== Todos =====

  decorateTodo(t) {
    return {
      ...t,
      expectedReply: t.expectedReply || '',
      replyNote: t.replyNote || '',
      autoDetected: Boolean(t.autoDetected),
      isOverdue: t.status !== 'done' && t.status !== 'dismissed' && Boolean(t.dueDate && String(t.dueDate).slice(0, 10) < todayIsoDate())
    };
  }

  listTodos({ groupId, status, assigneeId, assigneeName, includeDismissed = false } = {}) {
    return this.db.todos
      .filter((t) => (!groupId || groupId === 'ALL' ? true : t.groupId === groupId))
      .filter((t) => {
        if (status === 'dismissed') return t.status === 'dismissed';
        if (!includeDismissed && t.status === 'dismissed') return false;
        if (!status || status === 'all') return true;
        if (status === 'active') return t.status !== 'done' && t.status !== 'dismissed';
        return t.status === status;
      })
      .filter((t) => {
        if (!assigneeId && !assigneeName) return true;
        if (assigneeId && t.assigneeId === assigneeId) return true;
        if (assigneeName && t.assigneeName === assigneeName) return true;
        return false;
      })
      .map((t) => this.decorateTodo(t))
      .sort((a, b) => {
        const rank = { pending: 0, in_progress: 1, pending_review: 2, done: 3, dismissed: 4 };
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        const pRank = { 緊急: 0, 高: 1, 一般: 2 };
        if ((pRank[a.priority] ?? 2) !== (pRank[b.priority] ?? 2)) {
          return (pRank[a.priority] ?? 2) - (pRank[b.priority] ?? 2);
        }
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
  }

  getTodo(id) {
    const found = this.db.todos.find((t) => t.id.toUpperCase() === String(id).toUpperCase());
    return found ? this.decorateTodo(found) : null;
  }

  getLatestDismissableTodo(groupId) {
    const candidates = this.db.todos
      .filter((t) => (!groupId || groupId === 'ALL' ? true : t.groupId === groupId))
      .filter((t) => t.status !== 'dismissed')
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const found = candidates.find((t) => t.autoDetected) || candidates[0];
    return found ? this.decorateTodo(found) : null;
  }

  createTodo(payload) {
    const seq = this.db.meta.nextTodoSeq++;
    const id = `TD-${String(seq).padStart(3, '0')}`;
    const groupId = payload.groupId || DEFAULT_GROUP_ID;
    this.ensureGroup(groupId);

    let assigneeId = payload.assigneeId || '';
    let assigneeName = payload.assigneeName || '';
    if (!assigneeId && assigneeName) {
      const m = this.findMember(assigneeName);
      if (m) {
        assigneeId = m.userId;
        assigneeName = m.displayName;
      }
    } else if (assigneeId && !assigneeName) {
      const m = this.findMember(assigneeId);
      if (m) assigneeName = m.displayName;
    }

    if (!assigneeName) {
      assigneeId = payload.creatorId || '';
      assigneeName = payload.creatorName || '未指派';
    }

    const todo = {
      id,
      groupId,
      title: (payload.title || '未命名待辦事項').trim(),
      assigneeId,
      assigneeName,
      creatorId: payload.creatorId || '',
      creatorName: payload.creatorName || '群組成員',
      priority: normalizeSeverity(payload.priority || '一般'),
      dueDate: (payload.dueDate || todayIsoDate()).trim(),
      expectedReply: (payload.expectedReply || '').trim(),
      replyNote: (payload.replyNote || '').trim(),
      autoDetected: Boolean(payload.autoDetected),
      linkedAndonId: (payload.linkedAndonId || '').trim().toUpperCase(),
      status: 'pending',
      createdAt: new Date().toISOString(),
      completedAt: null
    };

    this.db.todos.unshift(todo);
    this.save(true, `createTodo:${id}`);
    return this.decorateTodo(todo);
  }

  updateTodo(id, patch) {
    const idx = this.db.todos.findIndex((t) => t.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return null;
    const item = this.db.todos[idx];

    if (patch.title !== undefined) item.title = String(patch.title).trim();
    if (patch.priority !== undefined) item.priority = normalizeSeverity(patch.priority);
    if (patch.dueDate !== undefined) item.dueDate = String(patch.dueDate).trim();
    if (patch.expectedReply !== undefined) item.expectedReply = String(patch.expectedReply).trim();
    if (patch.replyNote !== undefined) item.replyNote = String(patch.replyNote).trim();
    if (patch.linkedAndonId !== undefined) item.linkedAndonId = String(patch.linkedAndonId).trim().toUpperCase();

    if (patch.assigneeId !== undefined || patch.assigneeName !== undefined) {
      const m = this.findMember(patch.assigneeId || patch.assigneeName);
      item.assigneeId = m ? m.userId : (patch.assigneeId || '');
      item.assigneeName = m ? m.displayName : (patch.assigneeName || '未指派');
    }

    if (patch.status && ['pending', 'in_progress', 'pending_review', 'done', 'dismissed'].includes(patch.status)) {
      item.status = patch.status;
      item.completedAt = patch.status === 'done' ? new Date().toISOString() : null;
    }

    this.save(true, `updateTodo:${item.id}`);
    return this.decorateTodo(item);
  }

  deleteTodo(id) {
    const idx = this.db.todos.findIndex((t) => t.id.toUpperCase() === String(id).toUpperCase());
    if (idx === -1) return false;
    this.db.todos.splice(idx, 1);
    this.save(true, `deleteTodo:${id}`);
    return true;
  }

  // ===== Meeting Invites (會議邀請：僅接受 / 拒絕並提議改期，絕不列為待辦事項) =====

  decorateMeeting(m) {
    const responses = Array.isArray(m.responses) ? m.responses : [];
    const accepted = responses.filter((r) => r.status === 'accepted');
    const declined = responses.filter((r) => r.status === 'declined');
    const pending = responses.filter((r) => r.status === 'pending');
    return {
      ...m,
      responses,
      acceptedCount: accepted.length,
      declinedCount: declined.length,
      pendingCount: pending.length
    };
  }

  listMeetings({ groupId, status = 'all', includeDismissed = false } = {}) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    let list = [...this.db.meetings];
    if (groupId && groupId !== 'ALL') {
      list = list.filter((m) => m.groupId === groupId);
    }
    if (status === 'dismissed' || status === 'cancelled') {
      list = list.filter((m) => m.status === status);
    } else {
      if (!includeDismissed) {
        list = list.filter((m) => m.status !== 'dismissed');
      }
      if (status === 'active') {
        list = list.filter((m) => m.status === 'open');
      } else if (status !== 'all') {
        list = list.filter((m) => m.status === status);
      }
    }
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return list.map((m) => this.decorateMeeting(m));
  }

  getMeeting(id) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    const found = this.db.meetings.find((m) => m.id.toUpperCase() === String(id || '').toUpperCase());
    return found ? this.decorateMeeting(found) : null;
  }

  createMeeting({
    groupId = DEFAULT_GROUP_ID,
    title,
    scheduledTime = '',
    dueDate = '',
    location = '',
    invitees = [],
    allMembers = false,
    organizerId = '',
    organizerName = '群組成員',
    autoDetected = false
  }) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    this.ensureGroup(groupId);
    if (!this.db.meta.nextMeetingSeq) this.db.meta.nextMeetingSeq = this.db.meetings.length + 1;
    const seq = this.db.meta.nextMeetingSeq++;
    const id = `MT-${String(seq).padStart(3, '0')}`;

    const organizer = this.findMemberExact({ userId: organizerId, displayName: organizerName });
    const finalOrgId = organizer?.userId || organizerId || '';
    const finalOrgName = organizer?.displayName || organizerName || '群組成員';

    // 整理受邀名單（若有指定受邀人則建立初始待回覆紀錄；發起人預設為已接受）
    const seen = new Set();
    const responses = [];
    const addInvitee = (uid, name, defaultStatus = 'pending') => {
      const matched = this.findMemberExact({ userId: uid, displayName: name }) || this.findMember(name);
      const finalUid = matched?.userId || uid || '';
      const finalName = matched?.displayName || name || '';
      const key = (finalUid || finalName).toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      responses.push({
        userId: finalUid,
        displayName: finalName,
        status: defaultStatus,
        proposedTime: '',
        note: '',
        respondedAt: defaultStatus === 'accepted' ? new Date().toISOString() : null
      });
    };

    if (Array.isArray(invitees) && invitees.length > 0) {
      for (const inv of invitees) {
        if (typeof inv === 'string') addInvitee('', inv, 'pending');
        else addInvitee(inv.userId || '', inv.displayName || '', 'pending');
      }
    } else if (allMembers) {
      for (const m of this.listMembers(groupId)) {
        const isOrg = (finalOrgId && m.userId === finalOrgId) || m.displayName === finalOrgName;
        if (!isOrg) addInvitee(m.userId, m.displayName, 'pending');
      }
    }

    const meeting = {
      id,
      groupId,
      title: String(title || '群組會議邀請').trim(),
      scheduledTime: String(scheduledTime || dueDate || todayIsoDate()).trim(),
      dueDate: dueDate || todayIsoDate(),
      location: String(location || '').trim(),
      allMembers: Boolean(allMembers),
      organizerId: finalOrgId,
      organizerName: finalOrgName,
      status: 'open', // open | cancelled | dismissed
      autoDetected: Boolean(autoDetected),
      responses,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.db.meetings.unshift(meeting);
    this.save(true, `createMeeting:${id}`);
    return this.decorateMeeting(meeting);
  }

  respondMeeting(id, { userId = '', displayName = '', status = 'accepted', proposedTime = '', note = '' }) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    const meeting = this.db.meetings.find((m) => m.id.toUpperCase() === String(id || '').toUpperCase());
    if (!meeting) return null;

    const matched = this.findMemberExact({ userId, displayName }) || this.findMember(displayName);
    const finalUid = matched?.userId || userId || '';
    const finalName = matched?.displayName || displayName || '群組成員';
    const normStatus = status === 'declined' ? 'declined' : 'accepted';

    if (!Array.isArray(meeting.responses)) meeting.responses = [];
    let entry = meeting.responses.find(
      (r) =>
        (finalUid && r.userId && r.userId.toLowerCase() === finalUid.toLowerCase()) ||
        (finalName && r.displayName && r.displayName.trim().toLowerCase() === finalName.trim().toLowerCase())
    );
    if (!entry) {
      entry = { userId: finalUid, displayName: finalName, status: normStatus, proposedTime: '', note: '', respondedAt: null };
      meeting.responses.push(entry);
    } else {
      if (finalUid && !entry.userId) entry.userId = finalUid;
      if (finalName) entry.displayName = finalName;
    }

    entry.status = normStatus;
    entry.proposedTime = normStatus === 'declined' ? String(proposedTime || '').trim() : '';
    entry.note = String(note || '').trim();
    entry.respondedAt = new Date().toISOString();
    meeting.updatedAt = new Date().toISOString();

    this.save(true, `respondMeeting:${meeting.id}:${normStatus}`);
    return this.decorateMeeting(meeting);
  }

  updateMeeting(id, patch = {}) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    const meeting = this.db.meetings.find((m) => m.id.toUpperCase() === String(id || '').toUpperCase());
    if (!meeting) return null;

    if (patch.title !== undefined) meeting.title = String(patch.title).trim();
    if (patch.location !== undefined) meeting.location = String(patch.location).trim();
    if (patch.dueDate !== undefined) meeting.dueDate = String(patch.dueDate).trim();
    if (patch.scheduledTime !== undefined) {
      const nextTime = String(patch.scheduledTime).trim();
      if (nextTime && nextTime !== meeting.scheduledTime) {
        meeting.scheduledTime = nextTime;
        // 改期後若明確要求重置回覆（預設把原本提議改期的成員重置為待確認）
        if (patch.resetDeclined !== false && Array.isArray(meeting.responses)) {
          for (const r of meeting.responses) {
            if (r.status === 'declined') {
              r.status = 'pending';
              r.proposedTime = '';
            }
          }
        }
      }
    }
    if (patch.status && ['open', 'cancelled', 'dismissed'].includes(patch.status)) {
      meeting.status = patch.status;
    }
    meeting.updatedAt = new Date().toISOString();
    this.save(true, `updateMeeting:${meeting.id}`);
    return this.decorateMeeting(meeting);
  }

  deleteMeeting(id) {
    if (!Array.isArray(this.db.meetings)) this.db.meetings = [];
    const idx = this.db.meetings.findIndex((m) => m.id.toUpperCase() === String(id || '').toUpperCase());
    if (idx === -1) return false;
    this.db.meetings.splice(idx, 1);
    this.save(true, `deleteMeeting:${id}`);
    return true;
  }

  exportMeetingsCsv(groupId) {
    const statusLabel = { open: '進行中', cancelled: '已取消', dismissed: '非會議' };
    const rows = [
      ['會議編號', '會議主題', '會議時間', '地點/方式', '發起人', '狀態', '已接受', '拒絕/提議改期', '待回覆', '回覆明細', '建立時間']
    ];
    for (const m of this.listMeetings({ groupId })) {
      const detail = (m.responses || [])
        .map((r) => {
          if (r.status === 'accepted') return `${r.displayName}:接受`;
          if (r.status === 'declined') return `${r.displayName}:拒絕${r.proposedTime ? `(提議:${r.proposedTime})` : ''}`;
          return `${r.displayName}:待回覆`;
        })
        .join(' / ');
      rows.push([
        m.id,
        m.title,
        m.scheduledTime,
        m.location || '',
        m.organizerName,
        statusLabel[m.status] || m.status,
        String(m.acceptedCount),
        String(m.declinedCount),
        String(m.pendingCount),
        detail,
        m.createdAt
      ]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  // ===== Personal Summary (點擊查看個人剩餘待辦 + 負責安燈 + 改善對策) =====

  getPersonalSummary({ userId, displayName, groupId }) {
    const member = this.findMember(userId) || this.findMember(displayName) || {
      userId: userId || '',
      displayName: displayName || '群組成員',
      role: '產線成員'
    };

    const nameMatches = (targetName) => {
      if (!member.displayName || !targetName) return false;
      const a = member.displayName.toLowerCase();
      const b = String(targetName).toLowerCase();
      return a === b || a.includes(b) || b.includes(a);
    };

    const allTodos = this.listTodos({ groupId }).filter(
      (t) => (member.userId && t.assigneeId === member.userId) || nameMatches(t.assigneeName)
    );
    const remainingTodos = allTodos.filter((t) => t.status !== 'done');
    const doneTodos = allTodos.filter((t) => t.status === 'done');

    const activeAndons = this.listAndons({ groupId, status: 'active' }).filter(
      (a) => (member.userId && a.assigneeId === member.userId) || nameMatches(a.assigneeName)
    );

    const activeCountermeasures = this.listCountermeasures({ groupId, status: 'active' }).filter(
      (c) => (member.userId && c.ownerId === member.userId) || nameMatches(c.ownerName)
    );

    const unclaimedAndons = this.listAndons({ groupId, status: 'open' }).filter(
      (a) => !a.assigneeId || a.assigneeName === '待認領'
    );

    const activeMeetings = this.listMeetings({ groupId, status: 'active' });
    const pendingMeetings = activeMeetings.filter((m) => {
      const myResp = (m.responses || []).find(
        (r) => (member.userId && r.userId === member.userId) || nameMatches(r.displayName)
      );
      if (myResp) return myResp.status === 'pending';
      return m.allMembers && !((member.userId && m.organizerId === member.userId) || nameMatches(m.organizerName));
    });

    return {
      member,
      remainingTodos,
      doneCount: doneTodos.length,
      totalTodoCount: allTodos.length,
      activeAndons,
      activeCountermeasures,
      unclaimedAndons,
      pendingMeetings
    };
  }

  // ===== Statistics =====

  getStats(groupId) {
    // 嚴格排除 status === 'dismissed'（非安燈/誤判）不納入任何安燈統計
    const andons = this.listAndons({ groupId, includeDismissed: false });
    const dismissedAndons = this.listAndons({ groupId, status: 'dismissed' });
    const todos = this.listTodos({ groupId });
    const countermeasures = this.listCountermeasures({ groupId });
    const members = this.listMembers(groupId);

    const openAndons = andons.filter((a) => a.status === 'open');
    const inProgressAndons = andons.filter((a) => a.status === 'in_progress');
    const resolvedAndons = andons.filter((a) => a.status === 'resolved');

    const avgResolutionMinutes = resolvedAndons.length
      ? Math.round(
          resolvedAndons.reduce((sum, a) => sum + a.downtimeMinutes, 0) / resolvedAndons.length
        )
      : 0;

    const byCategory = ANDON_CATEGORIES.map((cat) => {
      const items = andons.filter((a) => a.category === cat.key);
      return {
        category: cat.key,
        icon: cat.icon,
        color: cat.color,
        total: items.length,
        open: items.filter((a) => a.status === 'open').length,
        inProgress: items.filter((a) => a.status === 'in_progress').length,
        resolved: items.filter((a) => a.status === 'resolved').length
      };
    });

    const stationMap = new Map();
    for (const a of andons) {
      const cur = stationMap.get(a.station) || { station: a.station, total: 0, active: 0 };
      cur.total += 1;
      if (a.status !== 'resolved') cur.active += 1;
      stationMap.set(a.station, cur);
    }
    const byStation = Array.from(stationMap.values()).sort((a, b) => b.total - a.total);

    const pendingTodos = todos.filter((t) => t.status === 'pending');
    const inProgressTodos = todos.filter((t) => t.status === 'in_progress' || t.status === 'pending_review');
    const pendingReviewTodos = todos.filter((t) => t.status === 'pending_review');
    const doneTodos = todos.filter((t) => t.status === 'done');
    const completionRate = todos.length ? Math.round((doneTodos.length / todos.length) * 100) : 100;

    // 改善對策統計
    const cmPlanned = countermeasures.filter((c) => c.status === 'planned').length;
    const cmInProgress = countermeasures.filter((c) => c.status === 'in_progress').length;
    const cmVerifying = countermeasures.filter((c) => c.status === 'verifying').length;
    const cmVerified = countermeasures.filter((c) => c.status === 'verified').length;
    const cmOverdue = countermeasures.filter((c) => c.isOverdue).length;
    const cmActive = countermeasures.length - cmVerified;
    const cmClosureRate = countermeasures.length ? Math.round((cmVerified / countermeasures.length) * 100) : 100;

    const memberSet = new Map();
    const ensureMemberStat = (userId, displayName, role = '群組成員', avatarColor = '#64748b') => {
      const key = displayName || '未指派';
      if (!memberSet.has(key)) {
        memberSet.set(key, {
          userId: userId || '',
          displayName: key,
          role,
          avatarColor,
          remainingTodos: 0,
          doneTodos: 0,
          activeAndons: 0,
          activeCountermeasures: 0
        });
      }
      return memberSet.get(key);
    };

    for (const m of members) {
      ensureMemberStat(m.userId, m.displayName, m.role || '產線成員', m.avatarColor || '#0ea5e9');
    }

    for (const t of todos) {
      const entry = ensureMemberStat(t.assigneeId, t.assigneeName);
      if (t.status === 'done') entry.doneTodos += 1;
      else entry.remainingTodos += 1;
    }

    for (const a of andons) {
      if (a.status === 'resolved') continue;
      if (!a.assigneeName || a.assigneeName === '待認領') continue;
      ensureMemberStat(a.assigneeId, a.assigneeName).activeAndons += 1;
    }

    for (const c of countermeasures) {
      if (c.status === 'verified') continue;
      if (!c.ownerName || c.ownerName === '未指派') continue;
      ensureMemberStat(c.ownerId, c.ownerName).activeCountermeasures += 1;
    }

    const byMember = Array.from(memberSet.values()).sort(
      (a, b) =>
        (b.remainingTodos + b.activeAndons + b.activeCountermeasures) -
        (a.remainingTodos + a.activeAndons + a.activeCountermeasures)
    );

    return {
      andon: {
        total: andons.length,
        open: openAndons.length,
        inProgress: inProgressAndons.length,
        active: openAndons.length + inProgressAndons.length,
        resolved: resolvedAndons.length,
        dismissed: dismissedAndons.length,
        avgResolutionMinutes
      },
      countermeasure: {
        total: countermeasures.length,
        planned: cmPlanned,
        inProgress: cmInProgress,
        verifying: cmVerifying,
        verified: cmVerified,
        active: cmActive,
        overdue: cmOverdue,
        closureRate: cmClosureRate
      },
      todo: {
        total: todos.length,
        pending: pendingTodos.length,
        inProgress: inProgressTodos.length,
        pendingReview: pendingReviewTodos.length,
        remaining: pendingTodos.length + inProgressTodos.length,
        done: doneTodos.length,
        completionRate
      },
      meeting: (() => {
        const meetings = this.listMeetings({ groupId });
        const openMeetings = meetings.filter((m) => m.status === 'open');
        return {
          total: meetings.length,
          open: openMeetings.length,
          cancelled: meetings.filter((m) => m.status === 'cancelled').length
        };
      })(),
      byCategory,
      byStation,
      byMember,
      sync: {
        mode: config.getSheetsMode(),
        lastSyncAt: this.db.meta.lastSyncAt,
        lastSyncStatus: this.db.meta.lastSyncStatus,
        lastSyncMessage: this.db.meta.lastSyncMessage
      }
    };
  }

  // ===== Simulated Private Push Inbox =====

  pushSimulatedPrivate(userId, displayName, message) {
    this.db.privateInbox.unshift({
      id: `PM-${Date.now().toString(36)}`,
      userId,
      displayName,
      message,
      createdAt: new Date().toISOString()
    });
    if (this.db.privateInbox.length > 30) {
      this.db.privateInbox = this.db.privateInbox.slice(0, 30);
    }
    this.save(false);
  }

  listSimulatedPrivate(userId) {
    if (!userId) return this.db.privateInbox;
    return this.db.privateInbox.filter((m) => m.userId === userId);
  }

  updateSyncMeta({ status, message }) {
    this.db.meta.lastSyncAt = new Date().toISOString();
    this.db.meta.lastSyncStatus = status;
    this.db.meta.lastSyncMessage = message;
    this.save(false);
  }

  // ===== CSV Exports (UTF-8 BOM for Taiwan Excel) =====

  exportAndonsCsv(groupId) {
    const statusLabel = { open: '亮燈中', in_progress: '處理中', resolved: '已復歸' };
    const rows = [
      ['安燈單號', '產線/站別', '異常類別', '緊急度', '狀態', '異常簡述', '詳細說明', '真因分析', '改善對策進度', '通報人', '負責人', '通報時間', '接手時間', '復歸時間', '耗時(分鐘)', '處理對策']
    ];
    for (const a of this.listAndons({ groupId })) {
      rows.push([
        a.id,
        a.station,
        a.category,
        a.severity,
        statusLabel[a.status] || a.status,
        a.title,
        a.description,
        a.rootCause || '',
        `${a.countermeasureVerifiedCount}/${a.countermeasureCount} 已驗證`,
        a.reporterName,
        a.assigneeName,
        a.createdAt,
        a.acknowledgedAt || '',
        a.resolvedAt || '',
        String(a.downtimeMinutes),
        a.resolutionNote || ''
      ]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  exportCountermeasuresCsv(groupId) {
    const statusLabel = { planned: '已擬定', in_progress: '執行中', verifying: '效果確認中', verified: '已驗證結案' };
    const rows = [
      ['對策單號', '關聯安燈', '產線/站別', '安燈問題', '真因分析', '對策類型', '改善對策內容', '負責人', '預計完成日', '狀態', '是否逾期', '效果確認/驗證紀錄', '建立時間', '驗證結案時間']
    ];
    for (const c of this.listCountermeasures({ groupId })) {
      rows.push([
        c.id,
        c.andonId,
        c.station,
        c.andonTitle,
        c.rootCause,
        c.type,
        c.action,
        c.ownerName,
        c.dueDate,
        statusLabel[c.status] || c.status,
        c.isOverdue ? '逾期' : '正常',
        c.effectivenessNote || '',
        c.createdAt,
        c.verifiedAt || ''
      ]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  exportTodosCsv(groupId) {
    const statusLabel = { pending: '待辦', in_progress: '進行中', pending_review: '待開單人驗收', done: '已完成' };
    const rows = [
      ['待辦單號', '待辦內容', '負責人', '優先級', '狀態', '預計回覆時間', '預計完成日', '回覆/結案備註', '關聯安燈', '建立人', '建立時間', '完成時間']
    ];
    for (const t of this.listTodos({ groupId })) {
      rows.push([
        t.id,
        t.title,
        t.assigneeName,
        t.priority,
        statusLabel[t.status] || t.status,
        t.expectedReply || t.dueDate || '',
        t.dueDate,
        t.replyNote || '',
        t.linkedAndonId || '',
        t.creatorName,
        t.createdAt,
        t.completedAt || ''
      ]);
    }
    return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }
}

function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const store = new DataStore();

module.exports = {
  store,
  DEFAULT_GROUP_ID,
  ANDON_CATEGORIES,
  SEVERITIES,
  COUNTERMEASURE_TYPES,
  COUNTERMEASURE_STATUSES,
  normalizeCategory,
  normalizeSeverity,
  normalizeCountermeasureType
};
