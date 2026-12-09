const config = require('./config');

const STATUS_META = {
  open: { label: '🔴 亮燈中', color: '#DC2626', bg: '#FEF2F2' },
  in_progress: { label: '🟡 處理中', color: '#D97706', bg: '#FFFBEB' },
  resolved: { label: '🟢 已復歸', color: '#059669', bg: '#ECFDF5' },
  dismissed: { label: '🚫 非安燈（不統計）', color: '#64748B', bg: '#F1F5F9' }
};

const TODO_STATUS_META = {
  pending: { label: '⏳ 待辦', color: '#D97706' },
  in_progress: { label: '🔄 進行中', color: '#2563EB' },
  pending_review: { label: '👀 待開單人驗收', color: '#7C3AED' },
  done: { label: '✅ 已結案', color: '#059669' },
  dismissed: { label: '🚫 非待辦（已排除）', color: '#64748B' }
};

const CM_STATUS_META = {
  planned: { label: '📋 已擬定', color: '#475569', bg: '#F1F5F9' },
  in_progress: { label: '🔧 執行中', color: '#2563EB', bg: '#EFF6FF' },
  verifying: { label: '🧪 效果確認中', color: '#7C3AED', bg: '#F5F3FF' },
  verified: { label: '✅ 已驗證結案', color: '#059669', bg: '#ECFDF5' }
};

function priorityColor(p) {
  if (p === '緊急') return '#DC2626';
  if (p === '高') return '#EA580C';
  return '#475569';
}

function makeFlex(altText, contents) {
  return {
    type: 'flex',
    altText: altText.slice(0, 390),
    contents
  };
}

function metricBox(label, value, color, bg) {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: bg,
    cornerRadius: '10px',
    paddingAll: '9px',
    alignItems: 'center',
    flex: 1,
    contents: [
      { type: 'text', text: value, size: 'lg', weight: 'bold', color },
      { type: 'text', text: label, size: 'xxs', color: '#334155', margin: 'xs' }
    ]
  };
}

function kvRow(k, v) {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    contents: [
      { type: 'text', text: k, size: 'xs', color: '#64748B', flex: 2 },
      { type: 'text', text: String(v || '-'), size: 'xs', color: '#0F172A', flex: 4, wrap: true }
    ]
  };
}

/**
 * 1. 群組置頂指揮中心卡片（建議設為群組公告）
 */
function buildDashboardCard(stats, groupId) {
  const liffMyUrl = config.getLiffUrl({ tab: 'my', groupId });
  const liffStatsUrl = config.getLiffUrl({ tab: 'stats', groupId });

  // 純待辦模式（ENABLE_ANDON = false）
  if (!config.ENABLE_ANDON) {
    const reviewCnt = stats.todo.pendingReview || 0;
    return makeFlex(
      `📋 群組待辦看板｜未完成 ${stats.todo.remaining}・待驗收 ${reviewCnt}・完成率 ${stats.todo.completionRate}%`,
      {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            { type: 'text', text: '📋 群組待辦 & 交辦管理中心', color: '#FFFFFF', weight: 'bold', size: 'md' },
            {
              type: 'text',
              text: '點下方按鈕查看個人剩餘待辦（僅開單人可確認結案），建議設為群組公告',
              color: '#94A3B8',
              size: 'xs',
              wrap: true,
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '16px',
          contents: [
            {
              type: 'box',
              layout: 'horizontal',
              spacing: 'sm',
              contents: [
                metricBox('📋 剩餘待辦', String(stats.todo.remaining), '#2563EB', '#EFF6FF'),
                metricBox('👀 待開單驗收', String(reviewCnt), '#7C3AED', '#F5F3FF'),
                metricBox('✅ 已結案', String(stats.todo.done), '#059669', '#ECFDF5')
              ]
            },
            {
              type: 'text',
              text: `全組待辦完成率：${stats.todo.completionRate}%（共 ${stats.todo.total} 件）`,
              size: 'xs',
              color: '#059669',
              weight: 'bold',
              align: 'end'
            },
            { type: 'separator' },
            {
              type: 'text',
              text: '💡 打「@姓名 事項」自動建待辦；打「@姓名 明天14:00開會…」會開會議邀請（不列為待辦）',
              size: 'xxs',
              color: '#64748B',
              wrap: true
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '14px',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#2563EB',
              height: 'sm',
              action: {
                type: 'postback',
                label: '👤 查看我的剩餘待辦',
                data: `action=my_todos&groupId=${encodeURIComponent(groupId)}`,
                displayText: '👤 查看我的待辦'
              }
            },
            {
              type: 'button',
              style: 'primary',
              color: '#0F766E',
              height: 'sm',
              action: {
                type: 'uri',
                label: '📱 開啟 LIFF 待辦與會議看板',
                uri: liffMyUrl
              }
            },
            {
              type: 'box',
              layout: 'horizontal',
              spacing: 'sm',
              contents: [
                {
                  type: 'button',
                  style: 'secondary',
                  height: 'sm',
                  action: {
                    type: 'postback',
                    label: `📅 會議邀請 (${stats.meeting?.open || 0})`,
                    data: `action=meeting_list&groupId=${encodeURIComponent(groupId)}`
                  }
                },
                {
                  type: 'button',
                  style: 'secondary',
                  height: 'sm',
                  action: {
                    type: 'postback',
                    label: '📊 待辦統計',
                    data: `action=stats&groupId=${encodeURIComponent(groupId)}`
                  }
                }
              ]
            },
            {
              type: 'button',
              style: 'link',
              height: 'sm',
              action: {
                type: 'postback',
                label: '📖 查看操作指令教學',
                data: `action=help&groupId=${encodeURIComponent(groupId)}`
              }
            }
          ]
        }
      }
    );
  }

  const liffCapaUrl = config.getLiffUrl({ tab: 'capa', groupId });
  const cm = stats.countermeasure || { active: 0, overdue: 0, closureRate: 100 };

  return makeFlex(
    `🏭 產線安燈看板｜亮燈 ${stats.andon.open}・對策追蹤 ${cm.active}・未完成待辦 ${stats.todo.remaining}`,
    {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0F172A',
        paddingAll: '16px',
        contents: [
          {
            type: 'text',
            text: '🏭 產線安燈・改善對策 & 待辦指揮中心',
            color: '#FFFFFF',
            weight: 'bold',
            size: 'md',
            wrap: true
          },
          {
            type: 'text',
            text: '點下方按鈕查看個人剩餘待辦與改善對策，建議將此卡設為群組公告',
            color: '#94A3B8',
            size: 'xs',
            wrap: true,
            margin: 'xs'
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '16px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            spacing: 'sm',
            contents: [
              metricBox('🔴 亮燈中', String(stats.andon.open), '#DC2626', '#FEF2F2'),
              metricBox('🟡 處理中', String(stats.andon.inProgress), '#D97706', '#FFFBEB'),
              metricBox('🛠️ 對策追蹤', String(cm.active), '#7C3AED', '#F5F3FF'),
              metricBox('📋 剩餘待辦', String(stats.todo.remaining), '#2563EB', '#EFF6FF')
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            justifyContent: 'space-between',
            margin: 'sm',
            contents: [
              {
                type: 'text',
                text: cm.overdue > 0 ? `⚠️ 逾期對策：${cm.overdue} 件` : `✅ 對策結案率：${cm.closureRate}%`,
                size: 'xs',
                color: cm.overdue > 0 ? '#DC2626' : '#059669',
                weight: 'bold'
              },
              {
                type: 'text',
                text: `MTTR：${stats.andon.avgResolutionMinutes} 分｜待辦完成率 ${stats.todo.completionRate}%`,
                size: 'xxs',
                color: '#64748B',
                align: 'end'
              }
            ]
          },
          { type: 'separator' },
          {
            type: 'text',
            text: '💡 快速指令：/安燈 站別 類別 說明 ｜ /對策 AD-001 永久 內容 @人 ｜ /待辦 @人 內容',
            size: 'xxs',
            color: '#64748B',
            wrap: true
          }
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#2563EB',
            height: 'sm',
            action: {
              type: 'postback',
              label: '👤 查看我的待辦與改善對策',
              data: `action=my_todos&groupId=${encodeURIComponent(groupId)}`,
              displayText: '👤 查看我的待辦與對策'
            }
          },
          {
            type: 'button',
            style: 'primary',
            color: '#0F766E',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📱 開啟 LIFF 個人互動看板（不洗版）',
              uri: liffMyUrl
            }
          },
          {
            type: 'box',
            layout: 'horizontal',
            spacing: 'sm',
            contents: [
              {
                type: 'button',
                style: 'secondary',
                height: 'sm',
                action: {
                  type: 'postback',
                  label: '🚨 未結案安燈',
                  data: `action=open_andons&groupId=${encodeURIComponent(groupId)}`
                }
              },
              {
                type: 'button',
                style: 'secondary',
                height: 'sm',
                action: {
                  type: 'postback',
                  label: '🛠️ 改善對策追蹤',
                  data: `action=list_cms&groupId=${encodeURIComponent(groupId)}`
                }
              }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            spacing: 'sm',
            contents: [
              {
                type: 'button',
                style: 'link',
                height: 'sm',
                action: {
                  type: 'postback',
                  label: '📊 統計報表',
                  data: `action=stats&groupId=${encodeURIComponent(groupId)}`
                }
              },
              {
                type: 'button',
                style: 'link',
                height: 'sm',
                action: {
                  type: 'uri',
                  label: '🛠️ LIFF 對策追蹤表',
                  uri: liffCapaUrl
                }
              },
              {
                type: 'button',
                style: 'link',
                height: 'sm',
                action: {
                  type: 'postback',
                  label: '📖 指令教學',
                  data: `action=help&groupId=${encodeURIComponent(groupId)}`
                }
              }
            ]
          }
        ]
      }
    }
  );
}

