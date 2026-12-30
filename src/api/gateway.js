// 统一三 API 网关：通用 LLM API / 向量 Embedding API / 重排 Rerank API
// 支持超时中止、5xx/429 自动重试、Rerank 留空复用 Embedding 地址与密钥

import { getContext } from '../core/host.js';
import { getSettings } from '../core/settings.js';

const RETRY_BACKOFF_MS = 800;
const EMBED_BATCH_SIZE = 64;

// Rerank token 预算（按保守 32k 窗口分批，防全文精排超上限）
const RERANK_CONTEXT_LIMIT = 32768;
const RERANK_SAFE_RATIO = 0.68;
const RERANK_STATIC_RESERVE = 1800;
const RERANK_PER_DOC_OVERHEAD = 24;
const RERANK_BATCH_CONCURRENCY = 4;

export class GatewayError extends Error {
  constructor(message, code = 'gateway') {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
  }
}

// 规范化 OpenAI 兼容 base URL：
// - 去掉尾部斜杠和已知动作后缀（/chat/completions, /embeddings, /rerank, /models）
// - 若用户已带自定义版本前缀（如 /v1、/v3、/api/v3、/api/coding/v3、/v1beta），原样保留，绝不硬塞 /v1
// - 若完全无路径或仅域名，则补 /v1
export function normalizeOpenAIBase(rawUrl, { appendV1IfBare = true } = {}) {
  let u = String(rawUrl || '').trim();
  if (!u) return '';
  u = u.replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/embeddings$/i, '')
    .replace(/\/rerank$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '');

  if (!appendV1IfBare) return u;

  // 已有版本段（/v1, /v2, /v3, /v4, /v1beta, /api/v3, /api/coding/v3 等）时原样保留
  if (/\/v\d+(?:alpha\d*|beta\d*)?(?:\/.*)?$/i.test(u)) return u;
  // 若用户填了带路径的自定义前缀（比如 .../openai 或 .../api/paas/v4），仅在裸域名或结尾就是 /openai 时补 /v1
  try {
    const parsed = new URL(u);
    const path = parsed.pathname.replace(/\/+$/, '');
    if (!path || /^\/openai$/i.test(path)) {
      return `${u}/v1`;
    }
  } catch {
    // 非标准 URL（可能是反代相对路径），不强改
  }
  return u;
}

export function isGeminiEndpoint(url, model = '') {
  return /gemini|googleapis|generativelanguage|v1beta/i.test(`${url || ''} ${model || ''}`);
}

export function isGoogleOfficialUrl(url) {
  return /googleapis\.com|generativelanguage/i.test(url || '');
}

// 解析实际生效的 Embedding / Rerank 端点（Rerank url/key 留空时自动复用 Embedding）
export function resolveVectorEndpoint(kind, settingsOverride = null) {
  const s = settingsOverride || getSettings();
  const emb = s?.api?.embedding || {};
  if (kind === 'embedding') {
    return {
      url: String(emb.url || '').trim(),
      key: String(emb.key || '').trim(),
      model: String(emb.model || '').trim(),
      timeoutSec: Number(emb.timeoutSec) || 30,
      retries: Number.isFinite(Number(emb.retries)) ? Number(emb.retries) : 1,
    };
  }
  const rr = s?.api?.rerank || {};
  const reuseUrl = !String(rr.url || '').trim();
  return {
    url: reuseUrl ? String(emb.url || '').trim() : String(rr.url || '').trim(),
    key: String(rr.key || '').trim() || (reuseUrl ? String(emb.key || '').trim() : ''),
    model: String(rr.model || '').trim(),
    timeoutSec: Number(rr.timeoutSec) || 30,
    retries: Number.isFinite(Number(rr.retries)) ? Number(rr.retries) : 1,
    reusedFromEmbedding: reuseUrl && !!String(emb.url || '').trim(),
  };
}

