// 宿主 SillyTavern 适配层
// 严禁使用依赖目录深度的多级相对导入来引用酒馆宿主脚本

import { IN_CHAT_POSITION, ROLE_SYSTEM } from '../constants.js';

let _worldInfoModCache = null;
let _scriptModCache = null;
let _mvuApiCache = null;
let _toastHandler = null;

export function registerToastHandler(fn) {
  _toastHandler = typeof fn === 'function' ? fn : null;
}

export function getContext() {
  try {
    return globalThis.SillyTavern?.getContext?.() || null;
  } catch {
    return null;
  }
}

export function getChat() {
  const ctx = getContext();
  return Array.isArray(ctx?.chat) ? ctx.chat : [];
}

export function getChatId() {
  const ctx = getContext();
  if (ctx?.chatId) return String(ctx.chatId);
  if (typeof ctx?.getCurrentChatId === 'function') {
    const id = ctx.getCurrentChatId();
    if (id) return String(id);
  }
  return '';
}

export function getCharacterKey() {
  const ctx = getContext();
  if (!ctx) return '';
  if (ctx.groupId) return `group:${ctx.groupId}`;
  const ch = ctx.characters?.[ctx.characterId];
  if (ch?.avatar) return `char:${ch.avatar}`;
  if (ch?.name) return `name:${ch.name}`;
  if (ctx.name2) return `name:${ctx.name2}`;
  return '';
}

export function getUserName() {
  const ctx = getContext();
  return String(ctx?.name1 || '玩家').trim() || '玩家';
}

export function getCharName() {
  const ctx = getContext();
  const ch = ctx?.characters?.[ctx?.characterId];
  return String(ctx?.name2 || ch?.name || '角色').trim() || '角色';
}

export function getCharacterCardSummary() {
  const ctx = getContext();
  const ch = ctx?.characters?.[ctx?.characterId];
  if (!ch) return '';
  const data = ch.data || ch;
  const parts = [];
  if (ch.name) parts.push(`角色名：${ch.name}`);
  if (data.description) parts.push(`角色设定：${String(data.description).trim().slice(0, 1800)}`);
  if (data.personality) parts.push(`性格摘要：${String(data.personality).trim().slice(0, 600)}`);
  if (data.scenario) parts.push(`场景背景：${String(data.scenario).trim().slice(0, 800)}`);
  if (data.mes_example) parts.push(`对话示例：${String(data.mes_example).trim().slice(0, 500)}`);
  return parts.join('\n');
}

export function saveSettingsDebounced() {
  try {
    const ctx = getContext();
    if (typeof ctx?.saveSettingsDebounced === 'function') {
      ctx.saveSettingsDebounced();
      return true;
    }
    if (typeof globalThis.saveSettingsDebounced === 'function') {
      globalThis.saveSettingsDebounced();
      return true;
    }
  } catch (e) {
    console.warn('[天道仪] 保存全局设置失败', e);
  }
  return false;
}

export function saveMetadata() {
  try {
    const ctx = getContext();
    if (typeof ctx?.saveMetadata === 'function') {
      return ctx.saveMetadata();
    }
    if (typeof globalThis.saveMetadata === 'function') {
      return globalThis.saveMetadata();
    }
  } catch (e) {
    console.warn('[天道仪] 保存聊天元数据失败', e);
  }
  return undefined;
}

export function saveChatConditional() {
  try {
    const ctx = getContext();
    if (typeof ctx?.saveChatConditional === 'function') {
      return ctx.saveChatConditional();
    }
    if (typeof globalThis.saveChatConditional === 'function') {
      return globalThis.saveChatConditional();
    }
    if (typeof ctx?.saveChat === 'function') {
      return ctx.saveChat();
    }
  } catch (e) {
    console.warn('[天道仪] 保存聊天记录失败', e);
  }
  return undefined;
}

export function substituteParams(text) {
  const s = String(text ?? '');
  try {
    const ctx = getContext();
    if (typeof ctx?.substituteParams === 'function') return ctx.substituteParams(s);
  } catch { /* ignore */ }
  return s
    .replace(/\{\{user\}\}/gi, getUserName())
    .replace(/\{\{char\}\}/gi, getCharName());
}

