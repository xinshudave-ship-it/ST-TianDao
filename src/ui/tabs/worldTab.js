// 🌍 世界与暗线页签：整体态势、明暗事件链、势力关系、声誉/经济、风声与暗流、推进/重推按钮

import { getActiveWorldInfoText, getChat, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { getSettings } from '../../core/settings.js';
import { getChatStore } from '../../core/storage.js';
import { buildCalendarInjectionText } from '../../modules/calendar/engine.js';
import { buildDestinyInjectionText } from '../../modules/destiny/schema.js';
import { buildMemorySummaryPrompt } from '../../modules/memory/engine.js';
import { evolveWorld } from '../../modules/world/engine.js';
import { esc } from '../components.js';

export function renderWorldTab(container, ctx) {
  const store = getChatStore();
  const w = store.world || {};
  const events = w.events || [];
  const factions = w.factions || [];
  const winds = w.winds || [];
  const flows = w.secretFlows || [];
  const rep = w.reputation || {};
  const econ = w.economy || {};

  const eventsHtml = events.length
    ? events.map((e) => `
      <div class="td-beat">
        <div class="td-row-between">
          <strong>${esc(e.name)}</strong>
          <div class="td-row">
            <span class="td-badge ${e.visibility === 'dark' ? 'td-badge-dark' : ''}">${e.visibility === 'dark' ? '暗线' : '明线'}</span>
            <span class="td-badge">Lv.${e.level || 1}</span>
            <span class="td-badge td-badge-warn">${esc(e.stage || '')}</span>
          </div>
        </div>
        ${e.detail ? `<div class="td-muted">${esc(e.detail)}</div>` : ''}
        ${e.actor ? `<div class="td-card-sub">推动方：${esc(e.actor)}</div>` : ''}
      </div>`).join('')
    : `<div class="td-muted">当前暂无活跃的明暗事件链。</div>`;

  const factionsHtml = factions.length
    ? factions.map((f) => `
      <div class="td-beat">
        <div class="td-row-between">
          <strong>${esc(f.name)}</strong>
          <div class="td-row">
            <span class="td-badge">${esc(f.status || '稳固')}</span>
            <span class="td-badge td-badge-ok">${esc(f.relation || '中立')}</span>
          </div>
        </div>
        ${f.currentGoal ? `<div class="td-muted">目标：${esc(f.currentGoal)}</div>` : ''}
        ${f.scope || f.corePerson ? `<div class="td-card-sub">${[f.scope ? '范围:' + f.scope : '', f.corePerson ? '核心:' + f.corePerson : ''].filter(Boolean).map(esc).join(' · ')}</div>` : ''}
      </div>`).join('')
    : `<div class="td-muted">暂无登记势力。</div>`;

  const windsHtml = winds.length
    ? winds.map((wi) => `<div class="td-muted">• [Lv.${wi.level || 1} · ${esc(wi.scope || '局部')}] ${esc(wi.content)}</div>`).join('')
    : `<div class="td-muted">市井风平浪静。</div>`;

  const flowsHtml = flows.length
    ? flows.map((fl) => `<div class="td-muted">• ${esc(fl.actor)}：${esc(fl.action)}（暴露度 ${fl.exposure || 0}%）</div>`).join('')
    : `<div class="td-muted">暂无记录中的幕后暗流。</div>`;

  const runEvolve = async (mode, btn) => {
    btn.disabled = true;
    try {
      const s = getSettings();
      const chat = getChat();
      const wi = await getActiveWorldInfoText({ includeMvuRules: false, maxChars: 1000 });
      const res = await evolveWorld({
        store,
        chat,
        mode,
        memoryText: buildMemorySummaryPrompt(store, chat),
        calendarText: buildCalendarInjectionText(store),
        destinyText: buildDestinyInjectionText(store.destiny, s.modules?.destiny?.intensity || 'steady'),
        worldInfoText: wi,
        settings: s,
      });
      if (!res.ok) return showToast(res.reason || '推演未执行', 'warn');
      refreshStaticInjections({ isReroll: false });
      showToast(mode === 'redo' ? '已基于存档点重新推演' : `世界推演完成（第 ${res.state.round} 轮）`, 'success');
      ctx.rerender();
    } catch (err) {
      showToast(`世界推演失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  };

  container.innerHTML = `
    <div class="td-card">
      <div class="td-card-head">
        <span>世界态势 · 第 ${w.round || 0} 轮</span>
        <span class="td-card-sub">存档点：${store.worldCheckpoint ? '已保护' : '无'}</span>
      </div>
      <div>${esc(w.worldDigest || '世界正在苏醒，暗流尚在酝酿。')}</div>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-primary td-btn-sm" data-act="forward">向前推演</button>
        <button type="button" class="td-btn td-btn-sm" data-act="redo" ${!store.worldCheckpoint ? 'disabled' : ''}>基于存档点重推</button>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head"><span>明暗事件链（${events.length}）</span></div>
      <div class="td-col">${eventsHtml}</div>
    </div>

    <div class="td-card">
      <div class="td-card-head"><span>势力与立场（${factions.length}）</span></div>
      <div class="td-col">${factionsHtml}</div>
    </div>

    <div class="td-card">
      <div class="td-card-head"><span>声誉与经济气候</span></div>
      <div class="td-grid-2" style="font-size:12px">
        <div>官方：<strong>${esc(rep.authority || '默默无闻')}</strong></div>
        <div>民间：<strong>${esc(rep.common || '默默无闻')}</strong></div>
        <div>地下：<strong>${esc(rep.shadow || '默默无闻')}</strong></div>
        <div>行业：<strong>${esc(rep.circuit || '默默无闻')}</strong></div>
      </div>
      <div class="td-muted">经济气候：${esc(econ.climate || '平稳')}${rep.lastChange ? ` · ${esc(rep.lastChange)}` : ''}</div>
    </div>

    <details class="td-details">
      <summary>市井风声与幕后暗流（${winds.length + flows.length}）</summary>
      <div class="td-details-body">
        <div class="td-muted" style="font-weight:600">风声舆情</div>${windsHtml}
        <div class="td-muted" style="font-weight:600;margin-top:6px">未公开暗流</div>${flowsHtml}
      </div>
    </details>
  `;

  container.querySelector('[data-act="forward"]')?.addEventListener('click', (e) => runEvolve('forward', e.currentTarget));
  container.querySelector('[data-act="redo"]')?.addEventListener('click', (e) => runEvolve('redo', e.currentTarget));
}
