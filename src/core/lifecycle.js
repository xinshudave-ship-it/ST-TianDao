// 生命周期总控：注册 generate_interceptor、监听酒馆事件、串行后台编排与切聊中止保护

import { getActiveWorldInfoText, getChat, getChatId, getContext, getLatestAiFloor, isRealAiMessage } from './host.js';
import { getSettings } from './settings.js';
import { getChatStore, getFloorCal } from './storage.js';
import { clearAllInjections, refreshStaticInjections, setVectorRecallInjection } from './injector.js';
import { isEmbeddingConfigured, isLLMConfigured } from '../api/gateway.js';
import { buildCalendarInjectionText, formatShortTimeLabel, updateFloorCalendar } from '../modules/calendar/engine.js';
import { clearAllInlineCalendars, scheduleInlineCalendarRender } from '../modules/calendar/inline.js';
import { buildMemorySummaryPrompt, extractFloorMemory, maybeCompressMemories, tryIndexLeafVector } from '../modules/memory/engine.js';
import { recallMemories } from '../modules/memory/vector.js';
import { buildDestinyInjectionText } from '../modules/destiny/schema.js';
import { judgeDestinyProgress } from '../modules/destiny/engine.js';
import { evolveWorld } from '../modules/world/engine.js';
import { runMvuDiagnose } from '../modules/mvu/engine.js';

const AUTO_DEBOUNCE_MS = 1500;

let _bound = false;
let _debounceTimer = null;
let _pipelineAbort = null;
let _pipelineRunning = false;
let _lastProcessedKey = '';
let _lastWorldScope = 'state';
let _status = { running: false, step: '', lastText: '待机中', isError: false, updatedAt: 0 };
const _statusListeners = new Set();

export function onRuntimeStatus(fn) {
  if (typeof fn !== 'function') return () => {};
  _statusListeners.add(fn);
  return () => _statusListeners.delete(fn);
}

export function getRuntimeStatus() {
  return { ..._status, activeWorldScope: _lastWorldScope };
}

function setStatus(patch) {
  _status = { ..._status, ...patch, updatedAt: Date.now() };
  for (const fn of _statusListeners) {
    try { fn(getRuntimeStatus()); } catch { /* ignore */ }
  }
}

export function abortCurrentPipeline() {
  if (_debounceTimer) {
    clearTimeout(_debounceTimer);
    _debounceTimer = null;
  }
  if (_pipelineAbort) {
    try { _pipelineAbort.abort(); } catch { /* ignore */ }
    _pipelineAbort = null;
  }
  _pipelineRunning = false;
  if (_status.running) {
    setStatus({ running: false, step: '', lastText: '已中止后台任务', isError: false });
  }
}

function getMessageKey(chat, floorIdx) {
  const msg = chat[floorIdx];
  const id = msg?.mesId ?? msg?.message_id ?? msg?.send_date ?? floorIdx;
  const swipe = msg?.swipe_id ?? msg?.swipeId ?? 0;
  return [getChatId() || 'default', floorIdx, id, swipe].join('|');
}

// 供酒馆 manifest.json `generate_interceptor` 调用：生成前刷新全部静态槽 + 阻塞向量召回（超时即静默跳过）
export async function handleGenerateInterceptor(chatArg, _contextSize, abortFn, type) {
  const s = getSettings();
  if (!s?.enabled) {
    clearAllInjections();
    return;
  }
  const isReroll = type === 'swipe' || type === 'regenerate';
  const res = refreshStaticInjections({ isReroll, settingsOverride: s });
  _lastWorldScope = res.activeWorldScope;

  if (!s.modules?.memory?.enabled || !s.modules?.memory?.vectorEnabled || !isEmbeddingConfigured(s)) {
    setVectorRecallInjection('', s);
    return;
  }

  const chat = Array.isArray(chatArg) && chatArg.length ? chatArg : getChat();
  const queryParts = [];
  const lastFew = chat.slice(-3);
  for (const m of lastFew) {
    if (m?.mes) queryParts.push(String(m.mes).slice(0, 600));
  }
  const queryText = queryParts.join('\n').trim();
  if (!queryText) {
    setVectorRecallInjection('', s);
    return;
  }

  const scope = getChatId() || 'default';
  const timeoutSec = Math.max(3, Math.min(30, Number(s.modules.memory.recallTimeoutSec) || 12));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutSec * 1000);
  try {
    const recalled = await recallMemories({
      scope,
      chat,
      queryText,
      settings: s,
      signal: ctrl.signal,
    });
    setVectorRecallInjection(recalled.injectedText || '', s);
  } catch (e) {
    console.warn('[天道仪] 生成前向量召回已跳过', e?.message || e);
    setVectorRecallInjection('', s);
  } finally {
    clearTimeout(timer);
    if (abortFn && ctrl.signal.aborted) {
      // 仅日志记录，绝不调用 abortFn 阻断用户正常生成
    }
  }
}

