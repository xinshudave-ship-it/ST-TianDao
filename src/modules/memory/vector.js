// 本地向量存储与两段式召回（IndexedDB Float32Array 余弦粗排 → Rerank 精排 → 双档分流）

import { VECTOR_DB_NAME, VECTOR_DB_VERSION, VECTOR_STORE_NAME } from '../../constants.js';
import { embedTexts, isEmbeddingConfigured, isRerankConfigured, rerankDocuments } from '../../api/gateway.js';
import { collectAllLeaves, getWindowLeafIds } from './store.js';

let _dbPromise = null;
let _memoryAdapter = null; // 仅测试或 IndexedDB 不可用时使用
let _lastRecallCache = null; // { cacheKey, result, debug }
let _lastRecallDebug = { at: 0, status: '尚未触发召回', mode: 'idle', hits: [], injectedText: '' };

export function getLastRecallDebug() {
  return _lastRecallDebug;
}

export function __setMemoryVectorAdapter(enabled) {
  _memoryAdapter = enabled ? new Map() : null;
  _lastRecallCache = null;
}

function keyOf(scope, leafId) {
  return `${scope}::${leafId}`;
}

function hasIndexedDB() {
  return !_memoryAdapter && typeof globalThis.indexedDB?.open === 'function';
}

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    try {
      const req = globalThis.indexedDB.open(VECTOR_DB_NAME, VECTOR_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VECTOR_STORE_NAME)) {
          const os = db.createObjectStore(VECTOR_STORE_NAME, { keyPath: ['scope', 'leafId'] });
          os.createIndex('by_scope', 'scope', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) {
      reject(e);
    }
  });
  return _dbPromise;
}

export async function putVectorRecord(record) {
  if (!record?.scope || !record?.leafId || !record?.vector) return;
  const normalized = {
    scope: String(record.scope),
    leafId: String(record.leafId),
    floor: Number(record.floor ?? -1),
    timeLabel: String(record.timeLabel || ''),
    summary: String(record.summary || ''),
    rawSnippet: String(record.rawSnippet || '').slice(0, 1600),
    textHash: String(record.textHash || ''),
    vector: record.vector instanceof Float32Array ? record.vector : Float32Array.from(record.vector),
    updatedAt: Date.now(),
  };

  if (!hasIndexedDB()) {
    if (!_memoryAdapter) _memoryAdapter = new Map();
    _memoryAdapter.set(keyOf(normalized.scope, normalized.leafId), normalized);
    return;
  }
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(VECTOR_STORE_NAME, 'readwrite');
    tx.objectStore(VECTOR_STORE_NAME).put(normalized);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getVectorsByScope(scope) {
  const s = String(scope || 'default');
  if (!hasIndexedDB()) {
    if (!_memoryAdapter) return [];
    const out = [];
    for (const rec of _memoryAdapter.values()) {
      if (rec.scope === s) out.push(rec);
    }
    return out;
  }
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(VECTOR_STORE_NAME, 'readonly');
    const idx = tx.objectStore(VECTOR_STORE_NAME).index('by_scope');
    const req = idx.getAll(s);
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  });
}

