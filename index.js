// 天道仪 · 叙事中枢 (ST-TianDao) 主入口
// 整合：天意剧情规划 + 长期记忆与向量/重排召回 + 世界动态暗线 + 故事日历与正文时间条 + 戏外神谕问答 + MVU 变量自动纠错

import { EXT_ID, VERSION } from './src/constants.js';
import { getContext } from './src/core/host.js';
import { getSettings, hydrateSettings } from './src/core/settings.js';
import { getChatStore } from './src/core/storage.js';
import { refreshStaticInjections } from './src/core/injector.js';
import {
  abortCurrentPipeline,
  bindLifecycleEvents,
  getRuntimeStatus,
  handleGenerateInterceptor,
  runPostReplyPipeline,
} from './src/core/lifecycle.js';
import { startInlineCalendarObserver } from './src/modules/calendar/inline.js';
import { mountPanelUI, openPanel, closePanel, togglePanel } from './src/ui/panel.js';

// 立即暴露拦截器名称，确保酒馆启动时即可识别
globalThis.tiandao_generateInterceptor = handleGenerateInterceptor;

function boot() {
  if (globalThis.__ST_TIANDAO_BOOTED__) return;
  globalThis.__ST_TIANDAO_BOOTED__ = true;

  hydrateSettings();
  bindLifecycleEvents();

  if (typeof document !== 'undefined') {
    const mountAll = () => {
      try { mountPanelUI(); } catch (e) { console.warn('[天道仪] 主面板挂载失败', e); }
      try {
        startInlineCalendarObserver((floorIdx) => {
          openPanel('calendar', { targetFloor: floorIdx });
        });
      } catch (e) { console.warn('[天道仪] 内联日历条启动失败', e); }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountAll, { once: true });
    } else {
      mountAll();
    }
  }

  // 对外暴露简洁调试与协作接口
  globalThis.STTianDao = {
    id: EXT_ID,
    version: VERSION,
    getSettings,
    getChatStore,
    getRuntimeStatus,
    refreshInjections: refreshStaticInjections,
    runPipeline: runPostReplyPipeline,
    abort: abortCurrentPipeline,
    openPanel,
    closePanel,
    togglePanel,
  };

  const ctx = getContext();
  console.log(`[天道仪] v${VERSION} 已就绪${ctx ? '' : '（当前未检测到酒馆宿主，处于独立模式）'}`);
}

boot();