// 回复后串行后台流水线：① 日历 → ② MVU 纠错 → ③ 记忆+向量 → ④ 世界暗线 + 天意推进判定
export async function runPostReplyPipeline({ manual = false, forceWorld = false, floorIndex = -1 } = {}) {
  const s = getSettings();
  if (!s?.enabled) return { status: 'disabled' };
  if (_pipelineRunning) return { status: 'busy' };

  const chat = getChat();
  const floor = floorIndex >= 0 ? floorIndex : getLatestAiFloor(chat);
  if (floor < 0 || !isRealAiMessage(chat[floor])) return { status: 'no_ai_floor' };

  const startChatId = getChatId();
  const scope = startChatId || 'default';
  const msgKey = getMessageKey(chat, floor);
  if (!manual && msgKey === _lastProcessedKey) return { status: 'duplicate' };

  const store = getChatStore();
  const ctrl = new AbortController();
  _pipelineAbort = ctrl;
  _pipelineRunning = true;

  const isStaleChat = () => ctrl.signal.aborted || (getChatId() !== startChatId);
  const llmReady = isLLMConfigured(s);
  const results = {};

  try {
    // ① 故事日历更新（正则零成本，未命中且配了 LLM 才兜底）
    if (s.modules?.calendar?.enabled) {
      setStatus({ running: true, step: 'calendar', lastText: '更新故事日历…', isError: false });
      try {
        results.calendar = await updateFloorCalendar({
          floorIndex: floor,
          chat,
          store,
          settings: llmReady ? s : { ...s, modules: { ...s.modules, calendar: { ...s.modules.calendar, llmFallback: false } } },
          signal: ctrl.signal,
        });
        scheduleInlineCalendarRender();
      } catch (e) {
        console.warn('[天道仪] 日历更新失败', e);
      }
      if (isStaleChat()) return { status: 'cancelled' };
    }

    if (!llmReady) {
      setStatus({ running: false, step: '', lastText: '请在设置页填写通用 LLM API 以启用自动推演', isError: false });
      return { status: 'no_llm', results };
    }

    // ② MVU 变量自动检查修复（auto 模式下无变量卡静默跳过、0 API 消耗）
    if (s.modules?.mvu?.enabled) {
      setStatus({ running: true, step: 'mvu', lastText: '核查变量状态…', isError: false });
      try {
        results.mvu = await runMvuDiagnose({ chat, store, settings: s, manual: false, targetFloor: floor, signal: ctrl.signal });
      } catch (e) {
        console.warn('[天道仪] MVU 自动检查失败', e);
      }
      if (isStaleChat()) return { status: 'cancelled' };
    }

    const timeLabel = formatShortTimeLabel(store) || (getFloorCal(chat[floor])?.period || '');

    // ③ 记忆叶子抽取 + 阶段压缩 + 单楼向量化
    if (s.modules?.memory?.enabled) {
      setStatus({ running: true, step: 'memory', lastText: '沉淀剧情记忆…', isError: false });
      try {
        const leaf = await extractFloorMemory({
          floorIndex: floor,
          chat,
          store,
          timeLabel,
          settings: s,
          signal: ctrl.signal,
        });
        results.leaf = leaf;
        if (leaf) {
          await tryIndexLeafVector(scope, leaf, chat[floor]?.mes || '', s, ctrl.signal);
          results.compressed = await maybeCompressMemories({ chat, store, settings: s, signal: ctrl.signal });
        }
      } catch (e) {
        console.warn('[天道仪] 记忆提取失败', e);
      }
      if (isStaleChat()) return { status: 'cancelled' };
    }

    const memText = buildMemorySummaryPrompt(store, chat);
    const calText = buildCalendarInjectionText(store);
    const destinyText = buildDestinyInjectionText(store.destiny, s.modules?.destiny?.intensity || 'steady');
    const worldInfoText = await getActiveWorldInfoText({ includeMvuRules: false, maxChars: 1200 });

    // ④ 世界暗线推演（按 evolveEvery 轮次节流）
    if (s.modules?.world?.enabled) {
      const every = Math.max(1, Number(s.modules.world.evolveEvery) || 2);
      const lastFloor = Number.isFinite(Number(store.world?.lastEvolveFloor)) ? Number(store.world.lastEvolveFloor) : -1;
      const aiGap = lastFloor < 0 ? every : Math.max(0, Math.floor((floor - lastFloor) / 2));
      if (forceWorld || manual || aiGap >= every) {
        setStatus({ running: true, step: 'world', lastText: '推演世界暗线…', isError: false });
        try {
          results.world = await evolveWorld({
            store,
            chat,
            mode: 'forward',
            memoryText: memText,
            calendarText: calText,
            destinyText,
            worldInfoText,
            settings: s,
            signal: ctrl.signal,
          });
        } catch (e) {
          console.warn('[天道仪] 世界推演失败', e);
        }
        if (isStaleChat()) return { status: 'cancelled' };
      }
    }

    // ⑤ 天意规划自动推进判定
    if (s.modules?.destiny?.enabled && s.modules.destiny.autoAdvance && store.destiny?.beats?.length) {
      setStatus({ running: true, step: 'destiny', lastText: '校验天意进度…', isError: false });
      try {
        results.destiny = await judgeDestinyProgress({ chat, store, settings: s, signal: ctrl.signal });
      } catch (e) {
        console.warn('[天道仪] 天意进度判定失败', e);
      }
      if (isStaleChat()) return { status: 'cancelled' };
    }

    const inj = refreshStaticInjections({ isReroll: false, storeOverride: store, settingsOverride: s });
    _lastWorldScope = inj.activeWorldScope;
    _lastProcessedKey = msgKey;
    setStatus({ running: false, step: '', lastText: `已同步至 #${floor} 楼`, isError: false });
    return { status: 'ok', results };
  } catch (e) {
    if (ctrl.signal.aborted) {
      setStatus({ running: false, step: '', lastText: '已中止', isError: false });
      return { status: 'cancelled' };
    }
    setStatus({ running: false, step: '', lastText: `后台处理异常：${e?.message || e}`, isError: true });
    return { status: 'error', error: e };
  } finally {
    if (_pipelineAbort === ctrl) _pipelineAbort = null;
    _pipelineRunning = false;
  }
}

