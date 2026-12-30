// 天道仪全局常量与默认配置

export const EXT_ID = 'st_tiandao';
export const EXT_NAME = '天道仪';
export const VERSION = '1.0.0';

// 5 个独立扩展提示词注入槽位
export const PROMPT_KEYS = {
  memorySummary: 'tiandao_memory_summary',
  memoryRecall: 'tiandao_memory_recall',
  calendar: 'tiandao_calendar',
  world: 'tiandao_world',
  destiny: 'tiandao_destiny',
};

// 默认注入深度（In-Chat position = 1, role = system = 0）
export const DEFAULT_PROMPT_DEPTHS = {
  memorySummary: 4,
  memoryRecall: 4,
  calendar: 2,
  world: 2,
  destiny: 1,
};

export const IN_CHAT_POSITION = 1;
export const ROLE_SYSTEM = 0;

// 向量索引库信息
export const VECTOR_DB_NAME = 'st_tiandao_vectors';
export const VECTOR_DB_VERSION = 1;
export const VECTOR_STORE_NAME = 'vectors';

// 聊天楼层 extra 挂载键
export const FLOOR_LEAF_KEY = 'td_leaf';
export const FLOOR_CAL_KEY = 'td_cal';

// 天意引导强度档位
export const DESTINY_INTENSITIES = {
  gentle: { label: '柔和', desc: '仅作远景暗线氛围提示，完全随玩家节奏自由发挥。' },
  steady: { label: '稳健', desc: '自然牵引剧情贴近当前阶段目标，不生硬跳跃。' },
  strong: { label: '强力', desc: '积极制造契机、巧合与伏笔，明确推动走向当前阶段。' },
};

// MVU 角色卡级三态模式
export const MVU_CARD_MODES = {
  auto: '自动检测',
  on: '强制开启',
  off: '关闭',
};

// 默认全局配置（用户只需填写 3 组 API 即可开箱使用）
export const DEFAULT_SETTINGS = {
  enabled: true,
  api: {
    // 1. 通用 LLM API（记忆 / 世界 / 天意规划 / 日历兜底 / 神谕问答 / MVU 纠错共用）
    llm: {
      mode: 'direct', // 'direct' | 'profile'
      url: '',
      key: '',
      model: '',
      profileId: '',
      timeoutSec: 90,
      retries: 1,
      temperature: 0.5,
      maxTokens: 4096,
      // 进阶：按模块单独覆写模型名（留空即跟随全局 model）
      modelOverrides: {
        memory: '',
        world: '',
        destiny: '',
        calendar: '',
        oracle: '',
        mvu: '',
      },
    },
    // 2. 向量 Embedding API（语义记忆召回）
    embedding: {
      url: '',
      key: '',
      model: '',
      timeoutSec: 30,
      retries: 1,
    },
    // 3. 重排 Rerank API（留空地址/密钥时自动复用 Embedding 的地址/密钥）
    rerank: {
      url: '',
      key: '',
      model: '',
      timeoutSec: 30,
      retries: 1,
    },
  },
  modules: {
    memory: {
      enabled: true,
      keepRecentFloors: 8,
      compressEvery: 12,
      vectorEnabled: true,
      recallTopK: 16,
      fullTextCount: 3,
      summaryCount: 5,
      rerankThreshold: 0.45,
      embeddingThreshold: 0.35,
      recallTimeoutSec: 12,
      injectDepth: DEFAULT_PROMPT_DEPTHS.memorySummary,
      recallDepth: DEFAULT_PROMPT_DEPTHS.memoryRecall,
    },
    destiny: {
      enabled: true,
      intensity: 'steady', // 'gentle' | 'steady' | 'strong'
      autoAdvance: true,
      injectDepth: DEFAULT_PROMPT_DEPTHS.destiny,
    },
    world: {
      enabled: true,
      evolveEvery: 2,
      injectDepth: DEFAULT_PROMPT_DEPTHS.world,
      injectMaxChars: 3600,
    },
    calendar: {
      enabled: true,
      inlineBar: true,
      llmFallback: true,
      injectDepth: DEFAULT_PROMPT_DEPTHS.calendar,
    },
    oracle: {
      enabled: true,
      recentMessages: 16,
    },
    mvu: {
      enabled: true,
      autoFix: true,
      waitIdleMs: 4000,
      // 按角色卡稳定键存储三态开关：'auto' | 'on' | 'off'
      cardModes: {},
    },
  },
  ui: {
    entryMode: 'fab', // 'fab' | 'bar' | 'both'
    theme: 'auto', // 'auto' | 'dark' | 'light'
    fabPos: null, // { left, top }
  },
};

export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch { /* 降级 JSON */ }
  }
  return JSON.parse(JSON.stringify(value));
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge(target, source) {
  const out = isPlainObject(target) ? { ...target } : {};
  if (!isPlainObject(source)) return out;
  for (const [k, v] of Object.entries(source)) {
    if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = isPlainObject(v) ? deepClone(v) : (Array.isArray(v) ? v.map(deepClone) : v);
    }
  }
  return out;
}

export function genId(prefix = 'td') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function simpleHash(text) {
  const s = String(text || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
