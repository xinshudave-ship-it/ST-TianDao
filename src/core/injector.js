// 统一 5 槽位注入编排器（支持总开关、分模块开关、重 roll 存档点切换）

import { PROMPT_KEYS } from '../constants.js';
import { getChat, setExtensionPrompt } from './host.js';
import { getSettings } from './settings.js';
import { getChatStore } from './storage.js';
import { buildMemorySummaryPrompt } from '../modules/memory/engine.js';
import { buildCalendarInjectionText } from '../modules/calendar/engine.js';
import { buildWorldInjectionText } from '../modules/world/inject.js';
import { buildDestinyInjectionText } from '../modules/destiny/schema.js';

export function clearAllInjections() {
  for (const key of Object.values(PROMPT_KEYS)) {
    setExtensionPrompt(key, '', 2);
  }
}

export function setVectorRecallInjection(text, settingsOverride = null) {
  const s = settingsOverride || getSettings();
  const depth = Number(s?.modules?.memory?.recallDepth) || 4;
  if (!s?.enabled || !s?.modules?.memory?.enabled || !s?.modules?.memory?.vectorEnabled) {
    setExtensionPrompt(PROMPT_KEYS.memoryRecall, '', depth);
    return;
  }
  setExtensionPrompt(PROMPT_KEYS.memoryRecall, String(text || ''), depth);
}

// 刷新 4 个静态注入槽位：memorySummary / calendar / world / destiny
export function refreshStaticInjections({ isReroll = false, storeOverride = null, settingsOverride = null } = {}) {
  const s = settingsOverride || getSettings();
  if (!s?.enabled) {
    clearAllInjections();
    return { activeWorldScope: 'none', slots: {} };
  }

  const chat = getChat();
  const store = storeOverride || getChatStore();
  const chatLayer = Math.max(-1, chat.length - 1);
  const slots = {};

  // 1. 记忆常驻摘要槽
  if (s.modules?.memory?.enabled) {
    const text = buildMemorySummaryPrompt(store, chat);
    const depth = Number(s.modules.memory.injectDepth) || 4;
    setExtensionPrompt(PROMPT_KEYS.memorySummary, text, depth);
    slots.memorySummary = text.length;
  } else {
    setExtensionPrompt(PROMPT_KEYS.memorySummary, '', 4);
    slots.memorySummary = 0;
  }

  // 2. 日历与近期日程槽
  if (s.modules?.calendar?.enabled) {
    const text = buildCalendarInjectionText(store);
    const depth = Number(s.modules.calendar.injectDepth) || 2;
    setExtensionPrompt(PROMPT_KEYS.calendar, text, depth);
    slots.calendar = text.length;
  } else {
    setExtensionPrompt(PROMPT_KEYS.calendar, '', 2);
    slots.calendar = 0;
  }

  // 3. 世界局势与暗线槽（重 roll 或回删至旧楼层时自动切回 checkpoint 存档点）
  let activeWorldScope = 'state';
  if (s.modules?.world?.enabled) {
    const worldLayer = Number.isFinite(Number(store.world?.chatLayer)) ? Number(store.world.chatLayer) : -1;
    const needCheckpoint = isReroll || (worldLayer >= 0 && chatLayer >= 0 && chatLayer < worldLayer);
    const depth = Number(s.modules.world.injectDepth) || 2;
    const maxChars = Number(s.modules.world.injectMaxChars) || 3600;

    if (needCheckpoint) {
      activeWorldScope = store.worldCheckpoint ? 'checkpoint' : 'empty_checkpoint';
      const text = store.worldCheckpoint
        ? buildWorldInjectionText(store.worldCheckpoint, { maxChars })
        : '';
      setExtensionPrompt(PROMPT_KEYS.world, text, depth);
      slots.world = text.length;
    } else {
      const text = buildWorldInjectionText(store.world, { maxChars });
      setExtensionPrompt(PROMPT_KEYS.world, text, depth);
      slots.world = text.length;
    }
  } else {
    setExtensionPrompt(PROMPT_KEYS.world, '', 2);
    slots.world = 0;
    activeWorldScope = 'disabled';
  }

  // 4. 天意 · 剧情规划槽
  if (s.modules?.destiny?.enabled) {
    const text = buildDestinyInjectionText(store.destiny, s.modules.destiny.intensity || 'steady');
    const depth = Number(s.modules.destiny.injectDepth) || 1;
    setExtensionPrompt(PROMPT_KEYS.destiny, text, depth);
    slots.destiny = text.length;
  } else {
    setExtensionPrompt(PROMPT_KEYS.destiny, '', 1);
    slots.destiny = 0;
  }

  return { activeWorldScope, slots };
}