export function setExtensionPrompt(key, content, depth = 2, position = IN_CHAT_POSITION, role = ROLE_SYSTEM) {
  const ctx = getContext();
  const text = String(content || '');
  try {
    if (typeof ctx?.setExtensionPrompt === 'function') {
      ctx.setExtensionPrompt(key, text, position, depth, false, role);
      return true;
    }
    if (typeof globalThis.setExtensionPrompt === 'function') {
      globalThis.setExtensionPrompt(key, text, position, depth, false, role);
      return true;
    }
    if (ctx?.extensionPrompts && typeof ctx.extensionPrompts === 'object' && !Array.isArray(ctx.extensionPrompts)) {
      if (!text) delete ctx.extensionPrompts[key];
      else ctx.extensionPrompts[key] = { value: text, position, depth, role };
      return true;
    }
  } catch (e) {
    console.warn(`[天道仪] 注入槽位 ${key} 写入失败`, e);
  }
  return false;
}

export async function loadWorldInfoModule() {
  if (_worldInfoModCache) return _worldInfoModCache;
  if (typeof globalThis.location?.origin !== 'string' || !globalThis.location.origin.startsWith('http')) {
    return null;
  }
  try {
    _worldInfoModCache = await import('/scripts/world-info.js');
    return _worldInfoModCache;
  } catch {
    return null;
  }
}

export async function loadScriptModule() {
  if (_scriptModCache) return _scriptModCache;
  if (typeof globalThis.location?.origin !== 'string' || !globalThis.location.origin.startsWith('http')) {
    return null;
  }
  try {
    _scriptModCache = await import('/script.js');
    return _scriptModCache;
  } catch {
    return null;
  }
}

// 统一归一化世界书条目标题（兼容部分工具将 comment 存为数组/数字的异常情况）
export function normalizeEntryTitle(comment) {
  const flat = (v, depth) => {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
    if (Array.isArray(v) && depth < 8) {
      return v.map((x) => flat(x, depth + 1)).filter((x) => x.trim()).join(',');
    }
    return '';
  };
  try { return flat(comment, 0).trim(); } catch { return ''; }
}

const MVU_UPDATE_TAG_RE = /\[mvu_update\]/i;

export function isMvuRuleEntry(entry) {
  return !!entry && MVU_UPDATE_TAG_RE.test(normalizeEntryTitle(entry.comment));
}

// 获取当前激活的世界书条目文本（可选择是否剔除 [mvu_update] 机制规则）
export async function getActiveWorldInfoText({ includeMvuRules = false, maxChars = 6000, keywordText = '' } = {}) {
  const mod = await loadWorldInfoModule();
  if (!mod || typeof mod.getSortedEntries !== 'function') return '';
  try {
    const entries = await mod.getSortedEntries();
    if (!Array.isArray(entries) || !entries.length) return '';
    const lowerScan = String(keywordText || '').toLowerCase();
    const lines = [];
    let total = 0;

    for (const e of entries) {
      if (!e || e.disable) continue;
      if (!includeMvuRules && isMvuRuleEntry(e)) continue;

      const isConstant = e.constant === true;
      let matched = isConstant;
      if (!matched && lowerScan && Array.isArray(e.key) && e.key.length) {
        matched = e.key.some((k) => {
          const kw = String(k || '').trim().toLowerCase();
          return kw && lowerScan.includes(kw);
        });
      }
      if (!matched) continue;

      const content = substituteParams(String(e.content || '').trim());
      if (!content) continue;
      const title = normalizeEntryTitle(e.comment);
      const block = title ? `【${title}】\n${content}` : content;
      if (maxChars > 0 && total + block.length > maxChars) {
        const remain = maxChars - total;
        if (remain > 80) lines.push(block.slice(0, remain));
        break;
      }
      lines.push(block);
      total += block.length;
    }
    return lines.join('\n\n');
  } catch (e) {
    console.warn('[天道仪] 读取世界书失败', e);
    return '';
  }
}

