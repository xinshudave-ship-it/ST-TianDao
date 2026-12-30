import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeOpenAIBase,
  isGeminiEndpoint,
  resolveVectorEndpoint,
  buildEmbeddingRequest,
  buildRerankBatches,
  estimateTokens,
} from '../src/api/gateway.js';

import {
  __setMemoryVectorAdapter,
  cosineSimilarity,
  putVectorRecord,
  recallMemories,
} from '../src/modules/memory/vector.js';

import {
  parseDestinyDraft,
  advanceDestinyCursor,
  toggleDestinyLock,
  reorderDestinyBeats,
  buildDestinyInjectionText,
} from '../src/modules/destiny/schema.js';
import { parseJudgeDecision } from '../src/modules/destiny/engine.js';

import { applyWorldDelta } from '../src/modules/world/schema.js';
import { buildWorldInjectionText } from '../src/modules/world/inject.js';

import {
  extractDateByRegex,
  daysUntilEvent,
  getUpcomingEvents,
  formatCalendarDate,
} from '../src/modules/calendar/schema.js';

import { normalizeEntryTitle } from '../src/core/host.js';
import {
  detectCardHasMvu,
  shouldRunMvuForCurrentCard,
} from '../src/modules/mvu/detect.js';
import {
  redactStatForPrompt,
  guardPatchAgainstRedacted,
  extractSinglePatchBlock,
  computeDataDiff,
} from '../src/modules/mvu/guard.js';

import { __resetSettingsForTest } from '../src/core/settings.js';
import { PROMPT_KEYS, DEFAULT_SETTINGS, deepClone } from '../src/constants.js';
import { refreshStaticInjections } from '../src/core/injector.js';