/**
 * 2. 個人剩餘待辦 + 負責安燈 + 改善對策卡
 */
function buildPersonalTodoCard(summary, groupId) {
  const { member, remainingTodos, doneCount, activeAndons, activeCountermeasures = [] } = summary;
  const liffUrl = config.getLiffUrl({ tab: 'my', groupId, userId: member.userId || '' });
  const showAndon = config.ENABLE_ANDON;
  const reviewCnt = remainingTodos.filter((t) => t.status === 'pending_review').length;

  const bodyItems = [
    {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: showAndon
        ? [
            metricBox('剩餘待辦', String(remainingTodos.length), '#2563EB', '#EFF6FF'),
            metricBox('負責安燈', String(activeAndons.length), '#DC2626', '#FEF2F2'),
            metricBox('待追蹤對策', String(activeCountermeasures.length), '#7C3AED', '#F5F3FF'),
            metricBox('已完成', String(doneCount), '#059669', '#ECFDF5')
          ]
        : [
            metricBox('剩餘待辦', String(remainingTodos.length), '#2563EB', '#EFF6FF'),
            metricBox('待開單驗收', String(reviewCnt), '#7C3AED', '#F5F3FF'),
            metricBox('已結案', String(doneCount), '#059669', '#ECFDF5')
          ]
    }
  ];

  if (showAndon && activeAndons.length > 0) {
    bodyItems.push({ type: 'separator', margin: 'md' });
    bodyItems.push({
      type: 'text',
      text: `🚨 您負責中的安燈（${activeAndons.length}）`,
      size: 'xs',
      weight: 'bold',
      color: '#DC2626',
      margin: 'md'
    });
    for (const a of activeAndons.slice(0, 3)) {
      const st = STATUS_META[a.status] || STATUS_META.open;
      bodyItems.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'sm',
        alignItems: 'center',
        backgroundColor: '#FEF2F2',
        cornerRadius: '8px',
        paddingAll: '8px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 4,
            contents: [
              {
                type: 'text',
                text: `${a.id}｜${a.station}・對策 ${a.countermeasureVerifiedCount}/${a.countermeasureCount}`,
                size: 'xxs',
                color: st.color,
                weight: 'bold'
              },
              { type: 'text', text: a.title, size: 'xs', color: '#0F172A', wrap: true }
            ]
          },
          {
            type: 'button',
            flex: 2,
            height: 'sm',
            style: 'primary',
            color: '#059669',
            action: {
              type: 'postback',
              label: '復歸',
              data: `action=resolve_andon&id=${a.id}&groupId=${encodeURIComponent(groupId)}`
            }
          }
        ]
      });
    }
  }

  if (showAndon && activeCountermeasures.length > 0) {
    bodyItems.push({ type: 'separator', margin: 'md' });
    bodyItems.push({
      type: 'text',
      text: `🛠️ 您負責的改善對策（${activeCountermeasures.length}）`,
      size: 'xs',
      weight: 'bold',
      color: '#7C3AED',
      margin: 'md'
    });
    for (const c of activeCountermeasures.slice(0, 4)) {
      const meta = CM_STATUS_META[c.status] || CM_STATUS_META.planned;
      const nextStatus = c.status === 'planned' ? 'in_progress' : c.status === 'in_progress' ? 'verifying' : 'verified';
      const nextLabel = c.status === 'planned' ? '執行' : c.status === 'in_progress' ? '確認' : '結案';
      bodyItems.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'sm',
        alignItems: 'center',
        backgroundColor: c.isOverdue ? '#FEF2F2' : '#F5F3FF',
        cornerRadius: '8px',
        paddingAll: '8px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 5,
            contents: [
              {
                type: 'text',
                text: `${c.id}（${c.andonId}）｜${c.type}｜${meta.label}${c.isOverdue ? ' ⚠️逾期' : `｜限 ${c.dueDate}`}`,
                size: 'xxs',
                color: c.isOverdue ? '#DC2626' : meta.color,
                weight: 'bold',
                wrap: true
              },
              { type: 'text', text: c.action, size: 'xs', color: '#0F172A', wrap: true }
            ]
          },
          {
            type: 'button',
            flex: 2,
            height: 'sm',
            style: 'primary',
            color: nextStatus === 'verified' ? '#059669' : '#7C3AED',
            action: {
              type: 'postback',
              label: nextLabel,
              data: `action=cm_status&id=${c.id}&status=${nextStatus}&groupId=${encodeURIComponent(groupId)}`
            }
          }
        ]
      });
    }
  }

  bodyItems.push({ type: 'separator', margin: 'md' });
  bodyItems.push({
    type: 'text',
    text: `📋 尚未完成的待辦（${remainingTodos.length}）`,
    size: 'xs',
    weight: 'bold',
    color: '#1E293B',
    margin: 'md'
  });

  if (remainingTodos.length === 0) {
    bodyItems.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#ECFDF5',
      cornerRadius: '8px',
      paddingAll: '12px',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: '🎉 太棒了！您目前沒有尚未完成的待辦事項。',
          size: 'sm',
          color: '#047857',
          wrap: true,
          align: 'center'
        }
      ]
    });
  } else {
    for (const t of remainingTodos.slice(0, 5)) {
      const meta = TODO_STATUS_META[t.status] || TODO_STATUS_META.pending;
      bodyItems.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        margin: 'sm',
        alignItems: 'center',
        backgroundColor: '#F8FAFC',
        cornerRadius: '8px',
        paddingAll: '8px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            flex: 5,
            contents: [
              {
                type: 'text',
                text: `${t.id}｜${meta.label}｜${t.priority}${t.expectedReply ? `｜預計回覆 ${t.expectedReply}` : t.dueDate ? `｜限 ${t.dueDate}` : ''}`,
                size: 'xxs',
                color: t.isOverdue ? '#DC2626' : priorityColor(t.priority),
                weight: 'bold',
                wrap: true
              },
              { type: 'text', text: t.title, size: 'xs', color: '#0F172A', wrap: true }
            ]
          },
          {
            type: 'button',
            flex: 2,
            height: 'sm',
            style: 'primary',
            color: '#2563EB',
            action: {
              type: 'postback',
              label: '完成',
              data: `action=complete_todo&id=${t.id}&groupId=${encodeURIComponent(groupId)}`
            }
          }
        ]
      });
    }
  }

  return makeFlex(
    showAndon
      ? `👤 ${member.displayName}：尚有 ${remainingTodos.length} 項待辦、${activeCountermeasures.length} 項改善對策、${activeAndons.length} 項安燈`
      : `👤 ${member.displayName} 的待辦清單：尚有 ${remainingTodos.length} 項未完成`,
    {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1E3A8A',
        paddingAll: '14px',
        contents: [
          { type: 'text', text: showAndon ? `👤 ${member.displayName} 的待辦 & 改善對策` : `👤 ${member.displayName} 的待辦清單`, color: '#FFFFFF', weight: 'bold', size: 'md' },
          { type: 'text', text: `${member.role || '群組成員'}｜點按鈕回報完成（由開單人確認結案）`, color: '#BFDBFE', size: 'xs' }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '14px',
        contents: bodyItems
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#0F766E',
            height: 'sm',
            action: {
              type: 'uri',
              label: showAndon ? '📱 開啟 LIFF 完整待辦與對策看板' : '📱 開啟 LIFF 待辦看板',
              uri: liffUrl
            }
          }
        ]
      }
    }
  );
}