export function resolveLLMModel(moduleKey = '', settingsOverride = null) {
  const s = settingsOverride || getSettings();
  const llm = s?.api?.llm || {};
  const ov = moduleKey ? String(llm.modelOverrides?.[moduleKey] || '').trim() : '';
  return ov || String(llm.model || '').trim();
}

export async function fetchWithTimeoutRetry(url, init, opts = {}) {
  const {
    timeoutSec = 60,
    retries = 1,
    label = 'API',
    signal: externalSignal = null,
    fetchImpl = globalThis.fetch,
  } = opts;
  if (typeof fetchImpl !== 'function') {
    throw new GatewayError(`${label}：当前环境缺少 fetch`, 'no_fetch');
  }
  const maxAttempts = Math.max(1, 1 + Math.max(0, Number(retries) || 0));
  let lastErr = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (externalSignal?.aborted) {
      throw new GatewayError(`${label} 已取消`, 'aborted');
    }
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, Math.max(1000, Number(timeoutSec) * 1000));
    const onAbort = () => ctrl.abort();
    externalSignal?.addEventListener('abort', onAbort, { once: true });

    try {
      const resp = await fetchImpl(url, { ...init, signal: ctrl.signal });
      if ((resp.status >= 500 || resp.status === 429) && attempt < maxAttempts - 1) {
        lastErr = new GatewayError(`${label} 返回 HTTP ${resp.status}`, `http_${resp.status}`);
      } else {
        return resp;
      }
    } catch (e) {
      if (externalSignal?.aborted && !timedOut) {
        throw new GatewayError(`${label} 已取消`, 'aborted');
      }
      lastErr = timedOut
        ? new GatewayError(`${label} 请求超时 (>${timeoutSec}s)`, 'timeout')
        : new GatewayError(`${label} 网络异常：${e?.message || e}`, 'network');
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onAbort);
    }

    if (attempt < maxAttempts - 1) {
      await new Promise((r) => setTimeout(r, RETRY_BACKOFF_MS));
    }
  }
  throw lastErr || new GatewayError(`${label} 请求失败`, 'unknown');
}

// ===== 1. 通用 LLM API =====

export function isLLMConfigured(settingsOverride = null) {
  const s = settingsOverride || getSettings();
  const llm = s?.api?.llm || {};
  if (llm.mode === 'profile') return !!String(llm.profileId || '').trim();
  return !!String(llm.url || '').trim() && !!String(llm.model || '').trim();
}

async function readSSEStream(resp, onDelta, signal) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const json = await resp.json();
    const content = json?.choices?.[0]?.message?.content ?? '';
    if (onDelta && content) onDelta(content, content);
    return String(content);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  while (true) {
    if (signal?.aborted) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new GatewayError('LLM 请求已取消', 'aborted');
    }
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        const delta = obj?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          fullText += delta;
          if (onDelta) onDelta(delta, fullText);
        }
      } catch {
        // 忽略非 JSON 心跳块
      }
    }
  }
  return fullText;
}