export async function clearVectorsByScope(scope) {
  const s = String(scope || 'default');
  if (!hasIndexedDB()) {
    if (!_memoryAdapter) return;
    for (const [k, v] of _memoryAdapter.entries()) {
      if (v.scope === s) _memoryAdapter.delete(k);
    }
    return;
  }
  const records = await getVectorsByScope(s);
  if (!records.length) return;
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(VECTOR_STORE_NAME, 'readwrite');
    const os = tx.objectStore(VECTOR_STORE_NAME);
    for (const r of records) os.delete([r.scope, r.leafId]);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// 零拷贝高速余弦相似度
export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export async function indexSingleLeaf(scope, leaf, rawText = '', { signal = null, settingsOverride = null, embedFn = embedTexts } = {}) {
  if (!leaf?.id || !leaf?.summary) return false;
  if (!embedFn || (embedFn === embedTexts && !isEmbeddingConfigured(settingsOverride))) return false;
  const docText = `${leaf.timeLabel ? `[${leaf.timeLabel}] ` : ''}${leaf.summary}${leaf.entities?.length ? `\n涉及：${leaf.entities.join('、')}` : ''}`;
  const [vec] = await embedFn([docText], { signal, settingsOverride });
  if (!vec) return false;
  await putVectorRecord({
    scope,
    leafId: leaf.id,
    floor: leaf.floor,
    timeLabel: leaf.timeLabel,
    summary: leaf.summary,
    rawSnippet: String(rawText || '').trim().slice(0, 1400),
    textHash: leaf.textHash || '',
    vector: vec,
  });
  return true;
}

export async function syncMissingVectors(scope, chat, { signal = null, onProgress = null, settingsOverride = null, embedFn = embedTexts } = {}) {
  if (embedFn === embedTexts && !isEmbeddingConfigured(settingsOverride)) {
    throw new Error('请先在设置页填写向量 Embedding API');
  }
  const leaves = collectAllLeaves(chat);
  const existing = await getVectorsByScope(scope);
  const map = new Map(existing.map((r) => [r.leafId, r]));
  const missing = leaves.filter((l) => {
    const hit = map.get(l.id);
    return !hit || (l.textHash && hit.textHash !== l.textHash);
  });
  if (!missing.length) return { total: leaves.length, indexed: 0, skipped: leaves.length };

  const BATCH = 16;
  let done = 0;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const docs = slice.map((l) => `${l.timeLabel ? `[${l.timeLabel}] ` : ''}${l.summary}${l.entities?.length ? `\n涉及：${l.entities.join('、')}` : ''}`);
    const vecs = await embedFn(docs, { signal, settingsOverride });
    for (let j = 0; j < slice.length; j++) {
      if (!vecs[j]) continue;
      await putVectorRecord({
        scope,
        leafId: slice[j].id,
        floor: slice[j].floor,
        timeLabel: slice[j].timeLabel,
        summary: slice[j].summary,
        rawSnippet: String(slice[j].rawText || '').trim().slice(0, 1400),
        textHash: slice[j].textHash || '',
        vector: vecs[j],
      });
      done++;
    }
    if (onProgress) onProgress({ done, total: missing.length });
  }
  return { total: leaves.length, indexed: done, skipped: leaves.length - missing.length };
}

