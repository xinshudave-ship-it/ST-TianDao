// MVU 自动检查与保守自动修复引擎（带事务闸、诚实闸、一键撤销与状态栏刷新）

import { deepClone, genId } from '../../constants.js';
import { callLLM } from '../../api/gateway.js';
import {
  buildRecentChatText,
  getCharacterKey,
  getLatestAiFloor,
  getMvuApi,
  refreshMessageDom,
  showToast,
} from '../../core/host.js';
import { saveChatStore } from '../../core/storage.js';
import {
  collectMvuUpdateRules,
  detectCardHasMvu,
  extractStatDataFromMvu,
  shouldRunMvuForCurrentCard,
} from './detect.js';
import {
  computeDataDiff,
  computeStatFingerprint,
  extractLatestUpdateBlock,
  extractSinglePatchBlock,
  guardPatchAgainstRedacted,
  redactStatForPrompt,
} from './guard.js';

const DIAGNOSE_SYSTEM_PROMPT = `你是用于 SillyTavern 角色扮演的 MVU 变量检查与修复助手。你的职责是核对当前变量状态是否与角色卡规则及剧情一致，并只修正【确凿错误】。

核心原则（极其重要）：
1. 「当前 stat_data」才是唯一事实依据，而不是 <UpdateVariable> 文本本身。如果某项更新的效果已经正确体现在 stat_data 里，就不要判错。
2. 只标记真正的缺陷：
   - 数值/内容与剧情明确矛盾，或违反了规则规定的范围/类型/格式；
   - 字段用错键名或路径导致数据丢失/错位；
   - 应为数字却被写成字符串、或出现规则不允许的 null / 非法操作。
3. 最小且保守：只修确凿错误的字段，绝不改动已经正确的字段，也不要画蛇添足“优化”数值。
4. 如果一切正常、没有任何真正缺陷，请明确回答“无需修复”，不要输出任何补丁块。

若确实需要修复，请先用 1-3 句中文简明说明问题，然后只输出唯一一个补丁块：
<UpdateVariable>
<JSONPatch>
[
  { "op": "replace", "path": "/合法根相对路径", "value": 新值 }
]
</JSONPatch>
</UpdateVariable>
只允许合法 JSONPatch 操作（replace / add / remove），不要使用多个补丁块。`;

