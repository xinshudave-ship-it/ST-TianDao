// 记忆数据层：管理楼层叶子（td_leaf）、分层压缩摘要、人物/物品/长期事实

import { genId, simpleHash } from '../../constants.js';
import { getChat, isRealAiMessage } from '../../core/host.js';
import { getFloorLeaf, setFloorLeaf, saveChatStore } from '../../core/storage.js';

export function buildLeafFromExtraction(floorIndex, rawText, extracted = {}, timeLabel = '') {
  return {
    id: genId('leaf'),
    floor: floorIndex,
    timeLabel: String(timeLabel || extracted.timeLabel || '').trim(),
    summary: String(extracted.summary || '').trim(),
    entities: Array.isArray(extracted.entities)
      ? extracted.entities.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    itemsDelta: Array.isArray(extracted.itemsDelta) ? extracted.itemsDelta : [],
    facts: Array.isArray(extracted.facts)
      ? extracted.facts.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    textHash: simpleHash(rawText),
    createdAt: Date.now(),
  };
}

export function collectAllLeaves(chat = null) {
  const list = Array.isArray(chat) ? chat : getChat();
  const leaves = [];
  for (let i = 0; i < list.length; i++) {
    const leaf = getFloorLeaf(list[i]);
    if (leaf && leaf.id && leaf.summary) {
      leaves.push({ ...leaf, floor: i, rawText: String(list[i]?.mes || '') });
    }
  }
  return leaves;
}

// 计算已被压缩摘要收录的叶子 id 集合
export function getCompressedLeafIds(memoryState) {
  const ids = new Set();
  for (const s of memoryState?.summaries || []) {
    for (const id of s?.leafIds || []) ids.add(id);
  }
  return ids;
}

export function getUncompressedLeaves(memoryState, chat = null) {
  const compressed = getCompressedLeafIds(memoryState);
  return collectAllLeaves(chat).filter((l) => !compressed.has(l.id));
}

// 将抽取出的 NPC / 物品 / 关键事实合并进聊天记忆状态
export function mergeExtractedEntities(memoryState, floorIndex, extracted = {}) {
  const now = Date.now();
  if (!Array.isArray(memoryState.npcs)) memoryState.npcs = [];
  if (!Array.isArray(memoryState.items)) memoryState.items = [];
  if (!Array.isArray(memoryState.facts)) memoryState.facts = [];

  for (const npc of extracted.npcs || []) {
    const name = String(npc?.name || '').trim();
    if (!name) continue;
    const exist = memoryState.npcs.find((n) => n.name === name);
    if (exist) {
      if (npc.role) exist.role = String(npc.role).trim();
      if (npc.relation) exist.relation = String(npc.relation).trim();
      if (npc.traits) exist.traits = String(npc.traits).trim();
      exist.lastSeenFloor = floorIndex;
      exist.updatedAt = now;
    } else {
      memoryState.npcs.push({
        name,
        role: String(npc.role || '').trim(),
        relation: String(npc.relation || '').trim(),
        traits: String(npc.traits || '').trim(),
        lastSeenFloor: floorIndex,
        updatedAt: now,
      });
    }
  }

  for (const it of extracted.itemsDelta || []) {
    const name = String(it?.name || '').trim();
    if (!name) continue;
    const action = String(it?.action || 'update').toLowerCase();
    const idx = memoryState.items.findIndex((x) => x.name === name);
    if (action === 'remove' || action === 'lost' || action === 'consumed') {
      if (idx >= 0) {
        memoryState.items[idx].status = action === 'consumed' ? '已消耗' : '已失去';
        memoryState.items[idx].updatedAt = now;
      }
      continue;
    }
    if (idx >= 0) {
      if (it.owner) memoryState.items[idx].owner = String(it.owner).trim();
      if (it.desc) memoryState.items[idx].desc = String(it.desc).trim();
      memoryState.items[idx].status = String(it.status || '持有中').trim();
      memoryState.items[idx].updatedAt = now;
    } else {
      memoryState.items.push({
        name,
        owner: String(it.owner || '').trim(),
        desc: String(it.desc || '').trim(),
        status: String(it.status || '持有中').trim(),
        updatedAt: now,
      });
    }
  }

  for (const f of extracted.facts || []) {
    const text = String(typeof f === 'string' ? f : (f?.text || '')).trim();
    if (!text) continue;
    if (memoryState.facts.some((x) => x.text === text)) continue;
    memoryState.facts.push({
      id: genId('fact'),
      text,
      category: String(f?.category || '剧情事实').trim(),
      floor: floorIndex,
      createdAt: now,
    });
  }
  // 限制事实条数防止无限膨胀
  if (memoryState.facts.length > 80) {
    memoryState.facts = memoryState.facts.slice(-80);
  }
}

export function getWindowLeafIds(chat, keepRecentFloors = 8) {
  const list = Array.isArray(chat) ? chat : [];
  if (!list.length) return new Set();
  // 按 AI 楼层计数保留最近 keepRecentFloors 条
  let aiSeen = 0;
  let keepStart = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (isRealAiMessage(list[i])) {
      aiSeen++;
      if (aiSeen >= keepRecentFloors) {
        keepStart = i;
        break;
      }
    }
  }
  const ids = new Set();
  for (let i = keepStart; i < list.length; i++) {
    const leaf = getFloorLeaf(list[i]);
    if (leaf?.id) ids.add(leaf.id);
  }
  return ids;
}

export function updateLeafSummary(floorIndex, newSummary) {
  const chat = getChat();
  const leaf = getFloorLeaf(chat[floorIndex]);
  if (!leaf) return false;
  leaf.summary = String(newSummary || '').trim();
  leaf.updatedAt = Date.now();
  return setFloorLeaf(floorIndex, leaf, { save: true });
}

export function deleteSummaryNode(store, summaryId) {
  if (!store?.memory?.summaries) return false;
  const before = store.memory.summaries.length;
  store.memory.summaries = store.memory.summaries.filter((s) => s.id !== summaryId);
  if (store.memory.summaries.length !== before) {
    saveChatStore(store);
    return true;
  }
  return false;
}