export async function callLLM({
  messages,
  module = '',
  stream = false,
  onDelta = null,
  temperature = null,
  maxTokens = null,
  signal = null,
  settingsOverride = null,
} = {}) {
  const s = settingsOverride || getSettings();
  const llm = s?.api?.llm || {};
  const effTemp = temperature ?? (Number.isFinite(Number(llm.temperature)) ? Number(llm.temperature) : 0.5);
  const effMax = maxTokens ?? (Number.isFinite(Number(llm.maxTokens)) ? Number(llm.maxTokens) : 4096);
  const label = module ? `LLM(${module})` : 'LLM';

  // 若用户选择复用酒馆连接配置文件（避免 CORS）
  if (llm.mode === 'profile') {
    const profileId = String(llm.profileId || '').trim();
    if (!profileId) throw new GatewayError('尚未选择酒馆连接配置文件', 'not_configured');
    const ctx = getContext();
    const cm = ctx?.ConnectionManagerRequestService;
    if (cm && typeof cm.sendRequest === 'function') {
      const res = await cm.sendRequest(
        profileId,
        messages,
        effMax,
        { stream: false, signal, extractData: true, includePreset: false, includeInstruct: false },
        { temperature: effTemp },
      );
      const text = typeof res === 'string' ? res : String(res?.content ?? res?.choices?.[0]?.message?.content ?? '');
      if (onDelta && text) onDelta(text, text);
      return text;
    }
    throw new GatewayError('当前酒馆版本不支持连接配置直调，请切换为「直连 OpenAI 兼容」模式填入 API', 'profile_unsupported');
  }

  const base = normalizeOpenAIBase(llm.url);
  const model = resolveLLMModel(module, s);
  if (!base) throw new GatewayError('请在设置页填写通用 LLM API 地址', 'not_configured');
  if (!model) throw new GatewayError('请在设置页填写通用 LLM 模型名', 'not_configured');

  const headers = { 'Content-Type': 'application/json' };
  const key = String(llm.key || '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;

  const body = {
    model,
    messages,
    temperature: effTemp,
    max_tokens: effMax,
    stream: !!stream,
  };

  const resp = await fetchWithTimeoutRetry(
    `${base}/chat/completions`,
    { method: 'POST', headers, body: JSON.stringify(body) },
    { timeoutSec: Number(llm.timeoutSec) || 90, retries: llm.retries ?? 1, label, signal },
  );

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new GatewayError(`${label} HTTP ${resp.status}：${errText.slice(0, 240)}`, `http_${resp.status}`);
  }

  if (stream) {
    return readSSEStream(resp, onDelta, signal);
  }
  const json = await resp.json();
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new GatewayError(`${label} 返回缺少 choices[0].message.content`, 'bad_response');
  }
  return content;
}