/**
 * 3. 單筆安燈互動卡（含真因摘要與改善對策追蹤進度）
 */
function buildAndonBubble(andon, groupId) {
  const st = STATUS_META[andon.status] || STATUS_META.open;
  const liffUrl = config.getLiffUrl({ tab: 'andon', groupId });
  const footerButtons = [];

  if (andon.status === 'open') {
    footerButtons.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#D97706',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🙋 我來處理',
            data: `action=ack_andon&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`
          }
        },
        {
          type: 'button',
          style: 'primary',
          color: '#059669',
          height: 'sm',
          action: {
            type: 'postback',
            label: '✅ 標記復歸',
            data: `action=resolve_andon&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`
          }
        }
      ]
    });
  } else if (andon.status === 'in_progress') {
    footerButtons.push({
      type: 'button',
      style: 'primary',
      color: '#059669',
      height: 'sm',
      action: {
        type: 'postback',
        label: '✅ 標記已復歸結案',
        data: `action=resolve_andon&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`
      }
    });
  }

  if (andon.status === 'dismissed') {
    footerButtons.push({
      type: 'button',
      style: 'secondary',
      height: 'sm',
      action: {
        type: 'postback',
        label: '↩️ 誤按還原為安燈',
        data: `action=restore_andon&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`,
        displayText: `↩️ 還原安燈 ${andon.id}`
      }
    });
  } else {
    footerButtons.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: `🛠️ 對策 (${andon.countermeasureVerifiedCount || 0}/${andon.countermeasureCount || 0})`,
            data: `action=andon_cms&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`
          }
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🚫 非安燈(不統計)',
            data: `action=dismiss_andon&id=${andon.id}&groupId=${encodeURIComponent(groupId)}`,
            displayText: `非安燈 ${andon.id}`
          }
        }
      ]
    });
    footerButtons.push({
      type: 'button',
      style: 'link',
      height: 'sm',
      action: {
        type: 'uri',
        label: '📱 在 LIFF 查看 / 編輯安燈',
        uri: liffUrl
      }
    });
  }

  const capaText =
    (andon.countermeasureCount || 0) === 0
      ? '尚未建立（輸入 /對策 建立）'
      : `${andon.countermeasureVerifiedCount}/${andon.countermeasureCount} 已驗證${andon.countermeasureOverdueCount ? `（⚠️逾期 ${andon.countermeasureOverdueCount}）` : ''}`;

  const infoRows = [
    kvRow('產線/站別', andon.station),
    kvRow('異常類別', `${andon.category}（${andon.severity}）`),
    kvRow('處理負責', andon.assigneeName || '待認領'),
    kvRow('累計耗時', andon.status === 'dismissed' ? '已排除（不計入統計）' : `${andon.downtimeMinutes ?? 0} 分鐘`),
    kvRow('改善對策', capaText)
  ];
  if (andon.autoDetected && andon.matchedKeywords?.length) {
    infoRows.unshift(kvRow('觸發偵測', `🤖 命中：${andon.matchedKeywords.join('、')}`));
  }
  if (andon.dismissedBy && andon.status === 'dismissed') {
    infoRows.push(kvRow('排除人員', `${andon.dismissedBy}（標記非安燈）`));
  }
  if (andon.rootCause) {
    infoRows.push(kvRow('真因分析', andon.rootCause));
  }
  if (andon.resolutionNote) {
    infoRows.push(kvRow('復歸說明', andon.resolutionNote));
  }

  return {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: st.color,
      paddingAll: '12px',
      justifyContent: 'space-between',
      contents: [
        { type: 'text', text: `${andon.id} 安燈通報`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
        { type: 'text', text: st.label, color: '#FFFFFF', weight: 'bold', size: 'xs', align: 'end' }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '14px',
      contents: [
        { type: 'text', text: andon.title, weight: 'bold', size: 'md', color: '#0F172A', wrap: true },
        ...(andon.description ? [{ type: 'text', text: andon.description, size: 'xs', color: '#475569', wrap: true }] : []),
        { type: 'separator', margin: 'sm' },
        ...infoRows
      ]
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      paddingAll: '12px',
      contents: footerButtons
    }
  };
}