// 两段式语义召回：Embedding 粗排 → Rerank 精排（失败静默降级）→ 双档分流
export async function recallMemories({
  scope,
  chat,
  queryText,
  settings,
  signal = null,
  embedFn = embedTexts,
  rerankFn = rerankDocuments,
  useCache = true,
} = {}) {
  const memCfg = settings?.modules?.memory || {};
  const q = String(queryText || '').trim();
  if (!q || !memCfg.vectorEnabled) {
    _lastRecallDebug = { at: Date.now(), status: '向量召回未开启或查询为空', mode: 'skipped', hits: [], injectedText: '' };
    return { fullHits: [], summaryHits: [], usedRerank: false, injectedText: '' };
  }
  if (embedFn === embedTexts && !isEmbeddingConfigured(settings)) {
    _lastRecallDebug = { at: Date.now(), status: '尚未配置向量 Embedding API', mode: 'skipped', hits: [], injectedText: '' };
    return { fullHits: [], summaryHits: [], usedRerank: false, injectedText: '' };
  }

  const keepRecent = Number(memCfg.keepRecentFloors) || 8;
  const topK = Math.max(1, Number(memCfg.recallTopK) || 16);
  const fullLimit = Math.max(0, Number(memCfg.fullTextCount) ?? 3);
  const summaryLimit = Math.max(0, Number(memCfg.summaryCount) ?? 5);
  const embThreshold = Number(memCfg.embeddingThreshold ?? 0.35);
  const rrThreshold = Number(memCfg.rerankThreshold ?? 0.45);

  const windowIds = getWindowLeafIds(chat, keepRecent);
  const allRecs = await getVectorsByScope(scope);
  const candidatesPool = allRecs.filter((r) => !windowIds.has(r.leafId));

  if (!candidatesPool.length) {
    _lastRecallDebug = { at: Date.now(), status: '暂无窗口外的历史向量可召回', mode: 'empty', hits: [], injectedText: '' };
    return { fullHits: [], summaryHits: [], usedRerank: false, injectedText: '' };
  }

  const cacheKey = `${scope}|${candidatesPool.length}|${topK}|${fullLimit}|${summaryLimit}|${embThreshold}|${rrThreshold}|${q.slice(0, 240)}`;
  if (useCache && _lastRecallCache?.cacheKey === cacheKey) {
    return _lastRecallCache.result;
  }

  // 1. Embedding 查询向量 + 余弦粗排取 Top-K（不先套阈值，交精排或后续分档把关）
  const [queryVec] = await embedFn([q], { signal, settingsOverride: settings });
  if (!queryVec) {
    return { fullHits: [], summaryHits: [], usedRerank: false, injectedText: '' };
  }

  const scored = candidatesPool
    .map((rec) => ({
      rec,
      embedScore: cosineSimilarity(queryVec, rec.vector),
      rerankScore: null,
    }))
    .sort((a, b) => b.embedScore - a.embedScore)
    .slice(0, topK);

  // 2. Rerank 精排（未配置或出错时静默降级为纯 Embedding 序）
  let usedRerank = false;
  let mode = 'embedding_only';
  const canRerank = rerankFn !== rerankDocuments || isRerankConfigured(settings);
  if (canRerank && scored.length > 0) {
    try {
      const docs = scored.map((item) => item.rec.rawSnippet || item.rec.summary);
      const ranked = await rerankFn(q, docs, { signal, settingsOverride: settings });
      if (Array.isArray(ranked) && ranked.length) {
        const scoreMap = new Map(ranked.map((r) => [r.index, r.score]));
        for (let i = 0; i < scored.length; i++) {
          if (scoreMap.has(i)) scored[i].rerankScore = scoreMap.get(i);
        }
        scored.sort((a, b) => (b.rerankScore ?? -1) - (a.rerankScore ?? -1));
        usedRerank = true;
        mode = 'embedding+rerank';
      }
    } catch (e) {
      console.warn('[天道仪] Rerank 精排失败，已自动降级为纯向量排序', e?.message || e);
      mode = 'rerank_fallback';
    }
  }

  // 3. 双档分流：高分给原文摘录，次高分给精炼摘要（按 leafId 去重）
  const fullHits = [];
  const summaryHits = [];
  const pickedIds = new Set();

  if (usedRerank) {
    for (const item of scored) {
      if (fullHits.length >= fullLimit) break;
      if ((item.rerankScore ?? -1) >= rrThreshold && item.rec.rawSnippet) {
        fullHits.push(item);
        pickedIds.add(item.rec.leafId);
      }
    }
  }

  for (const item of scored) {
    if (summaryHits.length >= summaryLimit) break;
    if (pickedIds.has(item.rec.leafId)) continue;
    if (item.embedScore >= embThreshold) {
      summaryHits.push(item);
      pickedIds.add(item.rec.leafId);
    }
  }

  const injectedText = formatRecallInjection(fullHits, summaryHits);
  const result = { fullHits, summaryHits, usedRerank, injectedText };

  _lastRecallCache = { cacheKey, result };
  _lastRecallDebug = {
    at: Date.now(),
    status: `命中原文 ${fullHits.length} 条 / 摘要 ${summaryHits.length} 条`,
    mode,
    hits: [...fullHits, ...summaryHits].map((h) => ({
      floor: h.rec.floor,
      timeLabel: h.rec.timeLabel,
      tier: fullHits.includes(h) ? '原文' : '摘要',
      embedScore: Number(h.embedScore.toFixed(3)),
      rerankScore: h.rerankScore != null ? Number(h.rerankScore.toFixed(3)) : null,
      preview: h.rec.summary.slice(0, 80),
    })),
    injectedText,
  };
  return result;
}

export function formatRecallInjection(fullHits = [], summaryHits = []) {
  if (!fullHits.length && !summaryHits.length) return '';
  const lines = ['【相关往事记忆召回（仅作背景参考，勿生硬复述）】'];
  if (fullHits.length) {
    lines.push('— 关键原文片段 —');
    for (const h of fullHits) {
      const tag = `#${h.rec.floor}${h.rec.timeLabel ? ' · ' + h.rec.timeLabel : ''}`;
      lines.push(`[${tag}] ${h.rec.rawSnippet || h.rec.summary}`);
    }
  }
  if (summaryHits.length) {
    lines.push('— 相关摘要 —');
    for (const h of summaryHits) {
      const tag = `#${h.rec.floor}${h.rec.timeLabel ? ' · ' + h.rec.timeLabel : ''}`;
      lines.push(`- [${tag}] ${h.rec.summary}`);
    }
  }
  return lines.join('\n');
}
