// 记忆引擎：单楼叶子抽取、分层压缩、常驻摘要注入文本构建

import { genId } from '../../constants.js';
import { callLLM } from '../../api/gateway.js';
import { extractJsonFromText, getCharName, getUserName, isRealAiMessage } from '../../core/host.js';
import { getFloorLeaf, setFloorLeaf, saveChatStore } from '../../core/storage.js';
import {
  buildLeafFromExtraction,
  getUncompressedLeaves,
  mergeExtractedEntities,
} from './store.js';
import { indexSingleLeaf } from './vector.js';

function cleanMessageForSummary(text) {
  return String(text || '')
    .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '')
    .trim();
}

export async function extractFloorMemory({
  floorIndex,
  chat,
  store,
  timeLabel = '',
  settings,
  signal = null,
} = {}) {
  const list = Array.isArray(chat) ? chat : [];
  const msg = list[floorIndex];
  if (!isRealAiMessage(msg)) return null;

  const userMsg = floorIndex > 0 && list[floorIndex - 1]?.is_user
    ? cleanMessageForSummary(list[floorIndex - 1].mes)
    : '';
  const aiBody = cleanMessageForSummary(msg.mes);
  if (!aiBody) return null;

  const userName = getUserName();
  const charName = getCharName();
  const prompt = `你是长期剧情记忆整理助手。请把这一轮对话（${userName} 与 ${charName}）压缩成客观、精确的 JSON 记录。

要求：
1. 只输出一个合法 JSON 对象，不要附加解释文字。
2. summary 用 1-3 句白描本轮发生了什么（谁、在哪、做了什么、结果如何），不要空泛修辞。
3. npcs 只填本轮新出现或关系/处境发生明显变化的重要人物；无则空数组。
4. itemsDelta 只填本轮获得/消耗/丢失/转移的关键物品；无则空数组。action 取 "add" | "update" | "consumed" | "lost"。
5. facts 只填后续剧情必须记住的承诺、秘密、规则、状态变更等硬事实；无则空数组。

JSON 结构：
{
  "timeLabel": "若文中提及时间则填写，否则留空",
  "summary": "本轮客观摘要",
  "entities": ["涉及的核心人物/地点/物品名"],
  "npcs": [{ "name": "", "role": "", "relation": "", "traits": "" }],
  "itemsDelta": [{ "name": "", "action": "add", "owner": "", "desc": "" }],
  "facts": ["硬事实1"]
}`;

  const content = [
    userMsg ? `【玩家输入】\n${userMsg.slice(0, 1800)}` : '',
    `【剧情回复 #${floorIndex}】\n${aiBody.slice(0, 3200)}`,
  ].filter(Boolean).join('\n\n');

  const raw = await callLLM({
    module: 'memory',
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content },
    ],
    temperature: 0.2,
    maxTokens: 1200,
    signal,
    settingsOverride: settings,
  });

  const parsed = extractJsonFromText(raw);
  if (!parsed || typeof parsed !== 'object' || !String(parsed.summary || '').trim()) {
    throw new Error('记忆抽取返回格式无效');
  }

  const leaf = buildLeafFromExtraction(floorIndex, aiBody, parsed, timeLabel);
  setFloorLeaf(floorIndex, leaf, { save: true });
  mergeExtractedEntities(store.memory, floorIndex, parsed);
  store.memory.lastProcessedFloor = Math.max(store.memory.lastProcessedFloor ?? -1, floorIndex);
  saveChatStore(store);

  return leaf;
}