function buildAndonCard(andon, groupId) {
  return makeFlex(`🚨 安燈 ${andon.id}｜${andon.station} ${andon.title}`, buildAndonBubble(andon, groupId));
}

function buildOpenAndonsCarousel(andons, groupId) {
  if (!andons.length) {
    return makeFlex('🟢 目前所有產線正常運作，無未結案安燈', {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '18px',
        contents: [
          { type: 'text', text: '🟢 產線全線綠燈', weight: 'bold', size: 'lg', color: '#059669' },
          { type: 'text', text: '目前沒有亮燈中或處理中的安燈異常項目！', size: 'sm', color: '#475569', wrap: true }
        ]
      }
    });
  }
  return makeFlex(`🚨 目前有 ${andons.length} 筆未結案安燈`, {
    type: 'carousel',
    contents: andons.slice(0, 10).map((a) => buildAndonBubble(a, groupId))
  });
}

/**
 * 4. 改善對策追蹤互動卡（支援四階段狀態推進）
 */
function buildCountermeasureBubble(cm, groupId) {
  const meta = CM_STATUS_META[cm.status] || CM_STATUS_META.planned;
  const liffUrl = config.getLiffUrl({ tab: 'capa', groupId });
  const headerBg = cm.isOverdue ? '#B91C1C' : cm.status === 'verified' ? '#059669' : '#6D28D9';

  const footerButtons = [];
  if (cm.status === 'planned') {
    footerButtons.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#2563EB',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🔧 開始執行',
            data: `action=cm_status&id=${cm.id}&status=in_progress&groupId=${encodeURIComponent(groupId)}`
          }
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🧪 效果確認',
            data: `action=cm_status&id=${cm.id}&status=verifying&groupId=${encodeURIComponent(groupId)}`
          }
        }
      ]
    });
  } else if (cm.status === 'in_progress') {
    footerButtons.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#7C3AED',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🧪 進效果確認',
            data: `action=cm_status&id=${cm.id}&status=verifying&groupId=${encodeURIComponent(groupId)}`
          }
        },
        {
          type: 'button',
          style: 'primary',
          color: '#059669',
          height: 'sm',
          action: {
            type: 'postback',
            label: '✅ 驗證結案',
            data: `action=cm_status&id=${cm.id}&status=verified&groupId=${encodeURIComponent(groupId)}`
          }
        }
      ]
    });
  } else if (cm.status === 'verifying') {
    footerButtons.push({
      type: 'button',
      style: 'primary',
      color: '#059669',
      height: 'sm',
      action: {
        type: 'postback',
        label: '✅ 確認有效・驗證結案',
        data: `action=cm_status&id=${cm.id}&status=verified&groupId=${encodeURIComponent(groupId)}`
      }
    });
  }

  footerButtons.push({
    type: 'button',
    style: 'link',
    height: 'sm',
    action: {
      type: 'uri',
      label: '📱 在 LIFF 填寫驗證紀錄 / 管理對策',
      uri: liffUrl
    }
  });

  const rows = [
    kvRow('關聯安燈', `${cm.andonId}${cm.station ? `（${cm.station}）` : ''}`),
    kvRow('對策類型', cm.type),
    kvRow('負責人', cm.ownerName || '未指派'),
    kvRow('預計完成', `${cm.dueDate || '-'}${cm.isOverdue ? ' ⚠️ 已逾期' : ''}`)
  ];
  if (cm.rootCause) rows.push(kvRow('真因分析', cm.rootCause));
  if (cm.effectivenessNote) rows.push(kvRow('效果確認', cm.effectivenessNote));

  return {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: headerBg,
      paddingAll: '12px',
      justifyContent: 'space-between',
      contents: [
        { type: 'text', text: `🛠️ ${cm.id} 改善對策`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
        { type: 'text', text: cm.isOverdue ? '⚠️ 逾期追蹤' : meta.label, color: '#FFFFFF', weight: 'bold', size: 'xs', align: 'end' }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '14px',
      contents: [
        { type: 'text', text: cm.action, weight: 'bold', size: 'sm', color: '#0F172A', wrap: true },
        { type: 'separator', margin: 'sm' },
        ...rows
      ]
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      paddingAll: '12px',
      contents: footerButtons
    }
  };
}