// ===== 1. 三 API 网关测试 =====
test('normalizeOpenAIBase 保留自定义版本段且正确剥离动作后缀', () => {
  assert.equal(normalizeOpenAIBase('https://api.example.com'), 'https://api.example.com/v1');
  assert.equal(normalizeOpenAIBase('https://api.example.com/'), 'https://api.example.com/v1');
  assert.equal(normalizeOpenAIBase('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1');
  assert.equal(normalizeOpenAIBase('https://ark.cn-beijing.volces.com/api/v3'), 'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(normalizeOpenAIBase('https://ark.cn-beijing.volces.com/api/coding/v3/'), 'https://ark.cn-beijing.volces.com/api/coding/v3');
  assert.equal(normalizeOpenAIBase('https://api.siliconflow.cn/v1/embeddings'), 'https://api.siliconflow.cn/v1');
  assert.equal(normalizeOpenAIBase('https://api.siliconflow.cn/v1/rerank'), 'https://api.siliconflow.cn/v1');
});

test('Gemini 向量端点判断与请求构造', () => {
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com', 'text-embedding-004'), true);
  assert.equal(isGeminiEndpoint('https://api.siliconflow.cn/v1', 'BAAI/bge-m3'), false);

  const req = buildEmbeddingRequest(
    { url: 'https://generativelanguage.googleapis.com', key: 'TESTKEY', model: 'text-embedding-004' },
    ['你好世界'],
  );
  assert.match(req.endpoint, /v1beta\/models\/text-embedding-004:batchEmbedContents\?key=TESTKEY$/);
  const parsed = req.parse({ embeddings: [{ values: [0.1, 0.2] }] });
  assert.deepEqual(parsed, [[0.1, 0.2]]);
});

test('Rerank 留空地址/Key 时自动复用 Embedding 配置', () => {
  const settings = deepClone(DEFAULT_SETTINGS);
  settings.api.embedding = { url: 'https://api.siliconflow.cn/v1', key: 'sk-emb', model: 'BAAI/bge-m3', timeoutSec: 30, retries: 1 };
  settings.api.rerank = { url: '', key: '', model: 'BAAI/bge-reranker-v2-m3', timeoutSec: 30, retries: 1 };
  const ep = resolveVectorEndpoint('rerank', settings);
  assert.equal(ep.url, 'https://api.siliconflow.cn/v1');
  assert.equal(ep.key, 'sk-emb');
  assert.equal(ep.model, 'BAAI/bge-reranker-v2-m3');
  assert.equal(ep.reusedFromEmbedding, true);
});

test('Rerank token 分批与超长单条安全截断', () => {
  assert.ok(estimateTokens('测试中文内容') > 6);
  const longDocA = '雨夜中的秘密约定。'.repeat(2500);
  const longDocB = '旧档案室里的真相。'.repeat(2500);
  const batches = buildRerankBatches('秘密约定', [longDocA, longDocB, '短文本C'], 4096);
  assert.ok(batches.length >= 2);
  const allIdx = batches.flatMap((b) => b.indices).sort((a, b) => a - b);
  assert.deepEqual(allIdx, [0, 1, 2]);
  // 超长单条应已被安全截断
  const firstDocInBatch = batches[0].documents[0];
  assert.ok(firstDocInBatch.length < longDocA.length);
});

// ===== 2. 向量余弦相似度与两段式召回分流 =====
test('向量两段式召回：窗口去重 + Rerank 分档 + 精排失败降级', async () => {
  __setMemoryVectorAdapter(true);
  const scope = 'chat_test_1';
  await putVectorRecord({ scope, leafId: 'L1', floor: 1, timeLabel: '5月1日', summary: '林晚把旧铜钥匙交给了主角', rawSnippet: '林晚在雨夜里把旧铜钥匙塞进主角手心。', vector: [1, 0, 0] });
  await putVectorRecord({ scope, leafId: 'L2', floor: 3, timeLabel: '5月2日', summary: '主角在档案室发现暗格', rawSnippet: '档案室第三排书架后藏着暗格。', vector: [0.8, 0.6, 0] });
  await putVectorRecord({ scope, leafId: 'L3', floor: 10, timeLabel: '5月8日', summary: '刚发生的近期对话', rawSnippet: '刚发生的窗口内内容。', vector: [0.99, 0.1, 0] });

  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-6);

  const chat = Array.from({ length: 12 }, (_, i) => ({
    is_user: i % 2 === 0,
    mes: `第${i}楼`,
    extra: i === 10 ? { td_leaf: { id: 'L3', summary: '近期' } } : {},
  }));
  const settings = deepClone(DEFAULT_SETTINGS);
  settings.modules.memory.keepRecentFloors = 3; // 排除 L3
  settings.modules.memory.fullTextCount = 1;
  settings.modules.memory.summaryCount = 2;
  settings.modules.memory.rerankThreshold = 0.5;
  settings.modules.memory.embeddingThreshold = 0.4;

  const mockEmbed = async () => [Float32Array.from([1, 0, 0])];
  const mockRerank = async () => [{ index: 0, score: 0.92 }, { index: 1, score: 0.3 }];

  const res = await recallMemories({
    scope,
    chat,
    queryText: '旧铜钥匙在哪里',
    settings,
    embedFn: mockEmbed,
    rerankFn: mockRerank,
    useCache: false,
  });
  assert.equal(res.usedRerank, true);
  assert.equal(res.fullHits.length, 1);
  assert.equal(res.fullHits[0].rec.leafId, 'L1');
  assert.equal(res.summaryHits.length, 1);
  assert.equal(res.summaryHits[0].rec.leafId, 'L2');
  assert.match(res.injectedText, /旧铜钥匙塞进主角手心/);
  assert.doesNotMatch(res.injectedText, /刚发生的窗口内内容/);

  // 测试 Rerank 抛错时静默降级为纯 Embedding 序
  const fallbackRes = await recallMemories({
    scope,
    chat,
    queryText: '旧铜钥匙在哪里',
    settings,
    embedFn: mockEmbed,
    rerankFn: async () => { throw new Error('Rerank 502'); },
    useCache: false,
  });
  assert.equal(fallbackRes.usedRerank, false);
  assert.equal(fallbackRes.fullHits.length, 0);
  assert.equal(fallbackRes.summaryHits.length, 2);
});

// ===== 3. 天意规划解析、状态操作与潜伏注入 =====
test('天意规划兼容 JSON 标签和构画 Beat 格式解析', () => {
  const fromJson = parseDestinyDraft(`<destiny_plan>{"title":"秋祭风云","premise":"潜伏调查","tone":"悬疑偏暖","beats":[{"title":"初入学院","direction":"熟悉环境","milestone":"结识线索人"},{"title":"暗流浮现","direction":"发现假账"}]}</destiny_plan>`);
  assert.equal(fromJson.title, '秋祭风云');
  assert.equal(fromJson.beats.length, 2);
  assert.equal(fromJson.beats[0].status, 'active');

  const fromOutline = parseDestinyDraft(`<outline_widget>
Beat: 初夏|偶遇故人|感情|主线|交换联系方式
Scene: 雨夜咖啡馆再次重逢
Subtext: 久别之后的第一句问候
</outline_widget>`);
  assert.equal(fromOutline.beats.length, 1);
  assert.equal(fromOutline.beats[0].title, '偶遇故人');
  assert.match(fromOutline.beats[0].direction, /雨夜咖啡馆/);

  const adv = advanceDestinyCursor(fromJson);
  assert.equal(adv.cursor, 1);
  assert.equal(adv.beats[0].status, 'done');
  assert.equal(adv.beats[1].status, 'active');

  const locked = toggleDestinyLock(adv);
  assert.equal(locked.locked, true);

  const reordered = reorderDestinyBeats(fromJson, 1, 0);
  assert.equal(reordered.beats[0].title, '暗流浮现');
  assert.equal(reordered.cursor, 1); // 仍指向原 active 节点“初入学院”

  const gentleTxt = buildDestinyInjectionText(fromJson, 'gentle');
  const strongTxt = buildDestinyInjectionText(fromJson, 'strong');
  assert.match(gentleTxt, /遥远的潜在走向/);
  assert.match(strongTxt, /主动扮演命运的推手/);
  assert.match(strongTxt, /严禁在正文中提及或点破/);

  assert.equal(parseJudgeDecision('推进'), 'advance');
  assert.equal(parseJudgeDecision('未推进'), 'hold');
});

// ===== 4. 世界状态合并与人话判词注入 =====
test('世界增量合并不重开已终局事件，且注入含人话判词', () => {
  const s1 = applyWorldDelta(null, {
    worldDigest: '城门戒严，流言四起',
    eventsUpsert: [{ name: '城西旧案', visibility: 'dark', type: 'conflict', level: 3, stage: '已爆发', detail: '账册失窃' }],
    factionsUpsert: [{ name: '巡防司', status: '倾轧', relation: '冷淡', currentGoal: '封锁消息' }],
    reputation: { authority: '声名狼藉', common: '默默无闻' },
    economy: { climate: '动荡', signals: [{ summary: '粮价上涨', scope: '全城' }] },
  }, { chatLayer: 5 });
  assert.equal(s1.round, 1);
  assert.equal(s1.events[0].stage, '已爆发');

  // 尝试把已爆发事件退回萌芽，应被拦截
  const s2 = applyWorldDelta(s1, {
    eventsUpsert: [{ name: '城西旧案', type: 'conflict', stage: '萌芽' }],
  }, { chatLayer: 7, incrementRound: false });
  assert.equal(s2.round, 1);
  assert.equal(s2.events[0].stage, '已爆发');

  const inj = buildWorldInjectionText(s2);
  assert.match(inj, /\[暗线·冲突 Lv\.3\] 城西旧案/);
  assert.match(inj, /内部分歧明显/);
  assert.match(inj, /评价明显负面/);
  assert.match(inj, /粮价上涨/);
});

// ===== 5. 日历正则抽取与倒计时 =====
test('日历正则时间抽取与日程倒计时计算', () => {
  const snap = extractDateByRegex('2026年5月14日 星期四 下午 地点：旧书店 天气：细雨');
  assert.equal(snap.year, 2026);
  assert.equal(snap.month, 5);
  assert.equal(snap.day, 14);
  assert.equal(snap.weekday, '周四');
  assert.equal(snap.period, '下午');
  assert.equal(snap.weather, '细雨');
  assert.equal(snap.location, '旧书店');
  assert.equal(formatCalendarDate(snap), '2026年5月14日');

  const events = [
    { id: 'e1', name: '秋祭', month: 5, day: 14, days: 1 },
    { id: 'e2', name: '考试', month: 5, day: 20, days: 2 },
    { id: 'e3', name: '新年', month: 1, day: 1, days: 1 },
  ];
  assert.equal(daysUntilEvent(events[0], snap), 0);
  assert.equal(daysUntilEvent(events[1], snap), 6);
  const upcoming = getUpcomingEvents(events, snap);
  assert.equal(upcoming[0].name, '秋祭');
  assert.equal(upcoming[1].name, '考试');
});

// ===== 6. MVU 智能识别、三态开关、图片守卫与 diff =====
test('数组型世界书 comment 归一化与三态 MVU 闸门', () => {
  assert.equal(normalizeEntryTitle(['[mvu_update]', '核心规则']), '[mvu_update],核心规则');
  assert.equal(normalizeEntryTitle('普通标题'), '普通标题');

  const noVarCard = detectCardHasMvu({ mvuApi: { getMvuData: () => null }, mvuData: null, chat: [{ mes: '纯日常对话' }], mvuRules: [] });
  assert.equal(noVarCard.hasMvu, false);

  const settings = deepClone(DEFAULT_SETTINGS);
  assert.equal(shouldRunMvuForCurrentCard(settings, 'char:normal.png', noVarCard).run, false);

  // 强制开启则执行
  settings.modules.mvu.cardModes['char:normal.png'] = 'on';
  assert.equal(shouldRunMvuForCurrentCard(settings, 'char:normal.png', noVarCard).run, true);

  // 有变量卡在 auto 模式下执行，在 off 模式下关闭
  const varCard = detectCardHasMvu({ mvuApi: { getMvuData: () => ({}) }, mvuData: { stat_data: { hp: 100 } }, chat: [], mvuRules: [] });
  settings.modules.mvu.cardModes['char:rpg.png'] = 'off';
  assert.equal(shouldRunMvuForCurrentCard(settings, 'char:rpg.png', varCard).run, false);
  delete settings.modules.mvu.cardModes['char:rpg.png'];
  assert.equal(shouldRunMvuForCurrentCard(settings, 'char:rpg.png', varCard).run, true);
});

test('MVU Base64 图片省略、写回守卫、双区块拒绝与 diff', () => {
  const bigB64 = 'A'.repeat(400);
  const stat = { name: '主角', hp: 80, avatar: `data:image/png;base64,${bigB64}` };
  const { stat: red, redactedPaths } = redactStatForPrompt(stat);
  assert.match(red.avatar, /⟦图片已省略/);
  assert.deepEqual(redactedPaths, ['/avatar']);

  assert.equal(guardPatchAgainstRedacted('<UpdateVariable><JSONPatch>[{"op":"replace","path":"/avatar","value":"x"}]</JSONPatch></UpdateVariable>', redactedPaths).ok, false);
  assert.equal(guardPatchAgainstRedacted('<UpdateVariable><JSONPatch>[{"op":"replace","path":"/hp","value":90}]</JSONPatch></UpdateVariable>', redactedPaths).ok, true);
  assert.equal(extractSinglePatchBlock('<UpdateVariable>a</UpdateVariable><UpdateVariable>b</UpdateVariable>').ok, false);

  const diffs = computeDataDiff({ hp: 80, mp: 10 }, { hp: 90, mp: 10 });
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].path, '/hp');
  assert.equal(diffs[0].after, 90);
});