// 检查未压缩叶子是否达到阈值，达到则压缩成 L1 阶段总述
export async function maybeCompressMemories({ chat, store, settings, signal = null, force = false } = {}) {
  const memCfg = settings?.modules?.memory || {};
  const threshold = Math.max(4, Number(memCfg.compressEvery) || 12);
  const keepRecent = Math.max(2, Number(memCfg.keepRecentFloors) || 8);

  const uncompressed = getUncompressedLeaves(store.memory, chat);
  // 留出最近 2 条叶子不动，避免刚写的被压缩
  const eligible = force ? uncompressed : uncompressed.slice(0, Math.max(0, uncompressed.length - 2));
  if (!force && eligible.length < threshold) return null;
  if (eligible.length < 3) return null;

  const targetLeaves = force ? eligible : eligible.slice(0, Math.max(threshold, eligible.length));
  const lines = targetLeaves.map((l) => `- [#${l.floor}${l.timeLabel ? ' ' + l.timeLabel : ''}] ${l.summary}`).join('\n');
  const firstFloor = targetLeaves[0].floor;
  const lastFloor = targetLeaves[targetLeaves.length - 1].floor;

  const raw = await callLLM({
    module: 'memory',
    messages: [
      {
        role: 'system',
        content: '你是剧情阶段总结助手。请把多条逐楼摘要提炼成一段连贯、紧凑、按因果时间排列的阶段总述（200-450字），保留关键人物、伏笔、决定、关系变化和地点转移，删除无关细节。直接输出正文，不要标题和套话。',
      },
      { role: 'user', content: `请压缩以下 #${firstFloor}-#${lastFloor} 的剧情记录（当前保留窗口 ${keepRecent} 楼）：\n${lines}` },
    ],
    temperature: 0.25,
    maxTokens: 1200,
    signal,
    settingsOverride: settings,
  });

  const text = String(raw || '').trim();
  if (!text) return null;

  const node = {
    id: genId('sum'),
    level: 1,
    floorRange: [firstFloor, lastFloor],
    leafIds: targetLeaves.map((l) => l.id),
    content: text,
    createdAt: Date.now(),
  };
  if (!Array.isArray(store.memory.summaries)) store.memory.summaries = [];
  store.memory.summaries.push(node);
  saveChatStore(store);
  return node;
}

// 异步尝试索引单楼向量（失败仅打日志，绝不阻塞主流程）
export async function tryIndexLeafVector(scope, leaf, rawText, settings, signal = null) {
  if (!settings?.modules?.memory?.vectorEnabled) return false;
  try {
    return await indexSingleLeaf(scope, leaf, rawText, { signal, settingsOverride: settings });
  } catch (e) {
    console.warn('[天道仪] 单楼向量化失败（可在记忆页手动补建）', e?.message || e);
    return false;
  }
}

// 构建常驻注入的记忆摘要块（阶段总述 + 近期未压缩摘要 + 关键人物/物品/事实）
export function buildMemorySummaryPrompt(store, chat = null) {
  const mem = store?.memory;
  if (!mem) return '';
  const parts = [];

  const sums = Array.isArray(mem.summaries) ? mem.summaries.slice(-6) : [];
  if (sums.length) {
    parts.push('【前情阶段总述】');
    for (const s of sums) {
      const range = Array.isArray(s.floorRange) ? `#${s.floorRange[0]}-#${s.floorRange[1]}` : '';
      parts.push(`- ${range ? `[${range}] ` : ''}${s.content}`);
    }
  }

  // 未被压缩的旧叶子最多取最近 8 条
  const uncomp = chat ? getUncompressedLeaves(mem, chat).slice(-8) : [];
  if (uncomp.length) {
    parts.push('【近期剧情记录】');
    for (const l of uncomp) {
      const tag = `#${l.floor}${l.timeLabel ? ' · ' + l.timeLabel : ''}`;
      parts.push(`- [${tag}] ${l.summary}`);
    }
  }

  const npcs = (mem.npcs || []).slice(-12);
  if (npcs.length) {
    parts.push('【已知关键人物】');
    for (const n of npcs) {
      const info = [n.role, n.relation, n.traits].filter(Boolean).join(' / ');
      parts.push(`- ${n.name}${info ? `：${info}` : ''}`);
    }
  }

  const activeItems = (mem.items || []).filter((i) => i.status !== '已消耗' && i.status !== '已失去').slice(-10);
  if (activeItems.length) {
    parts.push('【重要物品】');
    for (const it of activeItems) {
      const info = [it.owner ? `归属:${it.owner}` : '', it.desc].filter(Boolean).join('，');
      parts.push(`- ${it.name}${info ? `（${info}）` : ''}`);
    }
  }

  const facts = (mem.facts || []).slice(-12);
  if (facts.length) {
    parts.push('【需牢记的事实与承诺】');
    for (const f of facts) {
      parts.push(`- ${f.text}`);
    }
  }

  if (!parts.length) return '';
  return parts.join('\n');
}

// 供 UI 统计使用
export function getMemoryStats(store, chat) {
  const mem = store?.memory || {};
  const list = Array.isArray(chat) ? chat : [];
  let leafCount = 0;
  for (const m of list) {
    if (getFloorLeaf(m)?.summary) leafCount++;
  }
  return {
    leafCount,
    summaryCount: (mem.summaries || []).length,
    npcCount: (mem.npcs || []).length,
    itemCount: (mem.items || []).length,
    factCount: (mem.facts || []).length,
  };
}