function buildCountermeasureCard(cm, groupId) {
  return makeFlex(`🛠️ 改善對策 ${cm.id}（${cm.andonId}）｜${cm.action}`, buildCountermeasureBubble(cm, groupId));
}

function buildCountermeasuresCarousel(cms, groupId, emptyText = '目前所有改善對策皆已驗證結案 ✅') {
  if (!cms.length) {
    return makeFlex(emptyText, {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '18px',
        contents: [
          { type: 'text', text: '🛠️ 改善對策追蹤', weight: 'bold', size: 'md', color: '#6D28D9' },
          { type: 'text', text: emptyText, size: 'sm', color: '#475569', wrap: true }
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#6D28D9',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📱 在 LIFF 新增改善對策',
              uri: config.getLiffUrl({ tab: 'capa', groupId })
            }
          }
        ]
      }
    });
  }
  return makeFlex(`🛠️ 改善對策追蹤清單（共 ${cms.length} 筆）`, {
    type: 'carousel',
    contents: cms.slice(0, 10).map((c) => buildCountermeasureBubble(c, groupId))
  });
}

/**
 * 5. 單筆待辦卡
 */
function buildTodoCard(todo, groupId) {
  const meta = TODO_STATUS_META[todo.status] || TODO_STATUS_META.pending;
  const footerContents = [];
  if (todo.status === 'dismissed') {
    footerContents.push({
      type: 'button',
      style: 'secondary',
      height: 'sm',
      action: {
        type: 'postback',
        label: '↩️ 誤按還原為待辦',
        data: `action=restore_todo&id=${todo.id}&groupId=${encodeURIComponent(groupId)}`
      }
    });
  } else {
    if (todo.status !== 'done') {
      footerContents.push({
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        contents: [
          ...(todo.status === 'pending'
            ? [
                {
                  type: 'button',
                  style: 'secondary',
                  height: 'sm',
                  action: {
                    type: 'postback',
                    label: '🔄 開始處理',
                    data: `action=start_todo&id=${todo.id}&groupId=${encodeURIComponent(groupId)}`
                  }
                }
              ]
            : []),
          {
            type: 'button',
            style: 'primary',
            color: todo.status === 'pending_review' ? '#059669' : '#2563EB',
            height: 'sm',
            action: {
              type: 'postback',
              label: todo.status === 'pending_review' ? '✅ 開單人確認結案' : '📤 回報完成 / 結案',
              data: `action=complete_todo&id=${todo.id}&groupId=${encodeURIComponent(groupId)}`
            }
          }
        ]
      });
    }
    footerContents.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'link',
          height: 'sm',
          action: {
            type: 'postback',
            label: '👤 我的待辦',
            data: `action=my_todos&groupId=${encodeURIComponent(groupId)}`
          }
        },
        ...(todo.status !== 'done'
          ? [
              {
                type: 'button',
                style: 'link',
                height: 'sm',
                action: {
                  type: 'postback',
                  label: '🚫 非待辦(移除)',
                  data: `action=dismiss_todo&id=${todo.id}&groupId=${encodeURIComponent(groupId)}`,
                  displayText: `非待辦 ${todo.id}`
                }
              }
            ]
          : [])
      ]
    });
  }

  const headerBg =
    todo.status === 'done'
      ? '#059669'
      : todo.status === 'pending_review'
        ? '#7C3AED'
        : todo.status === 'dismissed'
          ? '#64748B'
          : '#2563EB';

  const autoLabel = config.ENABLE_ANDON ? '非安燈交辦' : '群組交辦';
  const bodyRows = [
    kvRow('負責人', todo.assigneeName || '未指派'),
    kvRow('交辦來源', todo.autoDetected ? `🤖 ${autoLabel}（${todo.creatorName || '群組'}）` : todo.creatorName || '群組成員'),
    kvRow('預計回覆', todo.expectedReply || todo.dueDate || '-'),
    kvRow('優先級', todo.priority)
  ];
  if (todo.replyNote) bodyRows.push(kvRow('回覆紀錄', todo.replyNote));
  if (config.ENABLE_ANDON && todo.linkedAndonId) bodyRows.push(kvRow('關聯安燈', todo.linkedAndonId));

  return makeFlex(`📋 待辦 ${todo.id}｜${todo.assigneeName}：${todo.title}`, {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: headerBg,
      paddingAll: '12px',
      justifyContent: 'space-between',
      contents: [
        { type: 'text', text: `${todo.id} ${todo.autoDetected ? autoLabel : '待辦事項'}`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
        { type: 'text', text: meta.label, color: '#FFFFFF', weight: 'bold', size: 'xs', align: 'end' }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '14px',
      contents: [
        { type: 'text', text: todo.title, weight: 'bold', size: 'md', color: '#0F172A', wrap: true },
        { type: 'separator', margin: 'sm' },
        ...bodyRows
      ]
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      paddingAll: '12px',
      contents: footerContents
    }
  });
}

/**
 * 6. 安燈、改善對策與待辦統計報表卡
 */
