// 全局设置管理（extension_settings.st_tiandao，带 hydrated 守门）

import { DEFAULT_SETTINGS, EXT_ID, deepClone, deepMerge, isPlainObject } from '../constants.js';
import { getContext, saveSettingsDebounced } from './host.js';

let _settings = deepClone(DEFAULT_SETTINGS);
let _hydrated = false;
const _listeners = new Set();

function notifyListeners() {
  for (const fn of _listeners) {
    try { fn(_settings); } catch (e) { console.warn('[天道仪] 设置变更监听出错', e); }
  }
}

export function onSettingsChange(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

export function isSettingsHydrated() {
  return _hydrated;
}

// 启动时从酒馆 extensionSettings 载入真实配置；载入前绝不反向覆写服务端
export function hydrateSettings() {
  const ctx = getContext();
  if (!ctx) {
    _hydrated = true;
    return _settings;
  }
  if (!ctx.extensionSettings || typeof ctx.extensionSettings !== 'object') {
    ctx.extensionSettings = {};
  }
  const saved = ctx.extensionSettings[EXT_ID];
  if (isPlainObject(saved)) {
    _settings = deepMerge(DEFAULT_SETTINGS, saved);
  } else {
    _settings = deepClone(DEFAULT_SETTINGS);
  }
  ctx.extensionSettings[EXT_ID] = _settings;
  _hydrated = true;
  notifyListeners();
  return _settings;
}

export function getSettings() {
  if (!_hydrated) {
    const ctx = getContext();
    if (ctx?.extensionSettings?.[EXT_ID]) {
      return deepMerge(DEFAULT_SETTINGS, ctx.extensionSettings[EXT_ID]);
    }
  }
  return _settings;
}

export function persistSettings() {
  if (!_hydrated) return;
  const ctx = getContext();
  if (ctx) {
    if (!ctx.extensionSettings || typeof ctx.extensionSettings !== 'object') {
      ctx.extensionSettings = {};
    }
    ctx.extensionSettings[EXT_ID] = _settings;
    saveSettingsDebounced();
  }
  notifyListeners();
}

export function updateSettings(patchOrFn) {
  if (typeof patchOrFn === 'function') {
    const next = patchOrFn(deepClone(_settings));
    if (isPlainObject(next)) _settings = deepMerge(DEFAULT_SETTINGS, next);
  } else if (isPlainObject(patchOrFn)) {
    _settings = deepMerge(_settings, patchOrFn);
  }
  persistSettings();
  return _settings;
}

export function getCardMvuMode(charKey, settings = null) {
  const s = settings || getSettings();
  if (!charKey) return 'auto';
  const mode = s?.modules?.mvu?.cardModes?.[charKey];
  return (mode === 'on' || mode === 'off' || mode === 'auto') ? mode : 'auto';
}

export function setCardMvuMode(charKey, mode) {
  if (!charKey) return getSettings();
  const valid = (mode === 'on' || mode === 'off' || mode === 'auto') ? mode : 'auto';
  return updateSettings((draft) => {
    if (!draft.modules.mvu.cardModes) draft.modules.mvu.cardModes = {};
    if (valid === 'auto') delete draft.modules.mvu.cardModes[charKey];
    else draft.modules.mvu.cardModes[charKey] = valid;
    return draft;
  });
}

export function exportSettingsJson() {
  return JSON.stringify(getSettings(), null, 2);
}

export function importSettingsJson(jsonText) {
  const parsed = JSON.parse(String(jsonText || '{}'));
  if (!isPlainObject(parsed)) throw new Error('配置格式必须是 JSON 对象');
  _settings = deepMerge(DEFAULT_SETTINGS, parsed);
  persistSettings();
  return _settings;
}

// 供测试重置内存态
export function __resetSettingsForTest(custom) {
  _settings = custom ? deepMerge(DEFAULT_SETTINGS, custom) : deepClone(DEFAULT_SETTINGS);
  _hydrated = true;
}
