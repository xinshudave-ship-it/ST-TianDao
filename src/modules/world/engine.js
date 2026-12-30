// 世界暗线推演引擎（支持 forward 推进存存档点 / redo 基于存档点重推且不虚增 round）

import { deepClone } from '../../constants.js';
import { callLLM } from '../../api/gateway.js';
import { buildRecentChatText, extractJsonFromText, getCharName, getUserName } from '../../core/host.js';
import { saveChatStore } from '../../core/storage.js';
import { applyWorldDelta, normalizeWorldState } from './schema.js';

export async function evolveWorld({
  store,
  chat,
  mode = 'forward', // 'forward' | 'redo'
  memoryText = '',
  calendarText = '',
  destinyText = '',
  worldInfoText = '',
  settings,
  signal = null,
} = {}) {
  const list = Array.isArray(chat) ? chat : [];
  const chatLayer = list.length - 1;
  if (chatLayer < 0) return { ok: false, reason: 'empty_chat' };

  const currentWorld = normalizeWorldState(store.world);
  let baseState = currentWorld;
  let nextCheckpoint = store.worldCheckpoint ? deepClone(store.worldCheckpoint) : null;
  let incrementRound = true;

  if (mode === 'redo') {
    if (!nextCheckpoint) {
      return { ok: false, reason: '暂无存档点，无法重新推演（请先向前推演至少一次）' };
    }
    baseState = normalizeWorldState(nextCheckpoint);
    incrementRound = false;
  } else {
    // 推进前先存存档点，供重 roll / 删楼回退注入使用
    nextCheckpoint = deepClone(currentWorld);
  }

  const userName = getUserName();
  const charName = getCharName();
  const systemPrompt = `你是「世界动态与暗线推演引擎」。你的任务是依据当前故事状态与最新对话，在后台客观推演世界里正在发生的明线事件、背后暗流、势力动态、市井风声与评价变化。

铁律：
1. 必须输出一个合法 JSON 对象，不要附加任何解释或代码块外的文字。
2. 既要记录已露出苗头的明线事件，也要合理酝酿“暗线”筹划、试探、调查起步与幕后行动。
3. 未发生变化的部分不必强行篡改；只更新或新增确有迹象的条目，保持逻辑连贯。
4. 若给出了「潜在剧情走向」，可让世界暗线和氛围自然呼应，但不要把未发生的大纲事件提前写成既成事实。
5. 事件阶段严格取值：conflict 类为 "萌芽"|"发酵"|"逼近"|"已爆发"|"已消散"；progress 类为 "筹备"|"执行"|"关键"|"已完成"|"已失败"。
6. 势力状态取值："鼎盛"|"稳固"|"倾轧"|"困顿"|"衰落"|"瓦解"；关系取值："血盟"|"盟友"|"友好"|"中立"|"冷淡"|"敌对"|"世仇"。
7. 声誉取值："天怒人怨"|"声名狼藉"|"默默无闻"|"受人尊敬"|"万众敬仰"；经济取值："繁荣"|"平稳"|"衰退"|"动荡"。

JSON 输出格式：
{
  "worldDigest": "1-2句总结当前整个世界的局势变化",
  "eventsUpsert": [{ "name": "", "visibility": "open|dark", "type": "conflict|progress", "level": 1, "stage": "萌芽", "actor": "", "detail": "" }],
  "factionsUpsert": [{ "name": "", "status": "稳固", "relation": "中立", "scope": "", "currentGoal": "", "corePerson": "" }],
  "windsUpsert": [{ "type": "announcement|report|rumor|sentiment", "level": 1, "scope": "", "content": "" }],
  "reputation": { "authority": "", "common": "", "shadow": "", "circuit": "", "lastChange": "" },
  "economy": { "climate": "", "signals": [{ "summary": "", "scope": "" }] },
  "secretFlows": [{ "actor": "", "action": "", "exposure": 0 }]
}`;

  const compactCurrent = {
    round: baseState.round,
    worldDigest: baseState.worldDigest,
    events: baseState.events,
    factions: baseState.factions,
    winds: baseState.winds.slice(-6),
    reputation: baseState.reputation,
    economy: baseState.economy,
    secretFlows: baseState.secretFlows,
  };

  const parts = [
    `主角：${userName}，核心角色：${charName}`,
    calendarText ? `【当前故事时间】\n${calendarText}` : '',
    `【推演前世界状态】\n${JSON.stringify(compactCurrent, null, 2)}`,
    memoryText ? `【长期记忆参考】\n${memoryText.slice(0, 1400)}` : '',
    destinyText ? `【潜在剧情走向参考（仅供暗线呼应）】\n${destinyText.slice(0, 700)}` : '',
    worldInfoText ? `【世界设定摘要】\n${worldInfoText.slice(0, 1000)}` : '',
    `【最近剧情对话】\n${buildRecentChatText(list, 6, { maxPerMsg: 1200 })}`,
  ].filter(Boolean);

  const raw = await callLLM({
    module: 'world',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: parts.join('\n\n') },
    ],
    temperature: 0.35,
    maxTokens: 2000,
    signal,
    settingsOverride: settings,
  });

  const delta = extractJsonFromText(raw);
  if (!delta || typeof delta !== 'object') {
    throw new Error('世界推演返回 JSON 无效');
  }

  const nextState = applyWorldDelta(baseState, delta, { chatLayer, incrementRound });
  store.worldCheckpoint = nextCheckpoint;
  store.world = nextState;
  saveChatStore(store);

  return { ok: true, state: nextState, checkpoint: nextCheckpoint };
}