function buildStatsCard(stats, groupId) {
  const liffUrl = config.getLiffUrl({ tab: 'stats', groupId });
  if (!config.ENABLE_ANDON) {
    const memberRows = stats.byMember.slice(0, 8).map((m) => ({
      type: 'box',
      layout: 'horizontal',
      justifyContent: 'space-between',
      contents: [
        { type: 'text', text: m.displayName, size: 'xs', color: '#334155', flex: 4 },
        {
          type: 'text',
          text: `未完成 ${m.remainingTodos}｜已結案 ${m.doneTodos}`,
          size: 'xs',
          color: m.remainingTodos > 0 ? '#1D4ED8' : '#059669',
          weight: 'bold',
          align: 'end',
          flex: 4
        }
      ]
    }));
    return makeFlex(
      `📊 待辦統計：未完成 ${stats.todo.remaining}｜已結案 ${stats.todo.done}（完成率 ${stats.todo.completionRate}%）`,
      {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F766E',
          paddingAll: '14px',
          contents: [
            { type: 'text', text: '📊 群組待辦即時統計', color: '#FFFFFF', weight: 'bold', size: 'md' },
            {
              type: 'text',
              text: `未完成 ${stats.todo.remaining} 件（待驗收 ${stats.todo.pendingReview || 0}）｜完成率 ${stats.todo.completionRate}%`,
              color: '#CCFBF1',
              size: 'xs',
              wrap: true
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '14px',
          contents: [
            { type: 'text', text: '👥 各成員待辦件數統計', size: 'xs', weight: 'bold', color: '#0F172A' },
            ...memberRows
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'xs',
          paddingAll: '12px',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#0F766E',
              height: 'sm',
              action: { type: 'uri', label: '📈 開啟 LIFF 統計 & 匯出 Excel', uri: liffUrl }
            },
            {
              type: 'button',
              style: 'secondary',
              height: 'sm',
              action: {
                type: 'postback',
                label: '👤 查看我的剩餘待辦',
                data: `action=my_todos&groupId=${encodeURIComponent(groupId)}`
              }
            }
          ]
        }
      }
    );
  }
  const cm = stats.countermeasure || { total: 0, planned: 0, inProgress: 0, verifying: 0, verified: 0, overdue: 0, closureRate: 100 };

  const catRows = stats.byCategory.map((c) => ({
    type: 'box',
    layout: 'horizontal',
    justifyContent: 'space-between',
    contents: [
      { type: 'text', text: `${c.icon} ${c.category}`, size: 'xs', color: '#334155', flex: 3 },
      {
        type: 'text',
        text: `總 ${c.total}｜未結 ${c.open + c.inProgress}`,
        size: 'xs',
        color: c.open + c.inProgress > 0 ? '#DC2626' : '#059669',
        weight: 'bold',
        align: 'end',
        flex: 3
      }
    ]
  }));

  const memberRows = stats.byMember.slice(0, 6).map((m) => ({
    type: 'box',
    layout: 'horizontal',
    justifyContent: 'space-between',
    contents: [
      { type: 'text', text: `${m.displayName}（${m.role}）`, size: 'xs', color: '#334155', flex: 4 },
      {
        type: 'text',
        text: `待辦 ${m.remainingTodos}｜對策 ${m.activeCountermeasures || 0}｜安燈 ${m.activeAndons}`,
        size: 'xxs',
        color: m.remainingTodos + m.activeAndons + (m.activeCountermeasures || 0) > 0 ? '#1D4ED8' : '#059669',
        weight: 'bold',
        align: 'end',
        flex: 4
      }
    ]
  }));

  return makeFlex(
    `📊 安燈 ${stats.andon.total}（未結 ${stats.andon.active}）｜對策結案率 ${cm.closureRate}%｜待辦剩餘 ${stats.todo.remaining}`,
    {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0F766E',
        paddingAll: '14px',
        contents: [
          { type: 'text', text: '📊 安燈・改善對策 & 待辦統計', color: '#FFFFFF', weight: 'bold', size: 'md' },
          {
            type: 'text',
            text: `MTTR ${stats.andon.avgResolutionMinutes} 分｜對策結案率 ${cm.closureRate}%｜待辦完成率 ${stats.todo.completionRate}%`,
            color: '#CCFBF1',
            size: 'xs',
            wrap: true
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          { type: 'text', text: '🚨 安燈異常類別統計', size: 'xs', weight: 'bold', color: '#0F172A' },
          ...catRows,
          { type: 'separator', margin: 'md' },
          { type: 'text', text: '🛠️ 改善對策追蹤狀態', size: 'xs', weight: 'bold', color: '#6D28D9', margin: 'sm' },
          {
            type: 'text',
            text: `擬定 ${cm.planned}｜執行中 ${cm.inProgress}｜效果確認 ${cm.verifying}｜已驗證 ${cm.verified}${cm.overdue ? `｜⚠️逾期 ${cm.overdue}` : ''}`,
            size: 'xs',
            color: cm.overdue ? '#DC2626' : '#334155',
            wrap: true
          },
          { type: 'separator', margin: 'md' },
          { type: 'text', text: '👥 各成員任務負荷', size: 'xs', weight: 'bold', color: '#0F172A', margin: 'sm' },
          ...memberRows
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#0F766E',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📈 開啟 LIFF 圖表 & 匯出 Excel',
              uri: liffUrl
            }
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'postback',
              label: '🛠️ 查看未結案改善對策',
              data: `action=list_cms&groupId=${encodeURIComponent(groupId)}`
            }
          }
        ]
      }
    }
  );
}

/**
 * 7. 每日早會晨報 & 逾期催辦卡片（僅耗 1 則 Push 或免費 Reply）
 */