export async function fetchLLMModels(settingsOverride = null) {
  const s = settingsOverride || getSettings();
  const llm = s?.api?.llm || {};
  const base = normalizeOpenAIBase(llm.url);
  if (!base) throw new GatewayError('请先填写通用 LLM API 地址', 'not_configured');
  const headers = {};
  const key = String(llm.key || '').trim();
  if (key) headers.Authorization = `Bearer ${key}`;

  const resp = await fetchWithTimeoutRetry(
    `${base}/models`,
    { method: 'GET', headers },
    { timeoutSec: 20, retries: 0, label: '拉取模型列表' },
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new GatewayError(`HTTP ${resp.status}：${errText.slice(0, 180)}`);
  }
  const json = await resp.json();
  const list = Array.isArray(json?.data) ? json.data : (Array.isArray(json?.models) ? json.models : []);
  return list
    .map((item) => (typeof item === 'string' ? item : String(item?.id || item?.name || '')))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export async function testLLMConnection(settingsOverride = null) {
  const t0 = Date.now();
  const reply = await callLLM({
    messages: [{ role: 'user', content: '请只回复“连通成功”四个字。' }],
    temperature: 0,
    maxTokens: 32,
    settingsOverride,
  });
  return { ok: true, elapsedMs: Date.now() - t0, preview: reply.trim().slice(0, 40) };
}

// ===== 2. 向量 Embedding API =====

export function isEmbeddingConfigured(settingsOverride = null) {
  const ep = resolveVectorEndpoint('embedding', settingsOverride);
  return !!ep.url && !!ep.model;
}

export function buildEmbeddingRequest(ep, texts) {
  const url = String(ep.url || '').trim();
  const model = String(ep.model || '').trim();
  const key = String(ep.key || '').trim();

  if (!isGeminiEndpoint(url, model)) {
    const base = normalizeOpenAIBase(url);
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;
    return {
      endpoint: `${base}/embeddings`,
      headers,
      body: JSON.stringify({ model, input: texts }),
      parse: (json) => {
        if (!Array.isArray(json?.data)) {
          throw new GatewayError('Embedding 返回缺少 data 数组', 'bad_response');
        }
        return json.data
          .slice()
          .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
          .map((d) => d.embedding);
      },
    };
  }

  // Gemini batchEmbedContents 格式兼容
  const stripped = normalizeOpenAIBase(url, { appendV1IfBare: false })
    .replace(/\/v\d+(?:beta\d*|alpha\d*)?(?:\/.*)?$/i, '');
  const modelName = model.startsWith('models/') ? model : `models/${model}`;
  const isGoogle = isGoogleOfficialUrl(stripped);
  const endpoint = `${stripped}/v1beta/${modelName}:batchEmbedContents${isGoogle && key ? `?key=${encodeURIComponent(key)}` : ''}`;
  const headers = { 'Content-Type': 'application/json' };
  if (!isGoogle && key) headers.Authorization = `Bearer ${key}`;
  return {
    endpoint,
    headers,
    body: JSON.stringify({
      requests: texts.map((text) => ({ model: modelName, content: { parts: [{ text }] } })),
    }),
    parse: (json) => {
      if (!Array.isArray(json?.embeddings)) {
        throw new GatewayError('Gemini Embedding 返回缺少 embeddings 数组', 'bad_response');
      }
      return json.embeddings.map((e) => e.values);
    },
  };
}

export async function embedTexts(texts, { signal = null, settingsOverride = null, fetchImpl = globalThis.fetch } = {}) {
  if (!Array.isArray(texts) || !texts.length) return [];
  const ep = resolveVectorEndpoint('embedding', settingsOverride);
  if (!ep.url || !ep.model) {
    throw new GatewayError('向量 Embedding API 未配置完整（需要地址和模型）', 'not_configured');
  }

  const out = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const chunk = texts.slice(i, i + EMBED_BATCH_SIZE).map((t) => String(t || '').slice(0, 8000));
    const req = buildEmbeddingRequest(ep, chunk);
    const resp = await fetchWithTimeoutRetry(
      req.endpoint,
      { method: 'POST', headers: req.headers, body: req.body },
      { timeoutSec: ep.timeoutSec, retries: ep.retries, label: 'Embedding', signal, fetchImpl },
    );
    if (!resp.ok) {
      const t = await resp.text().catch(() => '');
      throw new GatewayError(`Embedding HTTP ${resp.status}：${t.slice(0, 200)}`, `http_${resp.status}`);
    }
    const json = await resp.json();
    const vecs = req.parse(json);
    if (!Array.isArray(vecs) || vecs.some((v) => !Array.isArray(v))) {
      throw new GatewayError('Embedding 返回向量数组无效', 'bad_response');
    }
    for (const v of vecs) out.push(Float32Array.from(v));
  }
  return out;
}

export async function testEmbeddingConnection(settingsOverride = null) {
  const t0 = Date.now();
  const [vec] = await embedTexts(['天道仪向量连通测试'], { settingsOverride });
  if (!vec || !vec.length) throw new GatewayError('返回的向量为空');
  return { ok: true, elapsedMs: Date.now() - t0, dimension: vec.length };
}

// ===== 3. 重排 Rerank API =====

export function isRerankConfigured(settingsOverride = null) {
  const ep = resolveVectorEndpoint('rerank', settingsOverride);
  return !!ep.url && !!ep.model;
}

// 保守估算 token（CJK≈1.35，其它≈0.45，乘 1.18 安全系数）
export function estimateTokens(text) {
  if (!text) return 0;
  const str = String(text);
  let cjk = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (
      (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x3040 && cp <= 0x30ff) ||
      (cp >= 0xac00 && cp <= 0xd7af)
    ) cjk++;
  }
  const other = Math.max(0, str.length - cjk);
  return Math.ceil((cjk * 1.35 + other * 0.45 + 8) * 1.18);
}

export function truncateByTokens(text, tokenLimit) {
  if (!text || tokenLimit <= 0) return '';
  if (estimateTokens(text) <= tokenLimit) return text;
  let lo = 0;
  let hi = text.length;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (estimateTokens(text.slice(0, mid)) <= tokenLimit) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, best).trimEnd();
}