export async function getMvuApi(timeoutMs = 3000) {
  if (_mvuApiCache) return _mvuApiCache;
  if (globalThis.Mvu) {
    _mvuApiCache = globalThis.Mvu;
    return _mvuApiCache;
  }
  const th = globalThis.TavernHelper;
  if (th && typeof th.waitGlobalInitialized === 'function') {
    try {
      const api = await Promise.race([
        th.waitGlobalInitialized('Mvu'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
      ]);
      if (api) {
        _mvuApiCache = api;
        return api;
      }
    } catch { /* MVU 未安装或超时 */ }
  }
  return globalThis.Mvu || null;
}

export function resetMvuCache() {
  _mvuApiCache = null;
}

// 刷新指定 AI 楼层的渲染（让前端状态栏及时反映 MVU 修正）
export async function refreshMessageDom(msgIndex) {
  try {
    const mod = await loadScriptModule();
    const ctx = getContext();
    const chat = getChat();
    if (!Number.isInteger(msgIndex) || msgIndex < 0 || msgIndex >= chat.length) return;
    if (typeof mod?.updateMessageBlock === 'function') {
      mod.updateMessageBlock(msgIndex, chat[msgIndex]);
      return;
    }
    if (typeof globalThis.TavernHelper?.refreshOneMessage === 'function') {
      await globalThis.TavernHelper.refreshOneMessage(msgIndex);
      return;
    }
    if (ctx?.eventSource?.emit && ctx?.event_types?.MESSAGE_UPDATED) {
      await ctx.eventSource.emit(ctx.event_types.MESSAGE_UPDATED, msgIndex);
    }
  } catch { /* 静默降级 */ }
}

// 读取酒馆连接配置文件列表（Connection Manager）
export function getConnectionProfiles() {
  const ctx = getContext();
  const list = ctx?.extensionSettings?.connectionManager?.profiles;
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && p.id)
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      mode: String(p.mode || ''),
      api: String(p.api || ''),
      model: String(p.model || ''),
    }));
}

// 通知提示（优先用插件自有带撤销按钮的 Toast，兜底酒馆 toastr）
export function showToast(message, type = 'info', opts = {}) {
  const text = String(message || '');
  if (!text) return null;
  if (_toastHandler) {
    try { return _toastHandler(text, type, opts); } catch { /* 降级 */ }
  }
  const t = globalThis.toastr;
  if (t && typeof t[type] === 'function') {
    return t[type](text, '天道仪', { timeOut: opts.timeoutMs ?? 4500 });
  }
  if (type === 'error') console.error('[天道仪]', text);
  else console.log('[天道仪]', text);
  return null;
}

export function buildRecentChatText(chat, count = 12, { maxPerMsg = 1500, includeIndices = false } = {}) {
  const list = Array.isArray(chat) ? chat : [];
  if (!list.length) return '';
  const start = Math.max(0, list.length - Math.max(1, count));
  const out = [];
  for (let i = start; i < list.length; i++) {
    const m = list[i];
    if (!m || m.is_system) continue;
    const role = m.is_user ? getUserName() : getCharName();
    let body = String(m.mes || '').trim();
    // 剔除思考标签与更新块，避免干扰常规上下文
    body = body
      .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
      .replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '')
      .trim();
    if (!body) continue;
    if (body.length > maxPerMsg) body = body.slice(0, maxPerMsg) + '……';
    out.push(`${includeIndices ? `[#${i}] ` : ''}${role}：${body}`);
  }
  return out.join('\n\n');
}

export function isRealAiMessage(msg) {
  return !!msg && !msg.is_user && !msg.is_system && String(msg.mes || '').trim().length > 0;
}

export function getLatestAiFloor(chat) {
  const list = Array.isArray(chat) ? chat : [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (isRealAiMessage(list[i])) return i;
  }
  return -1;
}

export function extractJsonFromText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  // 1. 直接解析
  try { return JSON.parse(raw); } catch { /* 继续 */ }
  // 2. 提取 ```json ... ``` 代码块
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch { /* 继续 */ }
  }
  // 3. 提取最外层 {...} 或 [...]
  const firstBrace = raw.indexOf('{');
  const firstBracket = raw.indexOf('[');
  const tryRange = (openChar, closeChar, startIdx) => {
    if (startIdx < 0) return null;
    const endIdx = raw.lastIndexOf(closeChar);
    if (endIdx <= startIdx) return null;
    try { return JSON.parse(raw.slice(startIdx, endIdx + 1)); } catch { return null; }
  };
  if (firstBrace >= 0 && (firstBracket < 0 || firstBrace < firstBracket)) {
    return tryRange('{', '}', firstBrace) || tryRange('[', ']', firstBracket);
  }
  return tryRange('[', ']', firstBracket) || tryRange('{', '}', firstBrace);
}

export function safeStr(v, maxLen = 0) {
  const s = String(v ?? '').trim();
  return maxLen > 0 && s.length > maxLen ? s.slice(0, maxLen) : s;
}
