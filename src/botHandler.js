const config = require('./config');
const { store, DEFAULT_GROUP_ID, normalizeCategory, normalizeCountermeasureType } = require('./store');
const { detectAndonFromText } = require('./andonDetector');
const {
  detectNonAndonTodosFromText,
  detectMeetingFromText,
  extractMentions,
  parseExpectedReply,
  getTaipeiDateParts
} = require('./todoDetector');
const { buildDailyDigestForGroup } = require('./scheduler');
const lineClient = require('./lineClient');
const flex = require('./flexTemplates');

async function resolveActor(event) {
  const source = event.source || {};
  const sourceType = source.type || 'group';
  // 關鍵安全修正：1 對 1 好友聊天（source.type === 'user'）不可套用 DEFAULT_GROUP_ID 或其他群組！
  const rawGroupId = sourceType === 'user' ? '' : (source.groupId || source.roomId || event.groupId || DEFAULT_GROUP_ID);
  const userId = source.userId || event.userId || 'U_GUEST';

  let displayName = event.displayName || '';
  const existing = store.findMemberExact({ userId });
  if (!displayName && existing) {
    displayName = existing.displayName;
  }
  if (!displayName && config.isLineConfigured() && userId && !userId.startsWith('U_')) {
    const profile = await lineClient.getMemberProfile({
      groupId: source.groupId,
      roomId: source.roomId,
      userId
    });
    if (profile?.displayName) displayName = profile.displayName;
  }
  if (!displayName) displayName = `成員-${String(userId).slice(-4)}`;

  // 若在真實群組內且群組名稱尚未取得，自動呼叫 LINE API 抓真實群組名稱
  if (source.groupId && config.isLineConfigured()) {
    const grp = store.ensureGroup(source.groupId);
    if (!grp.name || /^LINE 群組 \(/.test(grp.name)) {
      const summary = await lineClient.getGroupSummary(source.groupId).catch(() => null);
      if (summary?.groupName) {
        store.updateGroupName(source.groupId, summary.groupName);
      }
    }
  }

  // 只有在真實群組內發言/點擊時，才把該群組加入成員的授權 groupIds（單純加好友 groupId 為空，不授權任何群組）
  const member = store.upsertMember({ userId, displayName, groupId: rawGroupId });
  const allowedGroupIds = store.getMemberGroupIds(member);
  const isAdmin = store.isCrossGroupAdmin({ userId: member.userId, displayName: member.displayName });

  // 若在 1 對 1 聊天室：管理員預設看 ALL，有單一授權群組者看該群組，無授權群組者（剛加好友）鎖定為 ''
  let effectiveGroupId = rawGroupId;
  if (sourceType === 'user') {
    if (isAdmin) effectiveGroupId = 'ALL';
    else if (allowedGroupIds.length === 1) effectiveGroupId = allowedGroupIds[0];
    else effectiveGroupId = '';
  }

  return {
    groupId: effectiveGroupId,
    rawGroupId,
    allowedGroupIds,
    isAdmin,
    userId: member.userId,
    displayName: member.displayName,
    sourceType
  };
}

function extractDate(text) {
  let dueDate = getTaipeiDateParts().dateStr;
  let rest = text;
  const dateMatch = rest.match(/(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\/\d{1,2})/);
  if (dateMatch) {
    const rawDate = dateMatch[1];
    if (rawDate.includes('/') && rawDate.length <= 5) {
      const [m, d] = rawDate.split('/');
      const year = getTaipeiDateParts().year;
      dueDate = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    } else {
      dueDate = rawDate.replace(/\//g, '-');
    }
    rest = rest.replace(dateMatch[0], '').trim();
  }
  return { dueDate, rest };
}

function parseAndonCommand(text) {
  const body = text.replace(/^\/?(?:安燈|andon)\s*/i, '').trim();
  if (!body) return null;

  let assigneeName = '';
  let cleaned = body.replace(/@(\S+)/, (_, name) => {
    assigneeName = name.trim();
    return '';
  }).trim();

  let severity = '高';
  if (/緊急|急件|停線|P0/i.test(cleaned)) severity = '緊急';

  const parts = cleaned.split(/\s+/);
  let station = '產線現場';
  let category = '設備異常';
  let title = cleaned;

  if (parts.length >= 3) {
    station = parts[0];
    category = normalizeCategory(parts[1]);
    title = parts.slice(2).join(' ');
  } else if (parts.length === 2) {
    station = parts[0];
    category = normalizeCategory(parts[1]);
    title = parts[1];
  } else {
    category = normalizeCategory(cleaned);
    title = cleaned;
  }

  return { station, category, severity, title, assigneeName };
}

function parseCountermeasureCommand(text) {
  // 格式：/對策 AD-001 [暫時/永久/水平] 對策內容 [@負責人] [期限]
  const body = text.replace(/^\/?(?:對策|改善對策|capa)\s*/i, '').trim();
  if (!body) return null;

  const andonMatch = body.match(/\b(AD-\d+)\b/i);
  if (!andonMatch) return null;
  const andonId = andonMatch[1].toUpperCase();
  let rest = body.replace(andonMatch[0], '').trim();

  let ownerName = '';
  rest = rest.replace(/@(\S+)/, (_, name) => {
    ownerName = name.trim();
    return '';
  }).trim();

  const { dueDate, rest: afterDate } = extractDate(rest);
  rest = afterDate;

  let type = '永久對策';
  const typeMatch = rest.match(/^(暫時對策|暫時|臨時|應急|永久對策|永久|根治|水平展開|水平|橫展)\s+/);
  if (typeMatch) {
    type = normalizeCountermeasureType(typeMatch[1]);
    rest = rest.slice(typeMatch[0].length).trim();
  }

  return {
    andonId,
    type,
    action: rest || '請補充改善對策內容',
    ownerName,
    dueDate
  };
}

function parseTodoCommand(text) {
  const body = text.replace(/^\/?(?:待辦|代辦|todo)\s*/i, '').trim();
  if (!body) return null;

  let assigneeName = '';
  let cleaned = body.replace(/@(\S+)/, (_, name) => {
    assigneeName = name.trim();
    return '';
  }).trim();

  const parsedReply = parseExpectedReply(cleaned);
  let dueDate = parsedReply.dueDate;
  let expectedReply = parsedReply.expectedReply;
  if (parsedReply.matchedPhrase && cleaned.length > parsedReply.matchedPhrase.length + 2) {
    cleaned = cleaned.replace(parsedReply.matchedPhrase, '').replace(/[，,。\s]+$/, '').trim();
  } else {
    const ext = extractDate(cleaned);
    dueDate = ext.dueDate;
    cleaned = ext.rest;
  }

  let linkedAndonId = '';
  const andonRef = cleaned.match(/\b(AD-\d{3,})\b/i);
  if (andonRef) {
    linkedAndonId = andonRef[1].toUpperCase();
  }

  let priority = '一般';
  if (/緊急|急|P0/i.test(cleaned)) priority = '緊急';
  else if (/高|重要|P1/i.test(cleaned)) priority = '高';

  return {
    title: cleaned || '新待辦事項',
    assigneeName,
    dueDate,
    expectedReply,
    priority,
    linkedAndonId
  };
}

async function deliverPersonalTodos(actor, { simulated = false, forceGroupReply = false } = {}) {
  const summary = store.getPersonalSummary({
    userId: actor.userId,
    displayName: actor.displayName,
    groupId: actor.groupId
  });
  const card = flex.buildPersonalTodoCard(summary, actor.groupId);

  const shouldTryPrivate =
    !forceGroupReply &&
    actor.sourceType !== 'user' &&
    config.PREFER_PRIVATE_TODO_PUSH;

  const brief = config.ENABLE_ANDON
    ? `剩餘 ${summary.remainingTodos.length} 項待辦、${summary.activeCountermeasures.length} 項改善對策、${summary.activeAndons.length} 項安燈`
    : `尚有 ${summary.remainingTodos.length} 項未完成待辦`;

  if (shouldTryPrivate) {
    if (simulated) {
      store.pushSimulatedPrivate(actor.userId, actor.displayName, card);
      return {
        replies: [
          {
            type: 'text',
            text: `📩 已將 ${actor.displayName} 的個人清單（${brief}）私訊給您！（可切右側「📩 個人私訊箱」檢視，或直接看下方精簡卡片）`
          },
          card
        ],
        privatePush: { userId: actor.userId, displayName: actor.displayName, message: card }
      };
    }

    if (config.isLineConfigured()) {
      const pushRes = await lineClient.pushMessage(actor.userId, [card]);
      if (pushRes.ok) {
        return {
          replies: [
            {
              type: 'text',
              text: `📩 已私訊 ${actor.displayName} 的個人待辦與對策清單（${brief}），避免洗版群組！`
            }
          ],
          privatePush: { userId: actor.userId, displayName: actor.displayName, message: card }
        };
      }
    }
  }

  return { replies: [card], privatePush: null };
}

async function processSingleEvent(event, { simulated = false } = {}) {
  // -1. 成員退出群組事件（memberLeft）：自動回收該成員對此群組的查閱權限！
  if (event.type === 'memberLeft' && event.source?.groupId && Array.isArray(event.left?.members)) {
    const gid = event.source.groupId;
    for (const u of event.left.members) {
      if (u?.userId) {
        store.removeMemberFromGroup(u.userId, gid);
        console.log(`[Auth] 成員退出群組，已自動回收權限: user=${u.userId} group=${gid}`);
      }
    }
    return { actor: { groupId: gid, userId: '', displayName: '' }, replies: [], privatePush: null };
  }

  const actor = await resolveActor(event);

  // 0. 剛加好友事件（follow）：明確說明單純加好友不會開放任何群組資料
  if (event.type === 'follow') {
    return {
      actor,
      replies: [
        {
          type: 'text',
          text:
            `👋 ${actor.displayName} 您好，歡迎加入「${config.ENABLE_ANDON ? '產線安燈小幫手' : '群組待辦小幫手'}」！\n\n` +
            `🔒 為保護各群組資料隱私，單獨加好友無法查看其他群組的待辦與紀錄。\n` +
            `• 請直接回到您所屬的 LINE 群組內點擊看板或發言即可使用\n` +
            `• 只有在您所屬的群組發言/報到過後，系統才會開放該群組給您查閱`
        }
      ],
      privatePush: null
    };
  }

  // 查詢群組 ID（不受白名單限制，方便管理員初次設定白名單 / 晨報群組）
  if (
    event.type === 'message' &&
    event.message?.type === 'text' &&
    /^\/?(?:群組id|groupid|查群組)$/i.test((event.message.text || '').trim())
  ) {
    if (actor.sourceType === 'user') {
      return { actor, replies: [{ type: 'text', text: '請在「LINE 群組內」輸入 /群組ID 才能取得群組代碼喔！' }], privatePush: null };
    }
    return {
      actor,
      replies: [
        {
          type: 'text',
          text: `🆔 目前群組 ID：\n${actor.groupId}\n\n可將此 ID 貼到環境變數：\n• ALLOWED_GROUP_IDS（限制僅在此群回應）\n• REPORT_GROUP_IDS（每日早會晨報推播目標）`
        }
      ],
      privatePush: null
    };
  }

  // 群組白名單檢查（僅在正式 LINE 模式且有設定 ALLOWED_GROUP_IDS 時啟用）
  if (
    !simulated &&
    config.ALLOWED_GROUP_IDS.length > 0 &&
    actor.sourceType !== 'user' &&
    !config.ALLOWED_GROUP_IDS.includes(actor.groupId)
  ) {
    return { actor, replies: [], privatePush: null, blockedByWhitelist: true };
  }

  // 1. 機器人加入群組
  if (event.type === 'join') {
    const stats = store.getStats(actor.groupId);
    return {
      actor,
      replies: [
        {
          type: 'text',
          text: config.ENABLE_ANDON
            ? '👋 大家好！我是「產線安燈・改善對策 & 待辦小幫手」。建議將下方總覽卡片【設為公告（置頂）】，成員點按鈕就能隨時查看個人剩餘待辦、追蹤改善對策與統計！'
            : '👋 大家好！我是「群組待辦小幫手」。建議將下方總覽卡片【設為公告（置頂）】，之後在群組直接 @同仁 交辦事項就會自動建檔，每人點按鈕就能隨時查看自己的剩餘待辦！'
        },
        flex.buildDashboardCard(stats, actor.groupId)
      ],
      privatePush: null
    };
  }

  // 2. Postback 互動按鈕事件
  if (event.type === 'postback') {
    const params = new URLSearchParams(event.postback?.data || '');
    const action = params.get('action') || '';
    const id = params.get('id') || '';
    const requestedGroupId = params.get('groupId') || actor.groupId;
    const isAdmin = actor.isAdmin;
    // 嚴格群組隔離：非跨群組管理員只能操作自己被授權的群組
    let targetGroupId = actor.sourceType !== 'user' ? actor.groupId : requestedGroupId;
    if (!isAdmin && !store.canAccessGroup(actor, targetGroupId)) {
      return {
        actor,
        replies: [{ type: 'text', text: '🔒 您尚未獲得此群組的查閱權限，請在您所屬的 LINE 群組內點擊操作。' }],
        privatePush: null
      };
    }
    actor.groupId = targetGroupId;

    if (action === 'dashboard') {
      return { actor, replies: [flex.buildDashboardCard(store.getStats(targetGroupId), targetGroupId)], privatePush: null };
    }

    if (action === 'my_todos') {
      const result = await deliverPersonalTodos(actor, { simulated });
      return { actor, ...result };
    }

    if (action === 'open_andons' || action === 'list_cms' || action === 'andon_cms' || action === 'cm_status' || action === 'ack_andon' || action === 'resolve_andon' || action === 'dismiss_andon' || action === 'restore_andon' || action === 'andon_to_todo') {
      if (!config.ENABLE_ANDON) {
        return { actor, replies: [{ type: 'text', text: '⏸ 目前系統已暫停安燈功能，僅開放待辦管理。' }], privatePush: null };
      }
    }

    if (action === 'open_andons') {
      const active = store.listAndons({ groupId: targetGroupId, status: 'active' });
      return { actor, replies: [flex.buildOpenAndonsCarousel(active, targetGroupId)], privatePush: null };
    }

    if (action === 'list_cms') {
      const activeCms = store.listCountermeasures({ groupId: targetGroupId, status: 'active' });
      return { actor, replies: [flex.buildCountermeasuresCarousel(activeCms, targetGroupId)], privatePush: null };
    }

    if (action === 'andon_cms' && id) {
      const cms = store.listCountermeasures({ andonId: id });
      return {
        actor,
        replies: [
          flex.buildCountermeasuresCarousel(
            cms,
            targetGroupId,
            `安燈 ${id} 目前尚未建立改善對策，可輸入「/對策 ${id} 永久 改善內容 @負責人」新增！`
          )
        ],
        privatePush: null
      };
    }

    if (action === 'cm_status' && id) {
      const nextStatus = params.get('status') || 'in_progress';
      const existingCm = store.getCountermeasure(id);
      if (!existingCm) {
        return { actor, replies: [{ type: 'text', text: `找不到改善對策 ${id}` }], privatePush: null };
      }
      if (nextStatus === 'verified' && !store.canCloseItem(actor, existingCm)) {
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `🔒 僅限開單人【${store.getOpenerName(existingCm)}】（或管理員）才能將改善對策 ${existingCm.id} 驗證結案！\n負責人請先推進至「🧪 效果確認中」待開單人驗收。`
            }
          ],
          privatePush: null
        };
      }
      const patch = { status: nextStatus };
      if (nextStatus === 'verified') {
        patch.effectivenessNote = `由開單人 ${actor.displayName} 透過 LINE 確認效果並驗證結案`;
      }
      const updated = store.updateCountermeasure(id, patch);
      const labelMap = {
        planned: '📋 已擬定',
        in_progress: '🔧 執行中',
        verifying: '🧪 效果確認中',
        verified: '✅ 已驗證結案'
      };
      return {
        actor,
        replies: [
          { type: 'text', text: `🛠️ ${actor.displayName} 已將改善對策 ${updated.id}（${updated.andonId}）更新為「${labelMap[updated.status]}」` },
          flex.buildCountermeasureCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'stats') {
      return { actor, replies: [flex.buildStatsCard(store.getStats(targetGroupId), targetGroupId)], privatePush: null };
    }

    if (action === 'help') {
      return { actor, replies: [flex.buildHelpCard(targetGroupId)], privatePush: null };
    }

    if (action === 'ack_andon' && id) {
      const updated = store.updateAndon(id, {
        status: 'in_progress',
        assigneeId: actor.userId,
        assigneeName: actor.displayName
      });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${id}` }], privatePush: null };
      return {
        actor,
        replies: [
          { type: 'text', text: `🟡 ${actor.displayName} 已接手處理安燈 ${updated.id}（${updated.station}）` },
          flex.buildAndonCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'resolve_andon' && id) {
      const existing = store.getAndon(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${id}` }], privatePush: null };
      if (!store.canCloseItem(actor, existing)) {
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `🔒 僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能將安燈 ${existing.id} 復歸結案！`
            }
          ],
          privatePush: null
        };
      }
      const updated = store.updateAndon(id, {
        status: 'resolved',
        resolutionNote: `由開單人 ${actor.displayName} 透過 LINE 確認復歸結案`
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `🟢 開單人 ${actor.displayName} 已將安燈 ${updated.id}（${updated.station}）復歸結案！總耗時 ${updated.downtimeMinutes} 分鐘。` },
          flex.buildAndonCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'dismiss_andon' && id) {
      const updated = store.updateAndon(id, {
        status: 'dismissed',
        dismissedBy: actor.displayName
      });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${id}` }], privatePush: null };
      return {
        actor,
        replies: [
          { type: 'text', text: `🚫 ${actor.displayName} 已將 ${updated.id}「${updated.title}」標記為【非安燈（誤判）】，不計入任何安燈統計！` },
          flex.buildAndonCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'restore_andon' && id) {
      const updated = store.updateAndon(id, { status: 'open' });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${id}` }], privatePush: null };
      return {
        actor,
        replies: [
          { type: 'text', text: `↩️ ${actor.displayName} 已將 ${updated.id} 還原為有效安燈並重新納入統計！` },
          flex.buildAndonCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'andon_to_todo' && id) {
      const andon = store.getAndon(id);
      if (!andon) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${id}` }], privatePush: null };
      const todo = store.createTodo({
        groupId: targetGroupId,
        title: `[${andon.station}] 改善 ${andon.title}`,
        assigneeId: actor.userId,
        assigneeName: actor.displayName,
        creatorId: actor.userId,
        creatorName: actor.displayName,
        priority: andon.severity,
        linkedAndonId: andon.id
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `📋 已從安燈 ${andon.id} 建立待辦 ${todo.id} 並指派給 ${actor.displayName}` },
          flex.buildTodoCard(todo, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'start_todo' && id) {
      const existing = store.getTodo(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到待辦 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的待辦事項。' }], privatePush: null };
      }
      const updated = store.updateTodo(id, { status: 'in_progress' });
      return {
        actor,
        replies: [
          { type: 'text', text: `🔄 ${actor.displayName} 已開始處理待辦 ${updated.id}：${updated.title}` },
          flex.buildTodoCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'complete_todo' && id) {
      const existing = store.getTodo(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到待辦 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的待辦事項。' }], privatePush: null };
      }

      // 僅限開單人（或跨群組管理員）才能正式結案；非開單人點擊自動轉為「待開單人驗收」
      if (!store.canCloseItem(actor, existing)) {
        const updated = store.updateTodo(id, { status: 'pending_review' });
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `📤 ${actor.displayName} 已回報完成待辦 ${updated.id}「${updated.title}」！\n🔒 系統已設為【僅限開單人結案】，狀態轉為「👀 待開單人驗收」，請開單人【${store.getOpenerName(updated)}】點擊下方按鈕確認結案。`
            },
            flex.buildTodoCard(updated, targetGroupId)
          ],
          privatePush: null
        };
      }

      const updated = store.updateTodo(id, { status: 'done' });
      const summary = store.getPersonalSummary({
        userId: actor.userId,
        displayName: actor.displayName,
        groupId: targetGroupId
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: config.ENABLE_ANDON
              ? `✅ 開單人 ${actor.displayName} 已確認結案待辦 ${updated.id}「${updated.title}」！目前您還剩 ${summary.remainingTodos.length} 項待辦、${summary.activeCountermeasures.length} 項改善對策。`
              : `✅ 開單人 ${actor.displayName} 已確認結案待辦 ${updated.id}「${updated.title}」！目前您還剩 ${summary.remainingTodos.length} 項待辦。`
          }
        ],
        privatePush: null
      };
    }

    if (action === 'dismiss_todo' && id) {
      const existing = store.getTodo(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到待辦 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的待辦事項。' }], privatePush: null };
      }
      const updated = store.updateTodo(id, { status: 'dismissed' });
      return {
        actor,
        replies: [
          { type: 'text', text: `🚫 ${actor.displayName} 已將 ${updated.id}「${updated.title}」標記為【非待辦（誤判）】，不列入待辦統計！` },
          flex.buildTodoCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'restore_todo' && id) {
      const existing = store.getTodo(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到待辦 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的待辦事項。' }], privatePush: null };
      }
      const updated = store.updateTodo(id, { status: 'pending' });
      return {
        actor,
        replies: [
          { type: 'text', text: `↩️ ${actor.displayName} 已將 ${updated.id} 還原為待辦事項！` },
          flex.buildTodoCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    // ===== 會議邀請 Postback（接受 / 拒絕提議改期 / 列表 / 非會議取消）=====
    if (action === 'meeting_list') {
      const meetings = store.listMeetings({ groupId: targetGroupId, status: 'active' });
      return { actor, replies: [flex.buildMeetingsCarousel(meetings, targetGroupId)], privatePush: null };
    }

    if (action === 'meeting_accept' && id) {
      const existing = store.getMeeting(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到會議邀請 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      const updated = store.respondMeeting(id, {
        userId: actor.userId,
        displayName: actor.displayName,
        status: 'accepted'
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `✅ ${actor.displayName} 已接受會議 ${updated.id}「${updated.title}」（${updated.scheduledTime}）` },
          flex.buildMeetingCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'meeting_decline' && id) {
      const existing = store.getMeeting(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到會議邀請 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      const updated = store.respondMeeting(id, {
        userId: actor.userId,
        displayName: actor.displayName,
        status: 'declined',
        proposedTime: '待提議新時間'
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `🔄 ${actor.displayName} 已回覆無法參加 ${updated.id}「${updated.title}」。\n👉 請直接回覆「改期 ${updated.id} 週五 15:00」提議新時間，或點卡片「🔄 拒絕/改時間」在介面選時間！`
          },
          flex.buildMeetingCard(updated, targetGroupId)
        ],
        privatePush: null
      };
    }

    if (action === 'meeting_dismiss' && id) {
      const existing = store.getMeeting(id);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到會議邀請 ${id}` }], privatePush: null };
      if (!isAdmin && existing.groupId !== targetGroupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      if (!existing.autoDetected && !store.canCloseItem(actor, existing)) {
        return {
          actor,
          replies: [{ type: 'text', text: `🔒 僅限發起人【${existing.organizerName}】（或管理員）才能取消此會議邀請。` }],
          privatePush: null
        };
      }
      const nextStatus = existing.autoDetected ? 'dismissed' : 'cancelled';
      const updated = store.updateMeeting(id, { status: nextStatus });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: nextStatus === 'dismissed'
              ? `🚫 ${actor.displayName} 已將 ${updated.id} 標記為【非會議】並移除。`
              : `❌ ${actor.displayName} 已取消會議邀請 ${updated.id}「${updated.title}」。`
          }
        ],
        privatePush: null
      };
    }
  }

  // 3. 文字訊息事件
  if (event.type === 'message' && event.message?.type === 'text') {
    const text = (event.message.text || '').trim();
    if (!text) return { actor, replies: [], privatePush: null };

    // 在真實群組中被 LINE 原生 @標記 的成員，自動開通「本群組專屬」查閱權限（避免尚未發言前打不開 LIFF）
    if (actor.rawGroupId && Array.isArray(event.message?.mention?.mentionees)) {
      for (const m of event.message.mention.mentionees) {
        if (m?.type === 'user' && m.userId) {
          const taggedName = text.slice(m.index, m.index + m.length).replace(/^@/, '').trim();
          store.upsertMember({
            userId: m.userId,
            displayName: taggedName || undefined,
            groupId: actor.rawGroupId
          });
        }
      }
    }

    // 安全閘門：1 對 1 好友聊天室中，若使用者不是跨群管理員且沒有任何已驗證的所屬群組，全面禁止查詢任何群組資料！
    if (actor.sourceType === 'user' && !actor.isAdmin && !actor.groupId) {
      if (actor.allowedGroupIds.length > 1) {
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: '🔒 您同時屬於多個群組，為避免群組資料混用，請直接回到各自的 LINE 群組內操作，或點開 LIFF 看板選擇您所屬的群組！'
            }
          ],
          privatePush: null
        };
      }
      return {
        actor,
        replies: [
          {
            type: 'text',
            text:
              '🔒 您目前僅為單純加好友狀態，尚未在任何公司 LINE 群組內報到。\n' +
              (config.ENABLE_ANDON
                ? '為保護各群組資料隱私，無法透過私訊查看群組安燈、對策或待辦。\n'
                : '為保護各群組資料隱私，無法透過私訊查看群組待辦事項。\n') +
              '請回到您所屬的 LINE 群組內發言或點擊群組公告看板！'
          }
        ],
        privatePush: null
      };
    }

    if (/^\/?(?:看板|選單|安燈看板|總覽|menu|andon)$/i.test(text)) {
      return { actor, replies: [flex.buildDashboardCard(store.getStats(actor.groupId), actor.groupId)], privatePush: null };
    }

    // 誤判排除：回覆「非安燈」僅在啟用安燈時作用
    const dismissMatch = text.match(/^\/?(?:非安燈|不是安燈|誤判|非異常|取消安燈|不統計)(?:\s+(AD-\d+))?$/i);
    if (dismissMatch && config.ENABLE_ANDON) {
      const targetId = dismissMatch[1];
      const target = targetId
        ? store.getAndon(targetId)
        : store.getLatestDismissableAndon(actor.groupId);
      if (!target) {
        return { actor, replies: [{ type: 'text', text: targetId ? `找不到安燈單號 ${targetId}` : '目前沒有可排除的安燈項目。' }], privatePush: null };
      }
      const updated = store.updateAndon(target.id, {
        status: 'dismissed',
        dismissedBy: actor.displayName
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `🚫 已將 ${updated.id}「${updated.title}」標記為【非安燈（誤判）】，完全不計入統計！` },
          flex.buildAndonCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    // 誤判排除非待辦：回覆「非待辦」「不是待辦」「取消待辦」或「/非待辦 TD-007」
    const dismissTodoMatch = text.match(/^\/?(?:非待辦|非代辦|不是待辦|不是代辦|取消待辦)(?:\s+(TD-\d+))?$/i);
    if (dismissTodoMatch) {
      const targetId = dismissTodoMatch[1];
      const target = targetId ? store.getTodo(targetId) : store.getLatestDismissableTodo(actor.groupId);
      if (!target) {
        return { actor, replies: [{ type: 'text', text: targetId ? `找不到待辦單號 ${targetId}` : '目前沒有可移除的待辦項目。' }], privatePush: null };
      }
      const updated = store.updateTodo(target.id, { status: 'dismissed' });
      return {
        actor,
        replies: [
          { type: 'text', text: `🚫 已將 ${updated.id}「${updated.title}」標記為【非待辦（誤判）】，不列入待辦清單！` },
          flex.buildTodoCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    // 還原誤判安燈：/還原 AD-006 或 TD-007
    const restoreMatch = text.match(/^\/?(?:還原|恢復安燈|restore)\s+(AD-\d+|TD-\d+)$/i);
    if (restoreMatch) {
      const targetId = restoreMatch[1].toUpperCase();
      if (targetId.startsWith('TD-')) {
        const updated = store.updateTodo(targetId, { status: 'pending' });
        if (!updated) return { actor, replies: [{ type: 'text', text: `找不到待辦單號 ${targetId}` }], privatePush: null };
        return { actor, replies: [{ type: 'text', text: `↩️ 已將 ${updated.id} 還原為待辦事項！` }, flex.buildTodoCard(updated, actor.groupId)], privatePush: null };
      }
      const updated = store.updateAndon(targetId, { status: 'open' });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${targetId}` }], privatePush: null };
      return {
        actor,
        replies: [
          { type: 'text', text: `↩️ 已將 ${updated.id} 還原為有效安燈！` },
          flex.buildAndonCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    // 管理自動偵測關鍵字
    const addKwMatch = text.match(/^\/?(?:加關鍵字|新增關鍵字)\s+(.+)$/i);
    if (addKwMatch) {
      const kw = addKwMatch[1].trim();
      store.addDetectionKeyword(kw, 'issueKeywords');
      return { actor, replies: [{ type: 'text', text: `✅ 已新增安燈異常關鍵字「${kw}」，之後群組提到此詞將自動開啟安燈偵測！` }], privatePush: null };
    }

    const addHelpKwMatch = text.match(/^\/?(?:加求助詞|新增求助詞)\s+(.+)$/i);
    if (addHelpKwMatch) {
      const kw = addHelpKwMatch[1].trim();
      store.addDetectionKeyword(kw, 'helpKeywords');
      return { actor, replies: [{ type: 'text', text: `✅ 已新增安燈求助觸發詞「${kw}」！` }], privatePush: null };
    }

    const delKwMatch = text.match(/^\/?(?:刪關鍵字|移除關鍵字)\s+(.+)$/i);
    if (delKwMatch) {
      const kw = delKwMatch[1].trim();
      store.removeDetectionKeyword(kw, 'issueKeywords');
      store.removeDetectionKeyword(kw, 'helpKeywords');
      return { actor, replies: [{ type: 'text', text: `🗑 已移除關鍵字「${kw}」` }], privatePush: null };
    }

    if (/^\/?(?:關鍵字|關鍵字列表|偵測規則)$/i.test(text)) {
      const rules = store.getDetectionRules();
      return {
        actor,
        replies: [
          {
            type: 'text',
            text:
              `🤖 自動安燈偵測：${rules.enabled ? '✅ 開啟中' : '⏸ 已暫停'}\n\n` +
              `📌 異常關鍵字（${rules.issueKeywords.length}）：\n${rules.issueKeywords.slice(0, 25).join('、')}${rules.issueKeywords.length > 25 ? '…' : ''}\n\n` +
              `📣 求助語氣詞（${rules.helpKeywords.length}）：\n${rules.helpKeywords.join('、')}\n\n` +
              `💡 可輸入「/加關鍵字 詞彙」新增，或在 LIFF 看板管理。`
          }
        ],
        privatePush: null
      };
    }

    if (/^\/?(?:我的待辦|我的代辦|查待辦|待辦清單|my)$/i.test(text)) {
      const result = await deliverPersonalTodos(actor, { simulated });
      return { actor, ...result };
    }

    const otherTodoMatch = text.match(/^\/?(?:待辦|代辦|查待辦)\s+@(\S+)$/);
    if (otherTodoMatch) {
      const target = store.findMember(otherTodoMatch[1]);
      const summary = store.getPersonalSummary({
        userId: target?.userId || '',
        displayName: target?.displayName || otherTodoMatch[1],
        groupId: actor.groupId
      });
      return { actor, replies: [flex.buildPersonalTodoCard(summary, actor.groupId)], privatePush: null };
    }

    if (
      !config.ENABLE_ANDON &&
      /^(?:\/(?:安燈|andon)(?:\s|$)|(?:安燈|andon)\s+|\/?(?:安燈列表|未結案安燈|查安燈|異常列表|對策追蹤|改善追蹤|改善對策|對策列表|capa)$)/i.test(text)
    ) {
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: '⏸️ 目前已暫停「安燈 / 改善對策」功能，僅保留待辦事項管理喔！如需查詢或管理待辦，請輸入「看板」或「我的待辦」。'
          }
        ],
        privatePush: null
      };
    }

    if (config.ENABLE_ANDON && /^\/?(?:安燈列表|未結案安燈|查安燈|異常列表)$/i.test(text)) {
      const active = store.listAndons({ groupId: actor.groupId, status: 'active' });
      return { actor, replies: [flex.buildOpenAndonsCarousel(active, actor.groupId)], privatePush: null };
    }

    // 改善對策列表（僅啟用安燈時）
    if (config.ENABLE_ANDON && /^\/?(?:對策追蹤|改善追蹤|改善對策|對策列表|capa)$/i.test(text)) {
      const activeCms = store.listCountermeasures({ groupId: actor.groupId, status: 'active' });
      return { actor, replies: [flex.buildCountermeasuresCarousel(activeCms, actor.groupId)], privatePush: null };
    }

    const andonCmsQuery = text.match(/^\/?(?:對策追蹤|查對策|改善對策)\s+(AD-\d+)$/i);
    if (config.ENABLE_ANDON && andonCmsQuery) {
      const aid = andonCmsQuery[1].toUpperCase();
      const cms = store.listCountermeasures({ andonId: aid });
      return {
        actor,
        replies: [
          flex.buildCountermeasuresCarousel(cms, actor.groupId, `安燈 ${aid} 尚未建立改善對策。`)
        ],
        privatePush: null
      };
    }

    // 記錄真因（僅啟用安燈時）
    const rootCauseMatch = text.match(/^\/?(?:真因|原因|rootcause)\s+(AD-\d+)\s+(.+)$/i);
    if (config.ENABLE_ANDON && rootCauseMatch) {
      const updated = store.updateAndon(rootCauseMatch[1], { rootCause: rootCauseMatch[2].trim() });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${rootCauseMatch[1]}` }], privatePush: null };
      return {
        actor,
        replies: [
          { type: 'text', text: `🔎 已更新安燈 ${updated.id} 真因分析` },
          flex.buildAndonCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    // 新增改善對策（僅啟用安燈時）
    if (config.ENABLE_ANDON && /^\/?(?:對策|改善對策|capa)\s+AD-\d+/i.test(text)) {
      const parsed = parseCountermeasureCommand(text);
      if (parsed) {
        const andon = store.getAndon(parsed.andonId);
        if (!andon) {
          return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${parsed.andonId}` }], privatePush: null };
        }
        const created = store.createCountermeasure({
          groupId: actor.groupId,
          ...parsed,
          creatorId: actor.userId,
          creatorName: actor.displayName
        });
        return {
          actor,
          replies: [
            { type: 'text', text: `🛠️ 已為安燈 ${created.andonId} 建立${created.type} ${created.id}（負責：${created.ownerName}）` },
            flex.buildCountermeasureCard(created, actor.groupId)
          ],
          privatePush: null
        };
      }
    }

    // 驗證結案對策：/驗證 CM-001 驗證結果說明（僅啟用安燈時）
    const verifyMatch = text.match(/^\/?(?:驗證|結案對策|verify)\s+(CM-\d+)(?:\s+(.+))?$/i);
    if (config.ENABLE_ANDON && verifyMatch) {
      const existingCm = store.getCountermeasure(verifyMatch[1]);
      if (!existingCm) return { actor, replies: [{ type: 'text', text: `找不到對策單號 ${verifyMatch[1]}` }], privatePush: null };
      if (!store.canCloseItem(actor, existingCm)) {
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `🔒 僅限開單人【${store.getOpenerName(existingCm)}】（或管理員）才能將對策 ${existingCm.id} 驗證結案！`
            }
          ],
          privatePush: null
        };
      }
      const updated = store.updateCountermeasure(verifyMatch[1], {
        status: 'verified',
        effectivenessNote: verifyMatch[2]?.trim() || `由開單人 ${actor.displayName} 驗證確認有效結案`
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `✅ 開單人 ${actor.displayName} 已將改善對策 ${updated.id}（${updated.andonId}）驗證結案！` },
          flex.buildCountermeasureCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    if (/^\/?(?:統計|安燈統計|報表|stats)$/i.test(text)) {
      return { actor, replies: [flex.buildStatsCard(store.getStats(actor.groupId), actor.groupId)], privatePush: null };
    }

    if (/^\/?(?:晨報|早會晨報|早會報表|日報|digest)$/i.test(text)) {
      return { actor, replies: [buildDailyDigestForGroup(actor.groupId)], privatePush: null };
    }

    // 👑 跨群組管理員專屬指令：/全廠統計、/跨群待辦、/管理員、/綁定群組
    if (/^\/?(?:全廠統計|跨群統計|全部統計)$/i.test(text)) {
      if (!store.isCrossGroupAdmin(actor)) {
        return { actor, replies: [{ type: 'text', text: '🔒 此指令僅限「跨群組管理員」使用，一般成員僅能查看本群組資料。' }], privatePush: null };
      }
      return { actor, replies: [flex.buildStatsCard(store.getStats('ALL'), 'ALL')], privatePush: null };
    }

    if (/^\/?(?:跨群待辦|全部待辦)$/i.test(text)) {
      if (!store.isCrossGroupAdmin(actor)) {
        return { actor, replies: [{ type: 'text', text: '🔒 此指令僅限「跨群組管理員」使用。' }], privatePush: null };
      }
      const summary = store.getPersonalSummary({ userId: actor.userId, displayName: actor.displayName, groupId: 'ALL' });
      return { actor, replies: [flex.buildPersonalTodoCard(summary, 'ALL')], privatePush: null };
    }

    const adminManageMatch = text.match(/^\/?管理員(?:\s+([+-])\s*(\S+))?$/i);
    if (adminManageMatch) {
      if (!store.isCrossGroupAdmin(actor)) {
        return { actor, replies: [{ type: 'text', text: '🔒 僅限跨群組管理員可檢視或調整權限名單。' }], privatePush: null };
      }
      const op = adminManageMatch[1];
      const targetName = adminManageMatch[2];
      if (op === '+' && targetName) {
        const list = store.addCrossGroupAdmin(targetName);
        return { actor, replies: [{ type: 'text', text: `👑 已授予「${targetName}」跨群組查看權限！\n目前跨群組管理員：${list.join('、')}` }], privatePush: null };
      }
      if (op === '-' && targetName) {
        const list = store.removeCrossGroupAdmin(targetName);
        return { actor, replies: [{ type: 'text', text: `🔒 已移除「${targetName}」的跨群組權限。\n目前跨群組管理員：${list.join('、') || '無'}` }], privatePush: null };
      }
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `👑 目前可跨群組查看的管理員：\n${store.getCrossGroupAdmins().join('、')}\n\n• 新增：/管理員 +姓名\n• 移除：/管理員 -姓名\n• 綁定舊群組資料：/綁定群組 群組名稱`
          }
        ],
        privatePush: null
      };
    }

    const bindGroupMatch = text.match(/^\/?綁定群組\s+(.+)$/i);
    if (bindGroupMatch) {
      if (!store.isCrossGroupAdmin(actor)) {
        return { actor, replies: [{ type: 'text', text: '🔒 僅限跨群組管理員可執行群組資料綁定。' }], privatePush: null };
      }
      const res = store.bindGroupData(bindGroupMatch[1].trim(), actor.groupId);
      if (!res) {
        const available = store.db.groups.map((g) => `• ${g.name}`).join('\n');
        return { actor, replies: [{ type: 'text', text: `找不到名為「${bindGroupMatch[1].trim()}」的舊群組資料。\n目前可綁定群組：\n${available}` }], privatePush: null };
      }
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `✅ 已將「${res.groupName}」的資料精準綁定至本群組（共移入 ${res.movedTodos} 筆待辦、${res.movedAndons} 筆安燈、${res.movedCms} 筆對策）！\n現在本群組與其他群組資料完全隔離。`
          },
          flex.buildDashboardCard(store.getStats(actor.groupId), actor.groupId)
        ],
        privatePush: null
      };
    }

    if (/^\/?(?:說明|指令|幫助|help)$/i.test(text)) {
      return { actor, replies: [flex.buildHelpCard(actor.groupId)], privatePush: null };
    }

    if (config.ENABLE_ANDON && /^\/?(?:安燈|andon)\s+/i.test(text)) {
      const parsed = parseAndonCommand(text);
      if (parsed) {
        const created = store.createAndon({
          groupId: actor.groupId,
          ...parsed,
          reporterId: actor.userId,
          reporterName: actor.displayName
        });
        return { actor, replies: [flex.buildAndonCard(created, actor.groupId)], privatePush: null };
      }
    }

    if (/^\/?(?:待辦|代辦|todo)\s+/i.test(text)) {
      const parsed = parseTodoCommand(text);
      if (parsed) {
        const created = store.createTodo({
          groupId: actor.groupId,
          ...parsed,
          creatorId: actor.userId,
          creatorName: actor.displayName
        });
        return { actor, replies: [flex.buildTodoCard(created, actor.groupId)], privatePush: null };
      }
    }

    const ackMatch = text.match(/^\/?(?:接手|認領|處理)\s+(AD-\d+)/i);
    if (config.ENABLE_ANDON && ackMatch) {
      const updated = store.updateAndon(ackMatch[1], {
        status: 'in_progress',
        assigneeId: actor.userId,
        assigneeName: actor.displayName
      });
      if (!updated) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${ackMatch[1]}` }], privatePush: null };
      return { actor, replies: [flex.buildAndonCard(updated, actor.groupId)], privatePush: null };
    }

    const resolveMatch = text.match(/^\/?(?:復歸|結案|解除)\s+(AD-\d+)(?:\s+(.+))?$/i);
    if (config.ENABLE_ANDON && resolveMatch) {
      const existing = store.getAndon(resolveMatch[1]);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到安燈單號 ${resolveMatch[1]}` }], privatePush: null };
      if (!store.canCloseItem(actor, existing)) {
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `🔒 僅限開單人【${store.getOpenerName(existing)}】（或管理員）才能將安燈 ${existing.id} 復歸結案！`
            }
          ],
          privatePush: null
        };
      }
      const updated = store.updateAndon(resolveMatch[1], {
        status: 'resolved',
        resolutionNote: resolveMatch[2] || `由開單人 ${actor.displayName} 復歸結案`
      });
      return { actor, replies: [flex.buildAndonCard(updated, actor.groupId)], privatePush: null };
    }

    const doneMatch = text.match(/^\/?(?:完成|已回覆|結案|done)\s+(TD-\d+)(?:\s+(.+))?$/i);
    if (doneMatch) {
      const existing = store.getTodo(doneMatch[1]);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到待辦單號 ${doneMatch[1]}` }], privatePush: null };
      if (!actor.isAdmin && existing.groupId !== actor.groupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的待辦事項。' }], privatePush: null };
      }
      if (!store.canCloseItem(actor, existing)) {
        const updated = store.updateTodo(doneMatch[1], {
          status: 'pending_review',
          ...(doneMatch[2] ? { replyNote: doneMatch[2].trim() } : {})
        });
        return {
          actor,
          replies: [
            {
              type: 'text',
              text: `📤 ${actor.displayName} 已回報待辦 ${updated.id} 完成${updated.replyNote ? `（${updated.replyNote}）` : ''}！\n🔒 僅限開單人【${store.getOpenerName(updated)}】能結案，已轉為「👀 待開單人驗收」。`
            },
            flex.buildTodoCard(updated, actor.groupId)
          ],
          privatePush: null
        };
      }
      const updated = store.updateTodo(doneMatch[1], {
        status: 'done',
        ...(doneMatch[2] ? { replyNote: doneMatch[2].trim() } : {})
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `✅ 開單人 ${actor.displayName} 已確認結案待辦 ${updated.id}「${updated.title}」${updated.replyNote ? `\n💬 回覆紀錄：${updated.replyNote}` : ''}`
          }
        ],
        privatePush: null
      };
    }

    // ===== 會議邀請文字指令（/會議、會議列表、接受 MT-xxx、拒絕/改期 MT-xxx 時間、非會議）=====
    if (/^\/?(?:會議列表|會議邀請|查會議|我的會議|meetings?)$/i.test(text)) {
      const meetings = store.listMeetings({ groupId: actor.groupId, status: 'active' });
      return { actor, replies: [flex.buildMeetingsCarousel(meetings, actor.groupId)], privatePush: null };
    }

    const acceptMeetingMatch = text.match(/^\/?(?:接受|參加|同意)(?:會議)?\s+(MT-\d+)$/i);
    if (acceptMeetingMatch) {
      const existing = store.getMeeting(acceptMeetingMatch[1]);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到會議邀請 ${acceptMeetingMatch[1]}` }], privatePush: null };
      if (!actor.isAdmin && existing.groupId !== actor.groupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      const updated = store.respondMeeting(existing.id, {
        userId: actor.userId,
        displayName: actor.displayName,
        status: 'accepted'
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `✅ ${actor.displayName} 已接受會議 ${updated.id}「${updated.title}」` },
          flex.buildMeetingCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    const declineMeetingMatch = text.match(/^\/?(?:拒絕|改期|提議改期|修改時間|改時間)(?:會議)?\s+(MT-\d+)(?:\s+(.+))?$/i);
    if (declineMeetingMatch) {
      const existing = store.getMeeting(declineMeetingMatch[1]);
      if (!existing) return { actor, replies: [{ type: 'text', text: `找不到會議邀請 ${declineMeetingMatch[1]}` }], privatePush: null };
      if (!actor.isAdmin && existing.groupId !== actor.groupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      const proposedRaw = (declineMeetingMatch[2] || '').trim();
      const parsedNewTime = proposedRaw ? parseExpectedReply(proposedRaw) : null;
      const proposedTime = parsedNewTime?.expectedReply
        ? (proposedRaw.includes(parsedNewTime.expectedReply) ? proposedRaw : `${parsedNewTime.expectedReply}（${proposedRaw}）`)
        : (proposedRaw || '提議另約時間');
      const updated = store.respondMeeting(existing.id, {
        userId: actor.userId,
        displayName: actor.displayName,
        status: 'declined',
        proposedTime
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `🔄 ${actor.displayName} 已婉拒 ${updated.id} 並提議修改時間：【${proposedTime}】！\n發起人 ${updated.organizerName} 可在 LIFF 會議邀請頁一鍵採用新時間。`
          },
          flex.buildMeetingCard(updated, actor.groupId)
        ],
        privatePush: null
      };
    }

    const dismissMeetingMatch = text.match(/^\/?(?:非會議|不是會議|取消會議)(?:\s+(MT-\d+))?$/i);
    if (dismissMeetingMatch) {
      let target = dismissMeetingMatch[1] ? store.getMeeting(dismissMeetingMatch[1]) : null;
      if (!target) {
        target = store.listMeetings({ groupId: actor.groupId, status: 'active' })[0] || null;
      }
      if (!target) {
        return { actor, replies: [{ type: 'text', text: '目前沒有可移除的會議邀請。' }], privatePush: null };
      }
      if (!actor.isAdmin && target.groupId !== actor.groupId) {
        return { actor, replies: [{ type: 'text', text: '🔒 無法操作其他群組的會議邀請。' }], privatePush: null };
      }
      const updated = store.updateMeeting(target.id, { status: target.autoDetected ? 'dismissed' : 'cancelled' });
      return {
        actor,
        replies: [{ type: 'text', text: `🚫 ${actor.displayName} 已移除會議邀請 ${updated.id}「${updated.title}」。` }],
        privatePush: null
      };
    }

    if (/^\/(?:會議|開會|meeting)\s+/i.test(text)) {
      const body = text.replace(/^\/(?:會議|開會|meeting)\s+/i, '').trim();
      const { mentions, stripped, mentionAll } = extractMentions(body, {
        knownMembers: store.listMembers(actor.groupId),
        lineMentionees: event.message?.mention?.mentionees || []
      });
      const parsedTime = parseExpectedReply(stripped);
      const created = store.createMeeting({
        groupId: actor.groupId,
        title: stripped.trim() || '群組會議邀請',
        scheduledTime: parsedTime.expectedReply || parsedTime.dueDate,
        dueDate: parsedTime.dueDate,
        invitees: mentions.map((m) => ({ userId: m.userId, displayName: m.rawName })),
        allMembers: mentionAll || mentions.length === 0,
        organizerId: actor.userId,
        organizerName: actor.displayName,
        autoDetected: false
      });
      return {
        actor,
        replies: [
          { type: 'text', text: `📅 已發起會議邀請 ${created.id}（不列為待辦事項），請受邀同仁點選「✅ 接受」或「🔄 拒絕/改時間」！` },
          flex.buildMeetingCard(created, actor.groupId)
        ],
        privatePush: null
      };
    }

    // ===== 智慧分流：1. 先判斷是否為「會議邀請」（絕不列為待辦事項！） 2. 再判斷安燈/待辦 =====
    const meetingDetected = detectMeetingFromText(text, {
      knownMembers: store.listMembers(actor.groupId),
      lineMentionees: event.message?.mention?.mentionees || []
    });
    if (meetingDetected) {
      const created = store.createMeeting({
        groupId: actor.groupId,
        ...meetingDetected,
        organizerId: actor.userId,
        organizerName: actor.displayName
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `📅 已開啟會議邀請 ${created.id}（${created.scheduledTime}），不會列為待辦事項！\n請受邀同仁點「✅ 接受」或「🔄 拒絕/改時間」（也可直接回「改期 ${created.id} 建議時間」）；若非會議請回「非會議」。`
          },
          flex.buildMeetingCard(created, actor.groupId)
        ],
        privatePush: null
      };
    }

    const andonDetected = config.ENABLE_ANDON ? detectAndonFromText(text, store.getDetectionRules()) : null;
    const todoDetectedList = detectNonAndonTodosFromText(text, {
      knownMembers: store.listMembers(actor.groupId),
      lineMentionees: event.message?.mention?.mentionees || []
    });

    if (andonDetected && andonDetected.issueHits.length > 0) {
      const created = store.createAndon({
        groupId: actor.groupId,
        ...andonDetected,
        autoDetected: true,
        reporterId: actor.userId,
        reporterName: actor.displayName
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `🤖 自動偵測到【${andonDetected.matchedKeywords.join('、')}】，已開啟安燈 ${created.id}（${created.station}・${created.category}）！若為誤判，請點卡片「🚫 非安燈」或直接回覆「非安燈」即不統計。`
          },
          flex.buildAndonCard(created, actor.groupId)
        ],
        privatePush: null
      };
    }

    if (todoDetectedList && todoDetectedList.length > 0) {
      const createdList = todoDetectedList.map((item) =>
        store.createTodo({
          groupId: actor.groupId,
          ...item,
          creatorId: actor.userId,
          creatorName: actor.displayName
        })
      );
      const summaryLine = createdList.map((c) => `${c.id}（${c.assigneeName}）`).join('、');
      const first = createdList[0];
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `📋 已自動建立 ${createdList.length} 筆待辦事項：${summaryLine}${first.expectedReply ? `｜預計回覆：${first.expectedReply}` : ''}！若非待辦請點「🚫 非待辦」或回覆「非待辦」。`
          },
          ...createdList.slice(0, 4).map((c) => flex.buildTodoCard(c, actor.groupId))
        ],
        privatePush: null
      };
    }

    if (andonDetected) {
      const created = store.createAndon({
        groupId: actor.groupId,
        ...andonDetected,
        autoDetected: true,
        reporterId: actor.userId,
        reporterName: actor.displayName
      });
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: `🤖 自動偵測到【${andonDetected.matchedKeywords.join('、')}】，已開啟安燈 ${created.id}（${created.station}・${created.category}）！若為誤判，請點卡片「🚫 非安燈」或直接回覆「非安燈」即不統計。`
          },
          flex.buildAndonCard(created, actor.groupId)
        ],
        privatePush: null
      };
    }

    if (actor.sourceType === 'user') {
      return {
        actor,
        replies: [
          {
            type: 'text',
            text: config.ENABLE_ANDON
              ? '輸入「看板」、「我的待辦」、「對策追蹤」、「統計」或「說明」即可快速操作喔！'
              : '輸入「看板」、「我的待辦」、「統計」或「說明」即可快速操作喔！'
          },
          flex.buildDashboardCard(store.getStats(actor.groupId), actor.groupId)
        ],
        privatePush: null
      };
    }
  }

  return { actor, replies: [], privatePush: null };
}

async function handleWebhookEvents(events, { simulated = false } = {}) {
  const results = [];
  for (const event of events || []) {
    const out = await processSingleEvent(event, { simulated });
    if (!simulated && event.replyToken && out.replies.length > 0 && config.isLineConfigured()) {
      const res = await lineClient.replyMessage(event.replyToken, out.replies);
      if (!res.ok) {
        console.error('[LINE] replyMessage 失敗:', res.error);
      }
    }
    results.push(out);
  }
  return results;
}

module.exports = {
  handleWebhookEvents,
  processSingleEvent
};
