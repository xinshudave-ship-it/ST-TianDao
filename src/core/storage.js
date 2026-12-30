// 聊天级业务存储层（chat_metadata.st_tiandao + 每楼 extra 叶子/时钟快照）

import { EXT_ID, FLOOR_CAL_KEY, FLOOR_LEAF_KEY, deepClone } from '../constants.js';
import { getChat, getContext, saveChatConditional, saveMetadata } from './host.js';

export function createDefaultMemoryState() {
  return {
    summaries: [], // { id, level, floorRange:[start,end], leafIds:[], content, createdAt }
    npcs: [], // { name, role, relation, traits, lastSeenFloor, updatedAt }
    items: [], // { name, owner, desc, status, updatedAt }
    facts: [], // { id, text, category, floor, createdAt }
    lastProcessedFloor: -1,
  };
}

export function createDefaultDestinyState() {
  return {
    title: '',
    premise: '',
    tone: '',
    taboos: '',
    beats: [], // { id, title, timeHint, type, direction, milestone, subtext, status:'pending'|'active'|'done'|'skipped' }
    cursor: 0, // 0-based 指向当前 active beat
    locked: false,
    lastJudgeFloor: -1,
    lastJudgeNote: '',
  };
}

export function createDefaultWorldState() {
  return {
    round: 0,
    chatLayer: -1,
    worldDigest: '世界正在苏醒，暗流尚在酝酿。',
    events: [], // { id, name, visibility:'open'|'dark', type:'conflict'|'progress', level:1..4, stage, stageRound, actor, detail }
    factions: [], // { name, status, relation, scope, currentGoal, corePerson }
    winds: [], // { type:'announcement'|'report'|'rumor'|'sentiment', level:1..4, scope, content }
    reputation: {
      authority: '默默无闻',
      common: '默默无闻',
      shadow: '默默无闻',
      circuit: '默默无闻',
      lastChange: '',
    },
    economy: {
      climate: '平稳',
      signals: [], // { summary, scope }
    },
    secretFlows: [], // { actor, action, exposure }
    lastEvolveFloor: -1,
  };
}

export function createDefaultCalendarState() {
  return {
    config: {
      mode: 'gregorian', // 'gregorian' | 'custom'
      eraName: '',
      monthsPerYear: 12,
      daysPerMonth: 30,
      weekdayNames: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    },
    current: null, // { year, month, day, weekday, period, weather, location, storyDay, rawText, source }
    events: [], // { id, name, type:'important'|'holiday'|'schedule'|'anniversary', month, day, days, note }
  };
}

export function createDefaultChatStore() {
  return {
    version: 1,
    memory: createDefaultMemoryState(),
    destiny: createDefaultDestinyState(),
    world: createDefaultWorldState(),
    worldCheckpoint: null,
    calendar: createDefaultCalendarState(),
    oracleHistory: [], // { id, role:'user'|'assistant', content, createdAt }
    mvuLogs: [], // { id, floor, summary, diff, applied, undone, snapshot, createdAt }
  };
}

function normalizeChatStore(raw) {
  const base = createDefaultChatStore();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: 1,
    memory: { ...base.memory, ...(raw.memory || {}) },
    destiny: { ...base.destiny, ...(raw.destiny || {}) },
    world: {
      ...base.world,
      ...(raw.world || {}),
      reputation: { ...base.world.reputation, ...(raw.world?.reputation || {}) },
      economy: { ...base.world.economy, ...(raw.world?.economy || {}) },
    },
    worldCheckpoint: raw.worldCheckpoint ? deepClone(raw.worldCheckpoint) : null,
    calendar: {
      ...base.calendar,
      ...(raw.calendar || {}),
      config: { ...base.calendar.config, ...(raw.calendar?.config || {}) },
    },
    oracleHistory: Array.isArray(raw.oracleHistory) ? raw.oracleHistory : [],
    mvuLogs: Array.isArray(raw.mvuLogs) ? raw.mvuLogs : [],
  };
}

export function getChatStore() {
  const ctx = getContext();
  if (!ctx) return createDefaultChatStore();
  if (!ctx.chatMetadata || typeof ctx.chatMetadata !== 'object') {
    ctx.chatMetadata = {};
  }
  const normalized = normalizeChatStore(ctx.chatMetadata[EXT_ID]);
  ctx.chatMetadata[EXT_ID] = normalized;
  return normalized;
}

export function saveChatStore(store = null) {
  const ctx = getContext();
  if (!ctx) return false;
  if (!ctx.chatMetadata || typeof ctx.chatMetadata !== 'object') {
    ctx.chatMetadata = {};
  }
  if (store) ctx.chatMetadata[EXT_ID] = store;
  saveMetadata();
  return true;
}

export function resetChatStore() {
  const fresh = createDefaultChatStore();
  saveChatStore(fresh);
  return fresh;
}

// ===== 楼层 extra.td_leaf 与 extra.td_cal 读写 =====

export function getFloorLeaf(msg) {
  return msg?.extra?.[FLOOR_LEAF_KEY] || null;
}

export function setFloorLeaf(msgIndex, leaf, { save = true } = {}) {
  const chat = getChat();
  const msg = chat[msgIndex];
  if (!msg) return false;
  if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
  if (leaf) msg.extra[FLOOR_LEAF_KEY] = leaf;
  else delete msg.extra[FLOOR_LEAF_KEY];
  if (save) saveChatConditional();
  return true;
}

export function getFloorCal(msg) {
  return msg?.extra?.[FLOOR_CAL_KEY] || null;
}

export function setFloorCal(msgIndex, calSnap, { save = true } = {}) {
  const chat = getChat();
  const msg = chat[msgIndex];
  if (!msg) return false;
  if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
  if (calSnap) msg.extra[FLOOR_CAL_KEY] = calSnap;
  else delete msg.extra[FLOOR_CAL_KEY];
  if (save) saveChatConditional();
  return true;
}
