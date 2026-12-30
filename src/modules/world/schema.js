// 世界动态与暗线数据模型及增量合并

import { deepClone, genId } from '../../constants.js';
import { createDefaultWorldState } from '../../core/storage.js';

export const EVENT_STAGES = {
  conflict: ['萌芽', '发酵', '逼近', '已爆发', '已消散'],
  progress: ['筹备', '执行', '关键', '已完成', '已失败'],
};

export const TERMINAL_STAGES = new Set(['已爆发', '已消散', '已完成', '已失败']);

const VALID_REP = new Set(['天怒人怨', '声名狼藉', '默默无闻', '受人尊敬', '万众敬仰']);
const VALID_STATUS = new Set(['鼎盛', '稳固', '倾轧', '困顿', '衰落', '瓦解']);
const VALID_RELATION = new Set(['血盟', '盟友', '友好', '中立', '冷淡', '敌对', '世仇']);
const VALID_CLIMATE = new Set(['繁荣', '平稳', '衰退', '动荡']);

function clampLevel(lv) {
  const n = Math.round(Number(lv) || 1);
  return Math.max(1, Math.min(4, n));
}

export function normalizeWorldState(raw) {
  const base = createDefaultWorldState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...deepClone(raw),
    reputation: { ...base.reputation, ...(raw.reputation || {}) },
    economy: { ...base.economy, ...(raw.economy || {}) },
    events: Array.isArray(raw.events) ? raw.events.map(deepClone) : [],
    factions: Array.isArray(raw.factions) ? raw.factions.map(deepClone) : [],
    winds: Array.isArray(raw.winds) ? raw.winds.map(deepClone) : [],
    secretFlows: Array.isArray(raw.secretFlows) ? raw.secretFlows.map(deepClone) : [],
  };
}

// 将 LLM 产出的增量变更安全合并进世界状态（保留已终局防重开、规范化等级与阶段）
export function applyWorldDelta(prevState, delta, { chatLayer = -1, incrementRound = true } = {}) {
  const next = normalizeWorldState(prevState);
  if (!delta || typeof delta !== 'object') return next;

  if (incrementRound) next.round = (Number(next.round) || 0) + 1;
  if (chatLayer >= 0) {
    next.chatLayer = chatLayer;
    next.lastEvolveFloor = chatLayer;
  }

  if (typeof delta.worldDigest === 'string' && delta.worldDigest.trim()) {
    next.worldDigest = delta.worldDigest.trim().slice(0, 320);
  }

  // 事件链（明线 + 暗线）
  if (Array.isArray(delta.eventsUpsert)) {
    for (const ev of delta.eventsUpsert) {
      const name = String(ev?.name || '').trim();
      if (!name) continue;
      const type = ev.type === 'progress' ? 'progress' : 'conflict';
      const visibility = ev.visibility === 'dark' ? 'dark' : 'open';
      const allowedStages = EVENT_STAGES[type];
      const stage = allowedStages.includes(ev.stage) ? ev.stage : allowedStages[0];

      const exist = next.events.find((e) => e.name === name);
      if (exist) {
        // 已终局事件不随便重开
        if (TERMINAL_STAGES.has(exist.stage) && !TERMINAL_STAGES.has(stage)) continue;
        exist.stage = stage;
        exist.level = clampLevel(ev.level ?? exist.level);
        exist.visibility = visibility;
        exist.stageRound = Number(ev.stageRound) || (exist.stageRound || 0) + 1;
        if (ev.actor) exist.actor = String(ev.actor).trim();
        if (ev.detail) exist.detail = String(ev.detail).trim();
      } else {
        next.events.push({
          id: genId('ev'),
          name,
          visibility,
          type,
          level: clampLevel(ev.level),
          stage,
          stageRound: Math.max(1, Number(ev.stageRound) || 1),
          actor: String(ev.actor || '').trim(),
          detail: String(ev.detail || '').trim(),
        });
      }
    }
    // 只保留活跃事件 + 最近 4 个终局事件
    const active = next.events.filter((e) => !TERMINAL_STAGES.has(e.stage));
    const ended = next.events.filter((e) => TERMINAL_STAGES.has(e.stage)).slice(-4);
    next.events = [...active.slice(-12), ...ended];
  }

  // 势力
  if (Array.isArray(delta.factionsUpsert)) {
    for (const f of delta.factionsUpsert) {
      const name = String(f?.name || '').trim();
      if (!name) continue;
      const exist = next.factions.find((x) => x.name === name);
      const status = VALID_STATUS.has(f.status) ? f.status : undefined;
      const relation = VALID_RELATION.has(f.relation) ? f.relation : undefined;
      if (exist) {
        if (status) exist.status = status;
        if (relation) exist.relation = relation;
        if (f.scope) exist.scope = String(f.scope).trim();
        if (f.currentGoal) exist.currentGoal = String(f.currentGoal).trim();
        if (f.corePerson) exist.corePerson = String(f.corePerson).trim();
      } else {
        next.factions.push({
          name,
          status: status || '稳固',
          relation: relation || '中立',
          scope: String(f.scope || '').trim(),
          currentGoal: String(f.currentGoal || '').trim(),
          corePerson: String(f.corePerson || '').trim(),
        });
      }
    }
    if (next.factions.length > 10) next.factions = next.factions.slice(-10);
  }

  // 风声与舆情
  if (Array.isArray(delta.windsUpsert)) {
    for (const w of delta.windsUpsert) {
      const content = String(w?.content || '').trim();
      if (!content) continue;
      const type = ['announcement', 'report', 'rumor', 'sentiment'].includes(w.type) ? w.type : 'rumor';
      const exist = next.winds.find((x) => x.content === content);
      if (exist) {
        exist.level = clampLevel(w.level ?? exist.level);
        if (w.scope) exist.scope = String(w.scope).trim();
      } else {
        next.winds.push({
          type,
          level: clampLevel(w.level),
          scope: String(w.scope || '局部').trim(),
          content,
        });
      }
    }
    if (next.winds.length > 10) next.winds = next.winds.slice(-10);
  }

  // 声誉
  if (delta.reputation && typeof delta.reputation === 'object') {
    for (const k of ['authority', 'common', 'shadow', 'circuit']) {
      if (VALID_REP.has(delta.reputation[k])) next.reputation[k] = delta.reputation[k];
    }
    if (typeof delta.reputation.lastChange === 'string' && delta.reputation.lastChange.trim()) {
      next.reputation.lastChange = delta.reputation.lastChange.trim();
    }
  }

  // 经济气候
  if (delta.economy && typeof delta.economy === 'object') {
    if (VALID_CLIMATE.has(delta.economy.climate)) next.economy.climate = delta.economy.climate;
    if (Array.isArray(delta.economy.signals)) {
      next.economy.signals = delta.economy.signals
        .filter((s) => s && s.summary)
        .map((s) => ({ summary: String(s.summary).trim(), scope: String(s.scope || '局部').trim() }))
        .slice(-5);
    }
  }

  // 幕后暗流
  if (Array.isArray(delta.secretFlows)) {
    next.secretFlows = delta.secretFlows
      .filter((s) => s && s.action)
      .map((s) => ({
        actor: String(s.actor || '未知势力').trim(),
        action: String(s.action).trim(),
        exposure: Math.max(0, Math.min(100, Math.round(Number(s.exposure) || 0))),
      }))
      .slice(-6);
  }

  return next;
}
