// 天意 · 剧情规划数据结构、容错解析器与潜伏注入文本构造

import { DESTINY_INTENSITIES, deepClone, genId } from '../../constants.js';
import { extractJsonFromText } from '../../core/host.js';

export function normalizeBeat(raw, idx = 0) {
  const b = raw && typeof raw === 'object' ? raw : {};
  return {
    id: String(b.id || genId('beat')),
    title: String(b.title || `阶段 ${idx + 1}`).trim(),
    timeHint: String(b.timeHint || b.time || '').trim(),
    type: String(b.type || '主线').trim(),
    direction: String(b.direction || b.scene || b.goal || '').trim(),
    milestone: String(b.milestone || b.outcome || '').trim(),
    subtext: String(b.subtext || b.note || '').trim(),
    status: ['pending', 'active', 'done', 'skipped'].includes(b.status) ? b.status : 'pending',
  };
}

export function normalizeDestinyPlan(plan) {
  const p = plan && typeof plan === 'object' ? plan : {};
  const beats = Array.isArray(p.beats) ? p.beats.map((b, i) => normalizeBeat(b, i)) : [];
  let cursor = Number.isInteger(p.cursor) ? p.cursor : 0;
  if (beats.length === 0) cursor = 0;
  else if (cursor < 0) cursor = 0;
  else if (cursor >= beats.length) cursor = beats.length; // === beats.length 表示全部达成

  // 同步 status 与 cursor，保证一致性
  const syncedBeats = beats.map((b, i) => {
    if (b.status === 'skipped') return b;
    if (i < cursor) return { ...b, status: 'done' };
    if (i === cursor) return { ...b, status: 'active' };
    return { ...b, status: 'pending' };
  });

  return {
    title: String(p.title || '').trim(),
    premise: String(p.premise || '').trim(),
    tone: String(p.tone || '').trim(),
    taboos: String(p.taboos || '').trim(),
    beats: syncedBeats,
    cursor,
    locked: !!p.locked,
    lastJudgeFloor: Number.isFinite(Number(p.lastJudgeFloor)) ? Number(p.lastJudgeFloor) : -1,
    lastJudgeNote: String(p.lastJudgeNote || '').trim(),
  };
}

