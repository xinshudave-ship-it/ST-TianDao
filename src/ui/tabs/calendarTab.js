// 🗓️ 故事日历页签：当前时间编辑、月历网格、日程管理、内联日历条开关

import { genId } from '../../constants.js';
import { getChat, getLatestAiFloor, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { getSettings, updateSettings } from '../../core/settings.js';
import { getChatStore, saveChatStore } from '../../core/storage.js';
import { applyManualFloorCal } from '../../modules/calendar/engine.js';
import { renderInlineCalendars } from '../../modules/calendar/inline.js';
import {
  formatCalendarDate,
  formatDaysLeft,
  getDaysInMonth,
  getUpcomingEvents,
} from '../../modules/calendar/schema.js';
import { esc } from '../components.js';

export function renderCalendarTab(container, ctx) {
  const s = getSettings();
  const store = getChatStore();
  const cal = store.calendar || { config: {}, current: null, events: [] };
  const cur = cal.current || { year: 2026, month: 1, day: 1, period: '', weather: '', location: '' };
  const cfg = cal.config || {};
  const events = cal.events || [];

  const viewYear = Number(cur.year) || 2026;
  const viewMonth = Number(cur.month) || 1;
  const totalDays = getDaysInMonth(viewYear, viewMonth, cfg);
  const firstDow = cfg.mode === 'custom' ? 0 : new Date(viewYear, viewMonth - 1, 1).getDay();
  const evDays = new Set(events.filter((e) => Number(e.month) === viewMonth).map((e) => Number(e.day)));

  const cells = [];
  for (let i = 0; i < firstDow; i++) cells.push('<div></div>');
  for (let d = 1; d <= totalDays; d++) {
    const isToday = Number(cur.day) === d;
    const hasEv = evDays.has(d);
    cells.push(`<div class="td-cal-day ${isToday ? 'is-today' : ''} ${hasEv ? 'has-ev' : ''}">${d}</div>`);
  }

  const upcoming = cal.current ? getUpcomingEvents(events, cal.current, cfg, 10) : [];
  const evListHtml = events.length
    ? events.map((ev) => {
        const up = upcoming.find((u) => u.id === ev.id);
        return `
          <div class="td-row-between" style="font-size:12px">
            <span><strong>${esc(ev.name)}</strong> <span class="td-muted">${ev.month}月${ev.day}日${ev.note ? ' · ' + esc(ev.note) : ''}</span></span>
            <div class="td-row">
              ${up ? `<span class="td-badge">${esc(formatDaysLeft(up.daysLeft))}</span>` : ''}
              <button type="button" class="td-btn td-btn-sm td-btn-danger" data-del-ev="${esc(ev.id)}">删</button>
            </div>
          </div>`;
      }).join('')
    : `<div class="td-muted">暂无日程/纪念日，添加后会在正文下方日历条里自动倒计时。</div>`;

  container.innerHTML = `
    <div class="td-card">
      <div class="td-card-head">
        <span>当前故事时钟</span>
        <label class="td-row" style="font-size:11px;font-weight:400;cursor:pointer">
          <span>正文下方时间条</span>
          <span class="td-switch"><input type="checkbox" data-role="inline-toggle" ${s.modules?.calendar?.inlineBar !== false ? 'checked' : ''}><span class="td-slider"></span></span>
        </label>
      </div>
      <div class="td-muted">${cal.current ? `${esc(formatCalendarDate(cal.current, cfg))} ${esc(cal.current.weekday || '')} ${esc(cal.current.period || '')}` : '尚未记录时间，可下方手动设定或等 AI 回复自动识别'}</div>
      <div class="td-grid-3">
        <label class="td-label">年<input class="td-input" type="number" data-f="year" value="${viewYear}"></label>
        <label class="td-label">月<input class="td-input" type="number" min="1" max="24" data-f="month" value="${viewMonth}"></label>
        <label class="td-label">日<input class="td-input" type="number" min="1" max="60" data-f="day" value="${Number(cur.day) || 1}"></label>
      </div>
      <div class="td-grid-3">
        <label class="td-label">时段<input class="td-input" data-f="period" value="${esc(cur.period || '')}" placeholder="如：傍晚"></label>
        <label class="td-label">天气<input class="td-input" data-f="weather" value="${esc(cur.weather || '')}" placeholder="如：细雨"></label>
        <label class="td-label">地点<input class="td-input" data-f="location" value="${esc(cur.location || '')}" placeholder="如：咖啡馆"></label>
      </div>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-primary td-btn-sm" data-act="save-time">保存并同步最新楼</button>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>${viewYear}年 ${viewMonth}月</span>
        <span class="td-card-sub">圆点标记有日程</span>
      </div>
      <div class="td-cal-grid">
        ${['日', '一', '二', '三', '四', '五', '六'].map((d) => `<div class="td-cal-head">${d}</div>`).join('')}
        ${cells.join('')}
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head"><span>重要日程与倒计时</span></div>
      <div class="td-col">${evListHtml}</div>
      <div class="td-grid-3" style="margin-top:4px">
        <input class="td-input" data-ev="name" placeholder="日程名称（如：校庆）" style="grid-column: span 2">
        <input class="td-input" data-ev="md" placeholder="月-日 (如 5-20)">
      </div>
      <div class="td-row">
        <input class="td-input" data-ev="note" placeholder="简短备注（可选）" style="flex:1">
        <button type="button" class="td-btn td-btn-sm" data-act="add-ev">添加日程</button>
      </div>
    </div>
  `;

  container.querySelector('[data-role="inline-toggle"]')?.addEventListener('change', (e) => {
    updateSettings((d) => { d.modules.calendar.inlineBar = e.target.checked; return d; });
    renderInlineCalendars();
  });

  container.querySelector('[data-act="save-time"]')?.addEventListener('click', () => {
    const val = (k) => container.querySelector(`[data-f="${k}"]`)?.value?.trim() || '';
    const chat = getChat();
    const floor = ctx.targetFloor >= 0 ? ctx.targetFloor : getLatestAiFloor(chat);
    applyManualFloorCal(floor, {
      __chat: chat,
      year: Number(val('year')) || 2026,
      month: Math.max(1, Number(val('month')) || 1),
      day: Math.max(1, Number(val('day')) || 1),
      period: val('period'),
      weather: val('weather'),
      location: val('location'),
    }, store);
    refreshStaticInjections();
    renderInlineCalendars();
    showToast('已更新故事时间并同步正文时间条', 'success');
    ctx.rerender();
  });

  container.querySelector('[data-act="add-ev"]')?.addEventListener('click', () => {
    const name = container.querySelector('[data-ev="name"]')?.value?.trim();
    const md = container.querySelector('[data-ev="md"]')?.value?.trim() || '';
    const note = container.querySelector('[data-ev="note"]')?.value?.trim() || '';
    const m = md.match(/^(\d{1,2})\s*[-/月.]\s*(\d{1,2})/);
    if (!name || !m) return showToast('请填写日程名和月-日（如 5-20）', 'warn');
    if (!Array.isArray(store.calendar.events)) store.calendar.events = [];
    store.calendar.events.push({
      id: genId('cal'),
      name,
      type: 'important',
      month: Number(m[1]),
      day: Number(m[2]),
      days: 1,
      note,
    });
    saveChatStore(store);
    refreshStaticInjections();
    renderInlineCalendars();
    showToast(`已添加日程「${name}」`, 'success');
    ctx.rerender();
  });

  container.querySelectorAll('[data-del-ev]').forEach((b) => b.addEventListener('click', () => {
    const id = b.getAttribute('data-del-ev');
    store.calendar.events = (store.calendar.events || []).filter((e) => e.id !== id);
    saveChatStore(store);
    refreshStaticInjections();
    renderInlineCalendars();
    ctx.rerender();
  }));
}
