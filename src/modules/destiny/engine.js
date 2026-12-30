// 天意规划引擎：一键生成多阶段剧情规划 + 回复后自动检测阶段达成

import { callLLM } from '../../api/gateway.js';
import { buildRecentChatText, getCharName, getUserName, isRealAiMessage } from '../../core/host.js';
import { saveChatStore } from '../../core/storage.js';
import { advanceDestinyCursor, normalizeDestinyPlan, parseDestinyDraft } from './schema.js';

export async function generateDestinyPlan({
  userIdea,
  mode = 'replace', // 'replace' | 'append'
  chat,
  store,
  memoryText = '',
  worldText = '',
  calendarText = '',
  worldInfoText = '',
  settings,
  signal = null,
} = {}) {
  const idea = String(userIdea || '').trim();
  const userName = getUserName();
  const charName = getCharName();
  const existing = normalizeDestinyPlan(store?.destiny);

  const systemPrompt = `你是资深叙事策划（“天意”规划师）。请以第三人称戏外编剧视角，为正在进行的角色扮演（主角：${userName}，核心角色：${charName}）规划一份清晰的阶段式剧情路线图。

核心要求：
1. 阶段不是逐日流水账，而是有因果推进的剧情节拍（建议 4 到 8 个阶段，随用户设想的篇幅自然浮动，不凑数）。
2. 充分尊重玩家主控权：不要替玩家把关键决定写死成既成事实，用“机会出现 / 局势推进 / 面临抉择”等开放方式表述。
3. 严禁写正文、不要寒暄，只输出 <destiny_plan>...</destiny_plan> 包裹的合法 JSON。

输出格式：
<destiny_plan>
{
  "title": "这段规划或整篇故事的标题",
  "premise": "一句话核心主线前提",
  "tone": "基调氛围（如：温馨日常/暗流悬疑/先抑后扬）",
  "taboos": "避免出现的元素（可留空）",
  "beats": [
    {
      "timeHint": "粗略时间（如：初夏/第1周/风波后）",
      "title": "凝练阶段标题",
      "type": "主线|感情|暗线|转折|日常",
      "direction": "该阶段自然发生的情境变化、冲突或相处推进方向",
      "milestone": "什么具体迹象出现时，说明本阶段已达成可进入下一阶段",
      "subtext": "简短文学题记或伏笔提示"
    }
  ]
}
</destiny_plan>`;

  const contextParts = [];
  if (mode === 'append' && existing.beats.length) {
    contextParts.push(
      `【已有规划（请紧接在最后一个阶段之后续写新阶段，只需输出新增部分）】\n主轴：${existing.title || '未命名'}\n` +
      existing.beats.map((b, i) => `${i + 1}. 《${b.title}》：${b.direction}`).join('\n'),
    );
  }
  if (calendarText) contextParts.push(`【当前故事时间】\n${calendarText}`);
  if (memoryText) contextParts.push(`【已知前情记忆】\n${memoryText.slice(0, 1800)}`);
  if (worldText) contextParts.push(`【当前世界局势】\n${worldText.slice(0, 1200)}`);
  if (worldInfoText) contextParts.push(`【相关世界设定】\n${worldInfoText.slice(0, 1200)}`);
  const recent = buildRecentChatText(chat, 10, { maxPerMsg: 900 });
  if (recent) contextParts.push(`【最近对话】\n${recent}`);
  contextParts.push(`【玩家对未来剧情的设想与要求】\n${idea || '请基于当前剧情和设定，自然规划接下来最精彩的一段故事路线。'}`);

  const raw = await callLLM({
    module: 'destiny',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: contextParts.join('\n\n') },
    ],
    temperature: 0.6,
    maxTokens: 2800,
    signal,
    settingsOverride: settings,
  });

  const parsed = parseDestinyDraft(raw);
  if (!parsed || !parsed.beats.length) {
    throw new Error('天意规划生成结果无法解析，请重试或换一种描述');
  }

  if (mode === 'append' && existing.beats.length) {
    const merged = normalizeDestinyPlan({
      ...existing,
      title: existing.title || parsed.title,
      premise: existing.premise || parsed.premise,
      tone: existing.tone || parsed.tone,
      taboos: existing.taboos || parsed.taboos,
      beats: [...existing.beats, ...parsed.beats],
      cursor: existing.cursor,
    });
    store.destiny = merged;
  } else {
    store.destiny = parsed;
  }
  saveChatStore(store);
  return store.destiny;
}

// 解析阶段推进判定结果
export function parseJudgeDecision(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return 'hold';
  if (/^(?:推进|已达成|达成|ADVANCE)\b/i.test(s) || (/推进|已达成/.test(s) && !/未推进|没推进|不推进|未达成|保持/.test(s))) {
    return 'advance';
  }
  return 'hold';
}

// 回复后轻量判断当前阶段是否已自然达成
export async function judgeDestinyProgress({ chat, store, settings, signal = null } = {}) {
  const cfg = settings?.modules?.destiny;
  if (!cfg?.enabled || !cfg?.autoAdvance) return { status: 'disabled' };

  const plan = normalizeDestinyPlan(store?.destiny);
  if (plan.locked || !plan.beats.length || plan.cursor >= plan.beats.length) {
    return { status: 'skipped', reason: plan.locked ? 'locked' : 'no_active_beat' };
  }

  const list = Array.isArray(chat) ? chat : [];
  let latestFloor = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (isRealAiMessage(list[i])) {
      latestFloor = i;
      break;
    }
  }
  if (latestFloor < 0 || plan.lastJudgeFloor === latestFloor) {
    return { status: 'skipped', reason: 'already_judged' };
  }

  const current = plan.beats[plan.cursor];
  const next = plan.beats[plan.cursor + 1] || null;
  const recent = buildRecentChatText(list, 6, { maxPerMsg: 1000 });
  if (!recent) return { status: 'skipped', reason: 'no_chat' };

  const systemPrompt = `你是剧情进度判定助手。请严格根据最近对话，判断故事是否已经【明确达成】当前阶段的落点（或已明显跨入下一阶段）。
规则：
- 若仍在铺垫、日常闲聊、写支线，或只完成了一半，一律判定为“未推进”。
- 只有当关键情节已经在对话中实际发生并落地时，才判定为“推进”。
- 只回答四个字以内：推进 或 未推进。不要解释。`;

  const userPrompt = [
    `【当前阶段】《${current.title}》`,
    current.direction ? `方向：${current.direction}` : '',
    current.milestone ? `达成标准：${current.milestone}` : '',
    next ? `【下一阶段预览】《${next.title}》${next.direction ? '：' + next.direction.slice(0, 80) : ''}` : '【这是最后一个阶段】',
    `\n【最近对话】\n${recent}`,
  ].filter(Boolean).join('\n');

  const raw = await callLLM({
    module: 'destiny',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0,
    maxTokens: 24,
    signal,
    settingsOverride: settings,
  });

  const decision = parseJudgeDecision(raw);
  if (decision === 'advance') {
    const advanced = advanceDestinyCursor(plan);
    advanced.lastJudgeFloor = latestFloor;
    advanced.lastJudgeNote = `#${latestFloor} 判定已达成《${current.title}》，自动推进`;
    store.destiny = advanced;
    saveChatStore(store);
    return { status: 'advanced', fromTitle: current.title, plan: advanced };
  }

  plan.lastJudgeFloor = latestFloor;
  plan.lastJudgeNote = `#${latestFloor} 仍在《${current.title}》`;
  store.destiny = plan;
  saveChatStore(store);
  return { status: 'hold', currentTitle: current.title, plan };
}
