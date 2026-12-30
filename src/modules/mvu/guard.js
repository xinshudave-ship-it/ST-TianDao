// MVU 安全守卫：Base64 图片省略与写回守卫、单一补丁块提取、状态指纹与 diff 计算

const URI_MIN_LEN = 256;
const RAW_RUN_MIN_LEN = 4096;
const MARKER_IMAGE = '⟦图片已省略';
const MARKER_DATA = '⟦编码数据已省略';

function formatBytes(bytes) {
  const kb = Math.max(0, Number(bytes) || 0) / 1024;
  return kb < 1024 ? `约 ${Math.max(1, Math.round(kb))} KB` : `约 ${(kb / 1024).toFixed(1)} MB`;
}

function estimatePayloadBytes(run, isB64) {
  const s = String(run || '');
  if (!isB64 && /^[0-9a-fA-F]+$/.test(s)) return Math.floor(s.length / 2);
  return Math.floor(s.replace(/=+$/, '').length * 3 / 4);
}

function redactStringValue(str) {
  if (typeof str !== 'string' || str.length < URI_MIN_LEN) return null;
  let changed = false;
  let out = str;

  if (/data:/i.test(out)) {
    out = out.replace(
      /data:([\w.+-]+\/[\w.+-]+)?((?:;[\w.+-]+(?:=[^;,]*)?)*?);base64,([A-Za-z0-9+/_-]+=*)/gi,
      (m, mime, _params, payload) => {
        if (payload.length < URI_MIN_LEN) return m;
        changed = true;
        const label = /^image\//i.test(mime || '') ? MARKER_IMAGE : MARKER_DATA;
        return `${label} · ${formatBytes(estimatePayloadBytes(payload, true))}⟧`;
      },
    );
  }
  if (out.length >= RAW_RUN_MIN_LEN) {
    out = out.replace(/[A-Za-z0-9+/_-]{4096,}={0,2}/g, (run) => {
      changed = true;
      return `${MARKER_DATA} · ${formatBytes(estimatePayloadBytes(run, false))}⟧`;
    });
  }
  return changed ? out : null;
}

// 送给 LLM 诊断前省略超大图片/编码串，记录受保护的 JSON Pointer 路径
export function redactStatForPrompt(stat) {
  const redactedPaths = [];
  function walk(node, path) {
    if (typeof node === 'string') {
      const r = redactStringValue(node);
      if (r !== null) {
        redactedPaths.push(path);
        return r;
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item, idx) => walk(item, `${path}/${idx}`));
    }
    if (node && typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        const escKey = k.replace(/~/g, '~0').replace(/\//g, '~1');
        out[k] = walk(v, `${path}/${escKey}`);
      }
      return out;
    }
    return node;
  }
  try {
    return { stat: walk(stat, ''), redactedPaths };
  } catch {
    return { stat, redactedPaths: [] };
  }
}

// 从诊断模型回复中提取唯一一个补丁块（若出现 ≥2 块则拒绝以防歧义重放）
export function extractSinglePatchBlock(replyText) {
  const text = String(replyText || '');
  const updateMatches = [...text.matchAll(/<UpdateVariable>([\s\S]*?)<\/UpdateVariable>/gi)];
  if (updateMatches.length >= 2) {
    return { ok: false, reason: `检测到 ${updateMatches.length} 个 <UpdateVariable> 区块，为防重复修改已拒绝应用`, count: updateMatches.length };
  }
  if (updateMatches.length === 1) {
    return { ok: true, text: updateMatches[0][0].trim(), inner: updateMatches[0][1].trim() };
  }

  // 兜底匹配 ```json ... ``` 中的 JSONPatch 数组
  const fenced = [...text.matchAll(/```(?:json|jsonpatch)?\s*(\[[\s\S]*?\])\s*```/gi)];
  const patchBlocks = fenced.filter((m) => {
    try {
      const arr = JSON.parse(m[1]);
      return Array.isArray(arr) && arr.every((op) => op && typeof op.op === 'string' && typeof op.path === 'string');
    } catch {
      return false;
    }
  });
  if (patchBlocks.length >= 2) {
    return { ok: false, reason: `检测到 ${patchBlocks.length} 个 JSONPatch 区块，已拒绝应用`, count: patchBlocks.length };
  }
  if (patchBlocks.length === 1) {
    const inner = `<JSONPatch>\n${patchBlocks[0][1].trim()}\n</JSONPatch>`;
    return { ok: true, text: `<UpdateVariable>\n${inner}\n</UpdateVariable>`, inner };
  }
  return { ok: false, reason: '未检测到可执行的修复补丁', count: 0 };
}

// 守卫：拒绝任何试图把省略占位记号写回、或覆盖受保护图片路径的补丁操作
export function guardPatchAgainstRedacted(patchText, redactedPaths = []) {
  const raw = String(patchText || '');
  if (!redactedPaths.length && !raw.includes(MARKER_IMAGE) && !raw.includes(MARKER_DATA)) {
    return { ok: true, text: raw };
  }
  if (raw.includes(MARKER_IMAGE) || raw.includes(MARKER_DATA)) {
    return { ok: false, reason: '补丁中包含了图片/编码省略占位符，为防损毁原数据已拒绝写入' };
  }
  const jpMatch = raw.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/i);
  if (jpMatch) {
    try {
      const ops = JSON.parse(jpMatch[1]);
      if (Array.isArray(ops)) {
        for (const op of ops) {
          const p = String(op?.path || '');
          const hit = redactedPaths.some((rp) => rp === p || rp.startsWith(p + '/'));
          if (hit) {
            return { ok: false, reason: `补丁试图修改受保护的图片/大编码路径（${p}），已拒绝写入` };
          }
        }
      }
    } catch { /* 非 JSONPatch 格式交由下方 MVU 解析 */ }
  }
  return { ok: true, text: raw };
}

export function extractLatestUpdateBlock(msgText) {
  const raw = String(msgText || '');
  const m = raw.match(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/i);
  return m ? m[0].trim() : '';
}

// 稳定排序 JSON 指纹（用于写前陈旧校验与空转诚实闸）
export function computeStatFingerprint(obj) {
  const stable = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(stable);
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (k === 'delta_data' || k === 'display_data') continue;
      out[k] = stable(v[k]);
    }
    return out;
  };
  try {
    return JSON.stringify(stable(obj));
  } catch {
    return '';
  }
}

// 计算前后状态差异（供 UI 展示与空转检测）
export function computeDataDiff(before, after, basePath = '') {
  const diffs = [];
  const walk = (a, b, path) => {
    if (a === b) return;
    const isObjA = a !== null && typeof a === 'object' && !Array.isArray(a);
    const isObjB = b !== null && typeof b === 'object' && !Array.isArray(b);
    if (isObjA && isObjB) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const k of keys) {
        if (k === 'delta_data' || k === 'display_data') continue;
        walk(a[k], b[k], `${path}/${k}`);
      }
      return;
    }
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      diffs.push({ path: path || '/', before: a, after: b });
    }
  };
  walk(before, after, basePath);
  return diffs;
}