function schedulePostReply() {
  if (_debounceTimer) clearTimeout(_debounceTimer);
  _debounceTimer = setTimeout(() => {
    _debounceTimer = null;
    runPostReplyPipeline().catch(() => {});
  }, AUTO_DEBOUNCE_MS);
}

function guardEvent(label, fn) {
  return (...args) => {
    try {
      const r = fn(...args);
      if (r && typeof r.then === 'function') {
        r.catch((e) => console.error(`[天道仪] ${label}事件失败`, e));
      }
    } catch (e) {
      console.error(`[天道仪] ${label}事件失败`, e);
    }
  };
}

export function bindLifecycleEvents() {
  // 注册全局 generate_interceptor
  globalThis.tiandao_generateInterceptor = handleGenerateInterceptor;

  if (_bound) return true;
  const ctx = getContext();
  if (!ctx?.eventSource) return false;
  _bound = true;

  const et = ctx.event_types || {};
  const endEvent = et.GENERATION_ENDED || et.MESSAGE_RECEIVED || 'message_received';

  ctx.eventSource.on(et.GENERATION_STARTED || 'generation_started', guardEvent('生成开始', (type, _opts, dryRun) => {
    if (dryRun) return; // 跳过预热/算 token 的 dryRun 生成
    const isReroll = type === 'swipe' || type === 'regenerate';
    const res = refreshStaticInjections({ isReroll });
    _lastWorldScope = res.activeWorldScope;
  }));

  ctx.eventSource.on(endEvent, guardEvent('生成完成', () => {
    const s = getSettings();
    if (!s?.enabled) return;
    schedulePostReply();
  }));

  ctx.eventSource.on(et.MESSAGE_SWIPED || 'message_swiped', guardEvent('重掷切换', () => {
    if (_debounceTimer) { clearTimeout(_debounceTimer); _debounceTimer = null; }
    const res = refreshStaticInjections({ isReroll: true });
    _lastWorldScope = res.activeWorldScope;
    scheduleInlineCalendarRender();
  }));

  const onChatReset = guardEvent('切换聊天', () => {
    abortCurrentPipeline();
    _lastProcessedKey = '';
    clearAllInlineCalendars();
    const res = refreshStaticInjections({ isReroll: false });
    _lastWorldScope = res.activeWorldScope;
    setVectorRecallInjection('');
    scheduleInlineCalendarRender();
    setStatus({ running: false, step: '', lastText: '已切换聊天', isError: false });
  });

  ctx.eventSource.on(et.CHAT_LOADED || 'chat_loaded', onChatReset);
  ctx.eventSource.on(et.CHAT_CHANGED || 'chat_id_changed', onChatReset);

  // 初始化立即刷新一次静态注入
  const initRes = refreshStaticInjections({ isReroll: false });
  _lastWorldScope = initRes.activeWorldScope;
  return true;
}
