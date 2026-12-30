// 戏外神谕问答：独立对话历史、零污染主聊天、挂载全插件统一上下文 + 支持一键采纳为天意规划

import { genId } from '../../constants.js';
import { callLLM } from '../../api/gateway.js';
import {
  buildRecentChatText,
  getActiveWorldInfoText,
  getCharName,
  getCharacterCardSummary,
  getMvuApi,
  getUserName,
} from '../../core/host.js';
import { saveChatStore } from '../../core/storage.js';
import { buildCalendarInjectionText } from '../calendar/engine.js';
import { buildDestinyInjectionText } from '../destiny/schema.js';
import { buildMemorySummaryPrompt } from '../memory/engine.js';
import { buildWorldInjectionText } from '../world/inject.js';
import { redactStatForPrompt } from '../mvu/guard.js';

export const ORACLE_QUICK_PROMPTS = [
  { label: '分析动机', text: '结合目前剧情和已知记忆，分析核心角色刚才的真实心理和动机是什么？' },
  { label: '盘点伏笔', text: '帮我梳理截至目前已经埋下但还没回收的伏笔、承诺和暗线。' },
  { label: '构思走向', text: '帮我构思接下来 3-5 个自然又精彩的剧情阶段，并用 <destiny_plan> JSON 格式给出来，方便我一键采纳。' },
  { label: '核对设定', text: '当前剧情里有没有与角色设定、世界书或时间线冲突的地方？' },
];

export async function buildOracleSystemContext({ store, chat, settings } = {}) {
  const userName = getUserName();
  const charName = getCharName();
  const recentCount = Math.max(4, Number(settings?.modules?.oracle?.recentMessages) || 16);

  const card = getCharacterCardSummary();
  const recentText = buildRecentChatText(chat, recentCount, { maxPerMsg: 1400, includeIndices: true });
  const worldInfo = await getActiveWorldInfoText({
    includeMvuRules: false, // 问答模式剔除 [mvu_update] 规则防噪声
    maxChars: 3600,
    keywordText: recentText,
  });
  const memText = buildMemorySummaryPrompt(store, chat);
  const worldText = buildWorldInjectionText(store?.world, { maxChars: 2200 });
  const calText = buildCalendarInjectionText(store);
  const destinyText = buildDestinyInjectionText(store?.destiny, settings?.modules?.destiny?.intensity || 'steady');

  let varBlock = '';
  try {
    const mvu = await getMvuApi(1500);
    if (mvu && typeof mvu.getMvuData === 'function') {
      const latestAi = Array.isArray(chat) ? chat.length - 1 : -1;
      const data = latestAi >= 0 ? mvu.getMvuData({ type: 'message', message_id: latestAi }) : null;
      const stat = data?.stat_data || null;
      if (stat && typeof stat === 'object' && Object.keys(stat).length > 0) {
        const redacted = redactStatForPrompt(stat);
        varBlock = JSON.stringify(redacted.stat, null, 2).slice(0, 2200);
      }
    }
  } catch { /* 无 MVU 静默跳过 */ }

  const sections = [
    `你是「天道仪 · 故事神谕」，一个专为正在进行中的角色扮演（玩家：${userName}，核心角色：${charName}）服务的戏外分析参谋。`,
    '回答规则：\n- 你不是故事中的角色，不要角色扮演，也不要擅自续写正文。\n- 严格依据下方提供的上下文回答；如果材料里没有提及，请如实说明，绝不瞎编。\n- 回答清晰直接、有条理，少说空话。\n- 如果用户要求你规划剧情路线，请输出合法的 <destiny_plan>{ "title":..., "premise":..., "tone":..., "beats":[...] }</destiny_plan> JSON 供玩家一键采纳。',
    card ? `【角色卡设定】\n${card}` : '',
    worldInfo ? `【世界书（已排除变量更新规则）】\n${worldInfo}` : '',
    calText ? `【故事日历】\n${calText}` : '',
    memText ? `【长期记忆】\n${memText.slice(0, 2400)}` : '',
    worldText ? `【世界局势与暗线】\n${worldText}` : '',
    destinyText ? `【当前天意规划】\n${destinyText}` : '',
    varBlock ? `【当前角色卡变量 stat_data】\n${varBlock}` : '',
    recentText ? `【近期对话记录】\n${recentText}` : '',
  ].filter(Boolean);

  return sections.join('\n\n');
}

export async function askOracle({
  question,
  store,
  chat,
  settings,
  onDelta = null,
  signal = null,
} = {}) {
  const q = String(question || '').trim();
  if (!q) throw new Error('请输入想询问的问题');

  if (!Array.isArray(store.oracleHistory)) store.oracleHistory = [];
  const userEntry = { id: genId('oq'), role: 'user', content: q, createdAt: Date.now() };
  store.oracleHistory.push(userEntry);
  saveChatStore(store);

  const systemPrompt = await buildOracleSystemContext({ store, chat, settings });
  const historySlice = store.oracleHistory.slice(-14).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content,
  }));

  const assistantEntry = { id: genId('oa'), role: 'assistant', content: '', createdAt: Date.now() };
  try {
    const full = await callLLM({
      module: 'oracle',
      messages: [{ role: 'system', content: systemPrompt }, ...historySlice],
      stream: true,
      onDelta: (delta, acc) => {
        assistantEntry.content = acc;
        if (onDelta) onDelta(delta, acc);
      },
      temperature: 0.5,
      maxTokens: 2400,
      signal,
      settingsOverride: settings,
    });
    assistantEntry.content = full || assistantEntry.content;
    store.oracleHistory.push(assistantEntry);
    if (store.oracleHistory.length > 60) store.oracleHistory = store.oracleHistory.slice(-60);
    saveChatStore(store);
    return assistantEntry;
  } catch (e) {
    // 停止/失败时若已有部分产出也保留，避免白丢文字
    if (assistantEntry.content.trim()) {
      assistantEntry.content += '\n\n（已中断）';
      store.oracleHistory.push(assistantEntry);
      saveChatStore(store);
    }
    throw e;
  }
}

export function clearOracleHistory(store) {
  store.oracleHistory = [];
  saveChatStore(store);
}