export function buildRerankBatches(query, documents, contextLimit = RERANK_CONTEXT_LIMIT) {
  const queryTokens = estimateTokens(query);
  const docBudget = Math.max(
    1024,
    Math.floor(contextLimit * RERANK_SAFE_RATIO) - RERANK_STATIC_RESERVE - queryTokens,
  );
  const maxSingleDoc = Math.max(512, docBudget - 256);

  const batches = [];
  let curIdx = [];
  let curDocs = [];
  let curTokens = 0;

  const flush = () => {
    if (!curIdx.length) return;
    batches.push({ indices: curIdx, documents: curDocs });
    curIdx = [];
    curDocs = [];
    curTokens = 0;
  };

  for (let i = 0; i < documents.length; i++) {
    let text = String(documents[i] ?? '');
    let est = estimateTokens(text) + RERANK_PER_DOC_OVERHEAD;
    if (est > maxSingleDoc) {
      text = truncateByTokens(text, Math.max(256, maxSingleDoc - RERANK_PER_DOC_OVERHEAD));
      est = estimateTokens(text) + RERANK_PER_DOC_OVERHEAD;
    }
    if (curIdx.length && curTokens + est > docBudget) flush();
    curIdx.push(i);
    curDocs.push(text);
    curTokens += est;
  }
  flush();
  return batches;
}

export async function rerankDocuments(query, documents, { signal = null, settingsOverride = null, fetchImpl = globalThis.fetch } = {}) {
  if (!Array.isArray(documents) || !documents.length) return [];
  const ep = resolveVectorEndpoint('rerank', settingsOverride);
  if (!ep.url || !ep.model) {
    throw new GatewayError('重排 Rerank API 未配置完整', 'not_configured');
  }
  const base = normalizeOpenAIBase(ep.url);
  const endpoint = `${base}/rerank`;
  const headers = { 'Content-Type': 'application/json' };
  if (ep.key) headers.Authorization = `Bearer ${ep.key}`;

  const batches = buildRerankBatches(query, documents);
  const merged = [];
  let next = 0;

  const worker = async () => {
    while (true) {
      const bi = next++;
      if (bi >= batches.length) break;
      const batch = batches[bi];
      const resp = await fetchWithTimeoutRetry(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: ep.model,
            query: String(query || ''),
            documents: batch.documents,
            top_n: batch.documents.length,
          }),
        },
        { timeoutSec: ep.timeoutSec, retries: ep.retries, label: 'Rerank', signal, fetchImpl },
      );
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new GatewayError(`Rerank HTTP ${resp.status}：${t.slice(0, 200)}`, `http_${resp.status}`);
      }
      const json = await resp.json();
      const results = json?.results ?? json?.data;
      if (!Array.isArray(results)) {
        throw new GatewayError('Rerank 返回缺少 results 数组', 'bad_response');
      }
      for (const r of results) {
        const gi = batch.indices[r.index];
        if (gi === undefined) continue;
        merged.push({ index: gi, score: Number(r.relevance_score ?? r.score ?? 0) });
      }
    }
  };

  const poolSize = Math.min(RERANK_BATCH_CONCURRENCY, batches.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  return merged.sort((a, b) => b.score - a.score);
}

export async function testRerankConnection(settingsOverride = null) {
  const t0 = Date.now();
  const res = await rerankDocuments(
    '主角与林晚在雨夜相遇',
    ['昨天午饭吃了一碗牛肉面。', '雨夜巷口，林晚撑伞递给主角一把旧钥匙。'],
    { settingsOverride },
  );
  if (!res.length) throw new GatewayError('Rerank 返回结果为空');
  const top = res[0];
  return { ok: true, elapsedMs: Date.now() - t0, topIndex: top.index, topScore: Number(top.score.toFixed(4)) };
}
