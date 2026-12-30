// MVU 变量卡智能识别与按卡三态闸门（保证无变量卡在 auto 模式下 0 API 消耗）

import { isMvuRuleEntry, loadWorldInfoModule, normalizeEntryTitle, substituteParams } from '../../core/host.js';
import { getCardMvuMode } from '../../core/settings.js';

export function extractStatDataFromMvu(mvuData) {
  if (!mvuData || typeof mvuData !== 'object') return null;
  if (mvuData.stat_data && typeof mvuData.stat_data === 'object') return mvuData.stat_data;
  // 少数退化卡片直接摊平在顶层；排除纯元信息键
  const keys = Object.keys(mvuData).filter((k) => !['schema', 'delta_data', 'display_data'].includes(k));
  return keys.length > 0 ? mvuData : null;
}

// 收集当前活跃世界书中所有启用的常驻 [mvu_update] 规则条目
export async function collectMvuUpdateRules() {
  const mod = await loadWorldInfoModule();
  if (!mod || typeof mod.getSortedEntries !== 'function' || typeof mod.loadWorldInfo !== 'function') {
    return [];
  }
  let names = [];
  try {
    const sorted = await mod.getSortedEntries();
    names = [...new Set((sorted || []).map((e) => e && e.world).filter(Boolean))];
  } catch {
    return [];
  }

  const collected = [];
  for (const name of names) {
    let book;
    try { book = await mod.loadWorldInfo(name); } catch { continue; }
    const entries = book?.entries ? Object.values(book.entries) : [];
    for (const e of entries) {
      if (!e || e.disable || e.constant !== true) continue;
      if (!isMvuRuleEntry(e)) continue;
      const content = substituteParams(String(e.content || '').trim());
      if (!content) continue;
      if (collected.some((c) => c.content === content)) continue;
      collected.push({
        order: Number(e.order) || 0,
        title: normalizeEntryTitle(e.comment),
        content,
      });
    }
  }
  collected.sort((a, b) => a.order - b.order);
  return collected.map((c) => (c.title ? `【${c.title}】\n${c.content}` : c.content));
}

// 综合探测当前角色卡/聊天是否带 MVU 变量
export function detectCardHasMvu({ mvuApi = null, mvuData = null, chat = [], mvuRules = [] } = {}) {
  const stat = extractStatDataFromMvu(mvuData);
  const hasStat = !!stat && typeof stat === 'object' && Object.keys(stat).length > 0;
  const hasRules = Array.isArray(mvuRules) && mvuRules.length > 0;
  const list = Array.isArray(chat) ? chat : [];
  const hasUpdateTag = list.slice(-6).some((m) => /<UpdateVariable>[\s\S]*?<\/UpdateVariable>/i.test(String(m?.mes || '')));

  const reasons = [];
  if (hasStat) reasons.push('存在 stat_data 状态');
  if (hasRules) reasons.push(`存在 ${mvuRules.length} 条 [mvu_update] 规则`);
  if (hasUpdateTag) reasons.push('近期回复含 <UpdateVariable>');

  return {
    apiAvailable: !!mvuApi && typeof mvuApi.getMvuData === 'function',
    hasStat,
    hasRules,
    hasUpdateTag,
    hasMvu: hasStat || hasRules || hasUpdateTag,
    reasons,
  };
}

// 三态决策：off -> 跳过；on -> 只要装了 MVU API 就跑；auto -> 检测到变量才跑
export function shouldRunMvuForCurrentCard(settings, charKey, detection) {
  if (!settings?.enabled || !settings?.modules?.mvu?.enabled) {
    return { run: false, mode: 'disabled', reason: 'MVU 检查模块已全局关闭' };
  }
  const mode = getCardMvuMode(charKey, settings);
  if (mode === 'off') {
    return { run: false, mode, reason: '已为当前角色卡手动关闭 MVU 检查' };
  }
  if (!detection?.apiAvailable) {
    return { run: false, mode, reason: '未检测到 MVU (MagVarUpdate) 插件接口' };
  }
  if (mode === 'on') {
    return { run: true, mode, reason: '当前角色卡已强制开启 MVU 检查' };
  }
  // auto 模式：无变量卡直接静默跳过，零 API 消耗
  if (!detection.hasMvu) {
    return { run: false, mode: 'auto', reason: '自动检测未发现变量（已跳过，零 API 消耗）' };
  }
  return { run: true, mode: 'auto', reason: `自动检测到变量（${detection.reasons.join('、')}）` };
}