function buildDailyDigestCard(stats, { overdueCms = [], dueTodos = [], openAndons = [] }, groupId) {
  const todayStr = new Date().toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' });
  const liffUrl = config.getLiffUrl({ tab: 'my', groupId });
  const showAndon = config.ENABLE_ANDON;
  const cm = stats.countermeasure || { active: 0, overdue: 0 };

  const bodyContents = [
    {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: showAndon
        ? [
            metricBox('🚨 未結安燈', String(stats.andon.active), '#DC2626', '#FEF2F2'),
            metricBox('⚠️ 逾期對策', String(cm.overdue), cm.overdue ? '#DC2626' : '#059669', cm.overdue ? '#FEF2F2' : '#ECFDF5'),
            metricBox('📋 剩餘待辦', String(stats.todo.remaining), '#2563EB', '#EFF6FF')
          ]
        : [
            metricBox('📋 剩餘待辦', String(stats.todo.remaining), '#2563EB', '#EFF6FF'),
            metricBox('👀 待驗收', String(stats.todo.pendingReview || 0), '#7C3AED', '#F5F3FF'),
            metricBox('⏰ 今日/逾期', String(dueTodos.length), dueTodos.length ? '#DC2626' : '#059669', dueTodos.length ? '#FEF2F2' : '#ECFDF5')
          ]
    }
  ];

  if (showAndon && openAndons.length > 0) {
    bodyContents.push({ type: 'separator', margin: 'md' });
    bodyContents.push({
      type: 'text',
      text: `🚨 目前未復歸安燈（${openAndons.length}）`,
      size: 'xs',
      weight: 'bold',
      color: '#DC2626',
      margin: 'sm'
    });
    for (const a of openAndons.slice(0, 3)) {
      bodyContents.push({
        type: 'text',
        text: `• ${a.id}｜${a.station} ${a.title}（${a.assigneeName}・${a.downtimeMinutes}分）`,
        size: 'xs',
        color: '#334155',
        wrap: true
      });
    }
  }

  if (showAndon && overdueCms.length > 0) {
    bodyContents.push({ type: 'separator', margin: 'md' });
    bodyContents.push({
      type: 'text',
      text: `⚠️ 逾期未結改善對策（${overdueCms.length}）`,
      size: 'xs',
      weight: 'bold',
      color: '#B91C1C',
      margin: 'sm'
    });
    for (const c of overdueCms.slice(0, 4)) {
      bodyContents.push({
        type: 'text',
        text: `• ${c.id}（${c.andonId}）@${c.ownerName}：${c.action}（原訂 ${c.dueDate}）`,
        size: 'xs',
        color: '#991B1B',
        wrap: true
      });
    }
  }

  if (dueTodos.length > 0) {
    bodyContents.push({ type: 'separator', margin: 'md' });
    bodyContents.push({
      type: 'text',
      text: `⏰ 今日到期 / 逾期未回覆待辦（${dueTodos.length}）`,
      size: 'xs',
      weight: 'bold',
      color: '#1D4ED8',
      margin: 'sm'
    });
    for (const t of dueTodos.slice(0, 5)) {
      bodyContents.push({
        type: 'text',
        text: `• ${t.id} @${t.assigneeName}：${t.title}（${t.expectedReply || t.dueDate}）`,
        size: 'xs',
        color: t.isOverdue ? '#DC2626' : '#334155',
        wrap: true
      });
    }
  }

  if ((!showAndon || (!openAndons.length && !overdueCms.length)) && !dueTodos.length) {
    bodyContents.push({
      type: 'text',
      text: showAndon
        ? '🎉 產線全線綠燈，且目前無逾期對策與今日到期未回覆事項！'
        : '🎉 目前沒有逾期或今日到期未回覆的待辦事項！',
      size: 'sm',
      color: '#059669',
      margin: 'md',
      wrap: true
    });
  }

  return makeFlex(
    showAndon
      ? `🌅 ${todayStr} 產線早會晨報｜未結安燈 ${stats.andon.active}・逾期對策 ${cm.overdue}・待辦 ${stats.todo.remaining}`
      : `🌅 ${todayStr} 群組待辦晨報｜未完成 ${stats.todo.remaining}・今日/逾期 ${dueTodos.length}`,
    {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0F172A',
        paddingAll: '14px',
        contents: [
          { type: 'text', text: showAndon ? `🌅 ${todayStr} 產線早會晨報` : `🌅 ${todayStr} 群組待辦晨報`, color: '#FFFFFF', weight: 'bold', size: 'md' },
          { type: 'text', text: showAndon ? '自動彙整未結案安燈、逾期對策與今日應回覆交辦' : '自動彙整今日到期、逾期未回覆與待開單人驗收事項', color: '#94A3B8', size: 'xs' }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        paddingAll: '14px',
        contents: bodyContents
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#2563EB',
            height: 'sm',
            action: {
              type: 'postback',
              label: showAndon ? '👤 查看我的待辦與對策' : '👤 查看我的剩餘待辦',
              data: `action=my_todos&groupId=${encodeURIComponent(groupId)}`
            }
          },
          {
            type: 'button',
            style: 'primary',
            color: '#0F766E',
            height: 'sm',
            action: {
              type: 'uri',
              label: showAndon ? '📱 開啟 LIFF 完整看板' : '📱 開啟 LIFF 待辦看板',
              uri: liffUrl
            }
          }
        ]
      }
    }
  );
}

/**
 * 8. 操作指令說明卡
 */
function buildHelpCard(groupId) {
  const rows = config.ENABLE_ANDON
    ? [
        helpRow('🤖 自然語句自動開安燈', '含「異常 / SOP1 / 無法裝配 / 掉漆 / 請協助處理」即自動建安燈（誤判回「非安燈」）'),
        helpRow('📋 非安燈交辦自動建待辦', '直接打「@王大明 確認報價單，預計明天15:00回覆」即自動指派待辦（誤判回「非待辦」）'),
        helpRow('/加關鍵字 關鍵字 ｜ /關鍵字', '自訂自動偵測安燈的異常關鍵字清單'),
        helpRow('看板 / 我的待辦', '呼叫置頂總覽卡、查看自己剩餘待辦與改善對策'),
        helpRow('/安燈 站別 類別 說明 @人', '手動通報，例：/安燈 SMT-A線 設備 吸嘴卡料 @王大明'),
        helpRow('/真因 AD-001 ｜ /對策 AD-001 永久 內容 @人', '記錄真因並建立改善對策追蹤（/驗證 CM-001 結果結案）'),
        helpRow('對策追蹤 / 統計 / 安燈列表', '檢視未結案改善對策、類別統計與未復歸安燈'),
        helpRow('/待辦 @人 內容 期限 ｜ /完成 TD-001', '指派與結案待辦事項（僅開單人可結案）')
      ]
    : [
        helpRow('📋 自然語句自動建待辦', '直接打「@姓名 事項，預計明天15:00回覆」（支援同時 @多人）'),
        helpRow('📅 會議邀請（不列為待辦）', '打「@姓名 明天14:00開會討論…」或「/會議 主題 時間」，受邀人只需點接受或提議改時間（也可回「改期 MT-001 週五15:00」）'),
        helpRow('🚫 非待辦 / 非會議', '若系統誤判，回覆「非待辦」或「非會議」立即移除不統計'),
        helpRow('👤 我的待辦 / 會議列表 / 看板', '查看自己剩餘待辦、本群會議邀請、呼叫群組置頂總覽卡'),
        helpRow('✅ /完成 TD-001 [回覆說明]', '負責人回報會轉「待開單人驗收」；原開單人點按即正式結案'),
        helpRow('📊 統計 / 晨報', '檢視本群組各成員待辦統計與今日到期/逾期清單'),
        helpRow('👑 /管理員 / /綁定群組（僅管理員）', '設定跨群組管理員名單或綁定舊群組資料')
      ];

  return makeFlex('📖 群組待辦機器人指令說明', {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#334155',
      paddingAll: '14px',
      contents: [
        { type: 'text', text: '📖 群組指令快速上手', color: '#FFFFFF', weight: 'bold', size: 'md' }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '14px',
      contents: rows
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '12px',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#2563EB',
          height: 'sm',
          action: {
            type: 'postback',
            label: '📋 呼叫置頂總覽看板卡',
            data: `action=dashboard&groupId=${encodeURIComponent(groupId)}`
          }
        }
      ]
    }
  });
}

function helpRow(cmd, desc) {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#F8FAFC',
    cornerRadius: '6px',
    paddingAll: '7px',
    contents: [
      { type: 'text', text: cmd, size: 'xs', weight: 'bold', color: '#1D4ED8', wrap: true },
      { type: 'text', text: desc, size: 'xxs', color: '#475569', wrap: true }
    ]
  };
}