// ===== 7. 宿主 Mock 完整加载 index.js 与事件/重 roll 端到端校验 =====
test('Mock SillyTavern 完整启动 index.js，验证拦截器、dryRun 跳过与 swipe 切换 checkpoint', async () => {
  const prompts = {};
  const listeners = {};
  const mockCtx = {
    name1: '林渊',
    name2: '苏晚',
    chatId: 'mock_chat_1',
    characterId: 0,
    characters: [{ name: '苏晚', avatar: 'suwan.png', data: { description: '温柔克制的学姐' } }],
    extensionSettings: {},
    chatMetadata: {
      st_tiandao: {
        version: 1,
        world: { round: 2, chatLayer: 3, worldDigest: '当前最新世界状态', events: [], factions: [], winds: [], reputation: {}, economy: {}, secretFlows: [] },
        worldCheckpoint: { round: 1, chatLayer: 1, worldDigest: '旧存档点世界状态', events: [], factions: [], winds: [], reputation: {}, economy: {}, secretFlows: [] },
        destiny: { title: '青春物语', premise: '从陌生到信任', tone: '轻暖', beats: [{ id: 'b1', title: '初次合租', direction: '适应彼此生活', milestone: '达成公约', status: 'active' }], cursor: 0, locked: false },
        calendar: { config: { mode: 'gregorian' }, current: { year: 2026, month: 5, day: 14, weekday: '周四', period: '夜晚', weather: '晴', location: '阳台' }, events: [] },
      },
    },
    chat: [
      { is_user: true, mes: '你好' },
      { is_user: false, mes: '你好，请多指教。' },
      { is_user: true, mes: '今晚风挺大' },
      { is_user: false, mes: '是啊，快进来坐。' },
    ],
    event_types: {
      GENERATION_STARTED: 'generation_started',
      GENERATION_ENDED: 'generation_ended',
      MESSAGE_SWIPED: 'message_swiped',
      CHAT_LOADED: 'chat_loaded',
      CHAT_CHANGED: 'chat_id_changed',
    },
    eventSource: {
      on(evt, fn) {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(fn);
      },
    },
    saveSettingsDebounced() {},
    saveMetadata() {},
    saveChatConditional() {},
    setExtensionPrompt(key, val, pos, depth, _scan, role) {
      prompts[key] = { val, pos, depth, role };
    },
  };

  globalThis.SillyTavern = { getContext: () => mockCtx };
  __resetSettingsForTest();

  // 导入入口（会挂载 tiandao_generateInterceptor 与 STTianDao）
  await import('../index.js');

  assert.equal(typeof globalThis.tiandao_generateInterceptor, 'function');
  assert.ok(globalThis.STTianDao);
  assert.equal(globalThis.STTianDao.version, '1.0.0');

  // 验证初始化已注入世界当前态 + 天意规划 + 日历
  assert.match(prompts[PROMPT_KEYS.world].val, /当前最新世界状态/);
  assert.match(prompts[PROMPT_KEYS.destiny].val, /初次合租/);
  assert.match(prompts[PROMPT_KEYS.calendar].val, /2026年5月14日/);

  // 触发 dryRun 预热生成，世界槽应保持原值不被误切 checkpoint
  for (const fn of listeners.generation_started || []) fn('swipe', {}, true);
  assert.match(prompts[PROMPT_KEYS.world].val, /当前最新世界状态/);

  // 触发真实 swipe，世界槽必须切回 checkpoint 存档点
  for (const fn of listeners.generation_started || []) fn('swipe', {}, false);
  assert.match(prompts[PROMPT_KEYS.world].val, /旧存档点世界状态/);

  // 恢复正常生成
  const res = refreshStaticInjections({ isReroll: false });
  assert.equal(res.activeWorldScope, 'state');
  assert.match(prompts[PROMPT_KEYS.world].val, /当前最新世界状态/);

  // 调用 generate_interceptor（未配置 Embedding 时不应抛错，并清空召回槽）
  await globalThis.tiandao_generateInterceptor(mockCtx.chat, 8000, () => {}, 'normal');
  assert.equal(prompts[PROMPT_KEYS.memoryRecall].val, '');
});