// 兼容三种格式解析天意规划：
// 1. <destiny_plan>{ JSON }</destiny_plan> 或纯 JSON
// 2. 构画风格的 <outline_widget> / Beat: 时间|标题|类型|故事线|结果 + Scene:/Subtext:/Milestone:
export function parseDestinyDraft(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return null;

  // 优先解析 <destiny_plan> 内部 JSON
  const tagMatch = raw.match(/<destiny_plan[^>]*>([\s\S]*?)<\/destiny_plan>/i);
  const candidate = tagMatch ? tagMatch[1].trim() : raw;

  const jsonObj = extractJsonFromText(candidate);
  if (jsonObj && typeof jsonObj === 'object') {
    const beatsSrc = Array.isArray(jsonObj) ? jsonObj : (jsonObj.beats || jsonObj.nodes || jsonObj.stages || []);
    if (Array.isArray(beatsSrc) && beatsSrc.length > 0) {
      return normalizeDestinyPlan({
        title: Array.isArray(jsonObj) ? '' : jsonObj.title,
        premise: Array.isArray(jsonObj) ? '' : (jsonObj.premise || jsonObj.summary),
        tone: Array.isArray(jsonObj) ? '' : jsonObj.tone,
        taboos: Array.isArray(jsonObj) ? '' : jsonObj.taboos,
        beats: beatsSrc.map((b, i) => normalizeBeat(b, i)),
        cursor: 0,
      });
    }
  }

  // 回退解析构画 Beat:/Scene:/Subtext: 文本格式
  const outlineMatch = raw.match(/<outline_widget[^>]*>([\s\S]*?)<\/outline_widget>/i);
  const blockText = outlineMatch ? outlineMatch[1] : raw;
  const lines = blockText.split(/\r?\n/);
  const beats = [];
  let cur = null;
  let activeField = '';

  const cleanLine = (l) => String(l || '')
    .trim()
    .replace(/^[>#*\-\s]+/, '')
    .replace(/\*+/g, '')
    .trim();

  for (const rawLine of lines) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    if (/^Beat\s*[:：]/i.test(line)) {
      if (cur) beats.push(normalizeBeat(cur, beats.length));
      const parts = line.replace(/^Beat\s*[:：]\s*/i, '').split(/[|｜]/).map((x) => x.trim());
      cur = {
        timeHint: parts[0] || '',
        title: parts[1] || `阶段 ${beats.length + 1}`,
        type: parts[2] || '主线',
        milestone: parts.slice(4).join('｜') || parts[3] || '',
        direction: '',
        subtext: '',
      };
      activeField = '';
    } else if (/^(?:Scene|Direction|走向|阶段方向)\s*[:：]/i.test(line) && cur) {
      cur.direction = line.replace(/^[^:：]+[:：]\s*/, '').trim();
      activeField = 'direction';
    } else if (/^(?:Milestone|达成|里程碑)\s*[:：]/i.test(line) && cur) {
      cur.milestone = line.replace(/^[^:：]+[:：]\s*/, '').trim();
      activeField = 'milestone';
    } else if (/^(?:Subtext|Think|题记|暗意)\s*[:：]/i.test(line) && cur) {
      const val = line.replace(/^[^:：]+[:：]\s*/, '').trim();
      cur.subtext = cur.subtext ? `${cur.subtext}；${val}` : val;
      activeField = 'subtext';
    } else if (cur && activeField) {
      cur[activeField] = [cur[activeField], line].filter(Boolean).join('\n');
    }
  }
  if (cur) beats.push(normalizeBeat(cur, beats.length));

  if (!beats.length) return null;
  return normalizeDestinyPlan({ beats, cursor: 0 });
}

// ===== 纯函数操作 =====

export function setDestinyCursor(plan, newCursor) {
  const next = deepClone(plan || {});
  const len = (next.beats || []).length;
  next.cursor = Math.max(0, Math.min(len, Number(newCursor) || 0));
  return normalizeDestinyPlan(next);
}

export function advanceDestinyCursor(plan) {
  const p = normalizeDestinyPlan(plan);
  if (p.cursor >= p.beats.length) return p;
  let nextIdx = p.cursor + 1;
  while (nextIdx < p.beats.length && p.beats[nextIdx].status === 'skipped') {
    nextIdx++;
  }
  p.cursor = nextIdx;
  return normalizeDestinyPlan(p);
}

export function toggleDestinyLock(plan) {
  const p = normalizeDestinyPlan(plan);
  p.locked = !p.locked;
  return p;
}

export function reorderDestinyBeats(plan, fromIdx, toIdx) {
  const p = normalizeDestinyPlan(plan);
  if (fromIdx < 0 || fromIdx >= p.beats.length || toIdx < 0 || toIdx >= p.beats.length || fromIdx === toIdx) {
    return p;
  }
  const activeId = p.beats[p.cursor]?.id || null;
  const [moved] = p.beats.splice(fromIdx, 1);
  p.beats.splice(toIdx, 0, moved);
  if (activeId) {
    const idx = p.beats.findIndex((b) => b.id === activeId);
    if (idx >= 0) p.cursor = idx;
  }
  return normalizeDestinyPlan(p);
}

export function upsertDestinyBeat(plan, beatInput) {
  const p = normalizeDestinyPlan(plan);
  const idx = beatInput?.id ? p.beats.findIndex((b) => b.id === beatInput.id) : -1;
  if (idx >= 0) {
    p.beats[idx] = normalizeBeat({ ...p.beats[idx], ...beatInput }, idx);
  } else {
    p.beats.push(normalizeBeat(beatInput, p.beats.length));
  }
  return normalizeDestinyPlan(p);
}

export function deleteDestinyBeat(plan, beatId) {
  const p = normalizeDestinyPlan(plan);
  const idx = p.beats.findIndex((b) => b.id === beatId);
  if (idx < 0) return p;
  p.beats.splice(idx, 1);
  if (idx < p.cursor) p.cursor = Math.max(0, p.cursor - 1);
  else if (p.cursor >= p.beats.length) p.cursor = p.beats.length;
  return normalizeDestinyPlan(p);
}

// 构建注入给主聊天模型的潜伏“天意”引导文本
// 严格做到：不要求正文提到“大纲/天意/节点”，不提前剧透未来具体事件，只作方向牵引
export function buildDestinyInjectionText(plan, intensity = 'steady') {
  const p = normalizeDestinyPlan(plan);
  if (!p.beats.length && !p.premise && !p.tone) return '';

  const level = DESTINY_INTENSITIES[intensity] ? intensity : 'steady';
  const current = p.cursor < p.beats.length ? p.beats[p.cursor] : null;
  let next = null;
  if (current) {
    for (let i = p.cursor + 1; i < p.beats.length; i++) {
      if (p.beats[i].status !== 'skipped') {
        next = p.beats[i];
        break;
      }
    }
  }

  const stanceMap = {
    gentle: '以下仅作为遥远的潜在走向参考。完全尊重当前玩家的选择与互动节奏，只在自然合适时埋下一丝微弱铺垫，切勿强行拉偏或跳戏。',
    steady: '请让故事顺着以下方向自然演进。日常与情感细节可从容展开，在合适的契机里顺理成章地引向「当前阶段」；把「下一方向」当作隐约伏笔，切勿提前抖开。',
    strong: '请主动扮演命运的推手，在不违背人物逻辑与玩家自由度的前提下，积极制造合理的契机、偶遇或局势压力，推动故事切实迈向「当前阶段」。',
  };

  const lines = [
    '【潜在剧情走向参考（仅供叙事统筹，严禁在正文中提及或点破此设定）】',
    stanceMap[level],
  ];
  if (p.title) lines.push(`全篇主轴：${p.title}`);
  if (p.premise) lines.push(`核心前提：${p.premise}`);
  if (p.tone) lines.push(`整体基调：${p.tone}`);
  if (p.taboos) lines.push(`避讳事项：${p.taboos}`);

  if (current) {
    const tag = [current.timeHint, `《${current.title}》`, current.type].filter(Boolean).join('·');
    lines.push(`\n当前阶段：${tag}`);
    if (current.direction) lines.push(`  阶段方向：${current.direction}`);
    if (current.milestone) lines.push(`  阶段落点：${current.milestone}`);
    if (next) {
      const nTag = [next.timeHint, `《${next.title}》`].filter(Boolean).join('·');
      lines.push(`\n隐约后续方向（仅供铺垫，切勿抢跑）：${nTag}${next.direction ? ` —— ${next.direction.slice(0, 80)}` : ''}`);
    } else {
      lines.push('\n当前已是既定规划的最终阶段，可顺势从容收束或留出开放余韵。');
    }
  } else if (p.beats.length > 0) {
    lines.push('\n既定阶段规划已全部达成，请自然延续角色生活与世界余波。');
  }

  return lines.join('\n');
}