/**
 * 9. 會議邀請卡（僅「接受」與「拒絕／提議修改時間」，絕不列為待辦事項）
 */
function buildMeetingBubble(meeting, groupId) {
  const isClosed = meeting.status === 'cancelled' || meeting.status === 'dismissed';
  const headerBg =
    meeting.status === 'cancelled'
      ? '#64748B'
      : meeting.status === 'dismissed'
        ? '#94A3B8'
        : '#4F46E5';
  const statusLabel =
    meeting.status === 'cancelled'
      ? '❌ 已取消'
      : meeting.status === 'dismissed'
        ? '🚫 非會議'
        : '📅 會議邀請';

  const declineUrl = config.getLiffUrl({
    tab: 'meetings',
    groupId,
    meetingId: meeting.id,
    respond: 'decline'
  });

  const infoRows = [
    kvRow('會議時間', meeting.scheduledTime || meeting.dueDate || '待確認'),
    kvRow('發起人', meeting.organizerName || '群組成員')
  ];
  if (meeting.location) infoRows.push(kvRow('地點/方式', meeting.location));

  const responseItems = (meeting.responses || []).slice(0, 8).map((r) => {
    let tag = '⏳ 待回覆';
    let color = '#64748B';
    if (r.status === 'accepted') {
      tag = '✅ 已接受';
      color = '#059669';
    } else if (r.status === 'declined') {
      tag = r.proposedTime ? `🔄 改期：${r.proposedTime}` : '🔄 拒絕/改期';
      color = '#DC2626';
    }
    return {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        { type: 'text', text: r.displayName || '成員', size: 'xs', color: '#0F172A', flex: 3, wrap: true },
        { type: 'text', text: tag, size: 'xs', color, weight: 'bold', align: 'end', flex: 5, wrap: true }
      ]
    };
  });

  if (!responseItems.length) {
    responseItems.push({
      type: 'text',
      text: meeting.allMembers ? '邀請本群組全體成員，請點擊下方按鈕回覆參加意願' : '尚無回覆紀錄，請點擊下方按鈕回覆',
      size: 'xs',
      color: '#64748B',
      wrap: true
    });
  }

  const footerContents = [];
  if (!isClosed) {
    footerContents.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#059669',
          height: 'sm',
          action: {
            type: 'postback',
            label: '✅ 接受',
            data: `action=meeting_accept&id=${meeting.id}&groupId=${encodeURIComponent(groupId)}`,
            displayText: `接受 ${meeting.id}`
          }
        },
        {
          type: 'button',
          style: 'primary',
          color: '#D97706',
          height: 'sm',
          action: {
            type: 'uri',
            label: '🔄 拒絕/改時間',
            uri: declineUrl
          }
        }
      ]
    });
    footerContents.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'link',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🔄 聊天室快速拒絕',
            data: `action=meeting_decline&id=${meeting.id}&groupId=${encodeURIComponent(groupId)}`
          }
        },
        {
          type: 'button',
          style: 'link',
          height: 'sm',
          action: {
            type: 'postback',
            label: meeting.autoDetected ? '🚫 非會議' : '❌ 取消會議',
            data: `action=meeting_dismiss&id=${meeting.id}&groupId=${encodeURIComponent(groupId)}`
          }
        }
      ]
    });
  }

  return {
    type: 'bubble',
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: headerBg,
      paddingAll: '12px',
      justifyContent: 'space-between',
      contents: [
        { type: 'text', text: `${meeting.id} 會議邀請`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
        { type: 'text', text: statusLabel, color: '#E0E7FF', weight: 'bold', size: 'xs', align: 'end' }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '14px',
      contents: [
        { type: 'text', text: meeting.title, weight: 'bold', size: 'md', color: '#0F172A', wrap: true },
        { type: 'text', text: '※ 此為會議邀請，不會計入個人待辦事項', size: 'xxs', color: '#4F46E5' },
        { type: 'separator', margin: 'xs' },
        ...infoRows,
        { type: 'separator', margin: 'xs' },
        {
          type: 'text',
          text: `出席回覆（✅ ${meeting.acceptedCount}｜🔄 ${meeting.declinedCount}｜⏳ ${meeting.pendingCount}）`,
          size: 'xs',
          weight: 'bold',
          color: '#334155'
        },
        ...responseItems,
        {
          type: 'text',
          text: `💬 也可直接回覆：「改期 ${meeting.id} 週五 15:00」`,
          size: 'xxs',
          color: '#64748B',
          wrap: true,
          margin: 'xs'
        }
      ]
    },
    ...(footerContents.length
      ? {
          footer: {
            type: 'box',
            layout: 'vertical',
            spacing: 'xs',
            paddingAll: '12px',
            contents: footerContents
          }
        }
      : {})
  };
}

function buildMeetingCard(meeting, groupId) {
  return makeFlex(`📅 會議邀請 ${meeting.id}｜${meeting.title}（${meeting.scheduledTime}）`, buildMeetingBubble(meeting, groupId));
}

function buildMeetingsCarousel(meetings, groupId) {
  if (!meetings.length) {
    return makeFlex('📅 本群組目前沒有進行中的會議邀請', {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '18px',
        contents: [
          { type: 'text', text: '📅 會議邀請清單', weight: 'bold', size: 'md', color: '#4F46E5' },
          { type: 'text', text: '本群組目前沒有進行中的會議邀請。直接打「@成員 明天14:00開會討論…」就會自動發起！', size: 'xs', color: '#475569', wrap: true }
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '12px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#4F46E5',
            height: 'sm',
            action: {
              type: 'uri',
              label: '📱 在 LIFF 發起會議邀請',
              uri: config.getLiffUrl({ tab: 'meetings', groupId })
            }
          }
        ]
      }
    });
  }
  return makeFlex(`📅 本群會議邀請（共 ${meetings.length} 場）`, {
    type: 'carousel',
    contents: meetings.slice(0, 10).map((m) => buildMeetingBubble(m, groupId))
  });
}

module.exports = {
  buildDashboardCard,
  buildPersonalTodoCard,
  buildAndonCard,
  buildOpenAndonsCarousel,
  buildCountermeasureCard,
  buildCountermeasuresCarousel,
  buildTodoCard,
  buildMeetingCard,
  buildMeetingsCarousel,
  buildStatsCard,
  buildDailyDigestCard,
  buildHelpCard
};