async function sleepMs(ms, signal) {
  if (ms <= 0) return;
  await new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

// 供 UI 展示当前角色卡的 MVU 探测状态
export async function inspectCurrentCardMvu(chat) {
  const charKey = getCharacterKey();
  const mvuApi = await getMvuApi(1200);
  const targetFloor = getLatestAiFloor(chat);
  let mvuData = null;
  if (mvuApi && typeof mvuApi.getMvuData === 'function' && targetFloor >= 0) {
    try { mvuData = mvuApi.getMvuData({ type: 'message', message_id: targetFloor }); } catch { /* ignore */ }
  }
  const mvuRules = await collectMvuUpdateRules();
  const detection = detectCardHasMvu({ mvuApi, mvuData, chat, mvuRules });
  return { charKey, targetFloor, detection, mvuRules };
}

export async function runMvuDiagnose({
  chat,
  store,
  settings,
  manual = false,
  targetFloor = -1,
  signal = null,
} = {}) {
  const list = Array.isArray(chat) ? chat : [];
  const floor = targetFloor >= 0 ? targetFloor : getLatestAiFloor(list);
  if (floor < 0) return { status: 'skipped', reason: '暂无 AI 回复楼层' };

  const charKey = getCharacterKey();
  const mvuApi = await getMvuApi(2500);
  const msgOpts = { type: 'message', message_id: floor };

  // 自动模式下先等一小段时间让 MVU 自身先完成本轮变量更新，避免抢写
  if (!manual && mvuApi) {
    const waitMs = Math.max(0, Math.min(8000, Number(settings?.modules?.mvu?.waitIdleMs) ?? 4000));
    await sleepMs(waitMs, signal);
    if (signal?.aborted) return { status: 'cancelled' };
  }

  let oldData = null;
  if (mvuApi && typeof mvuApi.getMvuData === 'function') {
    try { oldData = mvuApi.getMvuData(msgOpts); } catch { oldData = null; }
  }
  const mvuRules = await collectMvuUpdateRules();
  const detection = detectCardHasMvu({ mvuApi, mvuData: oldData, chat: list, mvuRules });

  // 手动诊断允许在“自动检测为无变量”时提示用户；自动模式严格遵守三态闸门，静默跳过 0 API 消耗
  if (!manual) {
    const gate = shouldRunMvuForCurrentCard(settings, charKey, detection);
    if (!gate.run) return { status: 'skipped', reason: gate.reason, detection };
  } else {
    if (!detection.apiAvailable) {
      return { status: 'error', reason: '未检测到 MVU (MagVarUpdate) 插件接口' };
    }
    if (!oldData) {
      return { status: 'skipped', reason: '当前楼层暂无 MVU 变量数据' };
    }
  }

  const stat = extractStatDataFromMvu(oldData);
  if (!stat) return { status: 'skipped', reason: '当前楼层 stat_data 为空' };

  const beforeFingerprint = computeStatFingerprint(stat);
  const beforeSwipe = list[floor]?.swipe_id ?? 0;
  const redacted = redactStatForPrompt(stat);
  const latestUpdate = extractLatestUpdateBlock(list[floor]?.mes || '');
  const recentText = buildRecentChatText(list, 6, { maxPerMsg: 1200 });

  const userPrompt = [
    mvuRules.length ? `【角色卡 MVU 规则 [mvu_update]】\n${mvuRules.join('\n\n').slice(0, 6000)}` : '【角色卡 MVU 规则】未发现独立 [mvu_update] 条目，请结合 stat_data 结构与剧情一致性保守判断。',
    `【当前变量状态 stat_data】\n${JSON.stringify(redacted.stat, null, 2).slice(0, 8000)}`,
    latestUpdate ? `【最新回复的更新指令】\n${latestUpdate.slice(0, 2500)}` : '【最新回复的更新指令】本楼无 <UpdateVariable> 区块',
    `【近期剧情对话】\n${recentText}`,
  ].join('\n\n');

  const rawReply = await callLLM({
    module: 'mvu',
    messages: [
      { role: 'system', content: DIAGNOSE_SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.1,
    maxTokens: 1600,
    signal,
    settingsOverride: settings,
  });

  if (signal?.aborted) return { status: 'cancelled' };

  // 无缺陷判定
  if (/无需修复|一切正常|没有发现.*(?:缺陷|错误)/.test(rawReply) && !/<UpdateVariable>/i.test(rawReply)) {
    const cleanLog = {
      id: genId('mvu'),
      floor,
      summary: '检查通过，变量状态正常',
      diff: [],
      applied: false,
      undone: false,
      snapshot: null,
      createdAt: Date.now(),
    };
    pushLog(store, cleanLog);
    return { status: 'clean', log: cleanLog, rawReply };
  }

  const patchRes = extractSinglePatchBlock(rawReply);
  if (!patchRes.ok) {
    return { status: 'no_patch', reason: patchRes.reason, rawReply };
  }

  const guardRes = guardPatchAgainstRedacted(patchRes.text, redacted.redactedPaths);
  if (!guardRes.ok) {
    return { status: 'refused', reason: guardRes.reason, rawReply };
  }

  // 若用户关闭自动修复且并非手动触发，只记录建议不写入
  const shouldApply = manual || settings?.modules?.mvu?.autoFix !== false;
  const explanation = rawReply.replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '').trim().slice(0, 240);

  if (!shouldApply) {
    const adviseLog = {
      id: genId('mvu'),
      floor,
      summary: explanation || '发现可修复的变量偏差（未自动写入）',
      diff: [],
      applied: false,
      undone: false,
      pendingPatch: guardRes.text,
      snapshot: null,
      createdAt: Date.now(),
    };
    pushLog(store, adviseLog);
    return { status: 'advised', log: adviseLog };
  }

  // 写前事务闸：确认期间未切楼/切 swipe/被其他插件修改状态
  if (typeof mvuApi.parseMessage !== 'function' || typeof mvuApi.replaceMvuData !== 'function') {
    return { status: 'error', reason: 'MVU 接口缺少 parseMessage / replaceMvuData，无法自动修复' };
  }
  const liveData = mvuApi.getMvuData(msgOpts);
  const liveSwipe = list[floor]?.swipe_id ?? 0;
  if (liveSwipe !== beforeSwipe) {
    return { status: 'stale', reason: '检查期间消息 swipe 已切换，已取消写入' };
  }
  const liveFingerprint = computeStatFingerprint(extractStatDataFromMvu(liveData));
  if (liveFingerprint !== beforeFingerprint) {
    return { status: 'stale', reason: '检查期间变量状态已变化，为防覆盖已取消写入' };
  }

  const snapshot = deepClone(liveData);
  const newData = await mvuApi.parseMessage(guardRes.text, deepClone(liveData));
  if (!newData) {
    return { status: 'no_change', reason: '补丁未被 MVU 解析出有效改动' };
  }

  // 诚实闸：实际对比前后 diff，完全无变化则不报成功、不给撤销按钮
  const diffs = computeDataDiff(extractStatDataFromMvu(snapshot), extractStatDataFromMvu(newData));
  if (!diffs.length) {
    return { status: 'no_change', reason: '补丁执行后无实际数值变化（可能已被修正）' };
  }

  await mvuApi.replaceMvuData(newData, msgOpts);
  await refreshMessageDom(floor);

  const logEntry = {
    id: genId('mvu'),
    floor,
    summary: explanation || `已自动修复 ${diffs.length} 处变量偏差`,
    diff: diffs.slice(0, 12),
    applied: true,
    undone: false,
    snapshot,
    createdAt: Date.now(),
  };
  pushLog(store, logEntry);

  showToast(`已修复 #${floor} 楼的 ${diffs.length} 处变量偏差`, 'success', {
    timeoutMs: 8000,
    actionLabel: '撤销',
    onAction: () => undoMvuFix(logEntry.id, store),
  });

  return { status: 'fixed', log: logEntry };
}

export async function undoMvuFix(logId, store) {
  const entry = (store?.mvuLogs || []).find((x) => x.id === logId);
  if (!entry || !entry.applied || entry.undone || !entry.snapshot) {
    return { ok: false, reason: '该记录无可撤销快照' };
  }
  const mvuApi = await getMvuApi(2000);
  if (!mvuApi || typeof mvuApi.replaceMvuData !== 'function') {
    return { ok: false, reason: '未检测到 MVU 接口' };
  }
  await mvuApi.replaceMvuData(deepClone(entry.snapshot), { type: 'message', message_id: entry.floor });
  await refreshMessageDom(entry.floor);
  entry.undone = true;
  saveChatStore(store);
  showToast(`已撤销 #${entry.floor} 楼的变量修复`, 'info');
  return { ok: true };
}

function pushLog(store, entry) {
  if (!Array.isArray(store.mvuLogs)) store.mvuLogs = [];
  store.mvuLogs.unshift(entry);
  if (store.mvuLogs.length > 20) store.mvuLogs = store.mvuLogs.slice(0, 20);
  saveChatStore(store);
}
