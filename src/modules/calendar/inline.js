// 正文下方内联日历时间条（Shadow DOM 隔离 + data-td-sig 幂等更新 + MutationObserver 防抖）

import { getChat, isRealAiMessage } from '../../core/host.js';
import { getSettings } from '../../core/settings.js';
import { getChatStore, getFloorCal } from '../../core/storage.js';
import { formatCalendarDate, formatDaysLeft, getUpcomingEvents } from './schema.js';

const HOST_CLASS = 'td-inline-cal-host';
let _observer = null;
let _debounceTimer = null;
let _onOpenCalendar = null;

const INLINE_CSS = `
:host {
  all: initial !important;
  display: block !important;
  margin-top: 10px !important;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif !important;
}
.td-bar {
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  border: 1px solid var(--SmartThemeBorderColor, rgba(160, 174, 192, 0.25));
  background: var(--SmartThemeBlurTintColor, rgba(24, 28, 36, 0.62));
  color: var(--SmartThemeBodyColor, #e6edf3);
  font-size: 12px;
  line-height: 1.4;
  overflow: hidden;
  backdrop-filter: blur(8px);
}
.td-bar summary {
  list-style: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  user-select: none;
  transition: background 0.15s ease;
}
.td-bar summary::-webkit-details-marker { display: none; }
.td-bar summary:hover {
  background: rgba(125, 145, 180, 0.12);
}
.td-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.td-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--SmartThemeQuoteColor, #6ea8fe);
  flex-shrink: 0;
}
.td-date {
  font-weight: 600;
  color: var(--SmartThemeBodyColor, #f0f6fc);
}
.td-muted {
  opacity: 0.78;
}
.td-spacer {
  flex: 1;
  min-width: 8px;
}
.td-badge {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid rgba(110, 168, 254, 0.35);
  background: rgba(110, 168, 254, 0.12);
  color: var(--SmartThemeQuoteColor, #8ec5ff);
  white-space: nowrap;
}
.td-body {
  padding: 8px 12px 10px;
  border-top: 1px solid var(--SmartThemeBorderColor, rgba(160, 174, 192, 0.16));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.td-ev-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.td-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}
.td-btn {
  appearance: none;
  border: 1px solid var(--SmartThemeBorderColor, rgba(160, 174, 192, 0.28));
  background: rgba(125, 145, 180, 0.12);
  color: inherit;
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 11px;
  cursor: pointer;
}
.td-btn:hover {
  background: rgba(110, 168, 254, 0.22);
}
`;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSig(snap, upcoming, floorIndex) {
  const evKey = upcoming.map((e) => `${e.id}:${e.daysLeft}`).join(',');
  return JSON.stringify([floorIndex, snap?.year, snap?.month, snap?.day, snap?.storyDay, snap?.weekday, snap?.period, snap?.weather, snap?.location, evKey]);
}

export function clearAllInlineCalendars() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll(`#chat .${HOST_CLASS}`).forEach((el) => el.remove());
}

export function renderInlineCalendars() {
  if (typeof document === 'undefined') return;
  const settings = getSettings();
  if (!settings?.enabled || !settings?.modules?.calendar?.enabled || !settings?.modules?.calendar?.inlineBar) {
    clearAllInlineCalendars();
    return;
  }
  const chatRoot = document.querySelector('#chat');
  if (!chatRoot) return;

  const chat = getChat();
  const store = getChatStore();
  const calCfg = store?.calendar?.config || {};
  const allEvents = store?.calendar?.events || [];

  // 找出最后一个真实 AI 楼层下标
  let latestAiIdx = -1;
  for (let i = chat.length - 1; i >= 0; i--) {
    if (isRealAiMessage(chat[i])) { latestAiIdx = i; break; }
  }

  const mesNodes = chatRoot.querySelectorAll('.mes');
  for (const mesEl of mesNodes) {
    const idStr = mesEl.getAttribute('mesid');
    const idx = idStr != null ? Number(idStr) : -1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= chat.length) continue;

    const msg = chat[idx];
    const mesText = mesEl.querySelector('.mes_text');
    if (!mesText) continue;

    const existingHost = mesEl.querySelector(`:scope .${HOST_CLASS}`);
    if (!isRealAiMessage(msg)) {
      if (existingHost) existingHost.remove();
      continue;
    }

    // 该楼专属快照优先；最新 AI 楼层允许回退到当前全局时钟
    const snap = getFloorCal(msg) || (idx === latestAiIdx ? store?.calendar?.current : null);
    if (!snap) {
      if (existingHost) existingHost.remove();
      continue;
    }

    const upcoming = getUpcomingEvents(allEvents, snap, calCfg, 4);
    const sig = buildSig(snap, upcoming, idx);
    if (existingHost && existingHost.getAttribute('data-td-sig') === sig) {
      continue;
    }

    let host = existingHost;
    let shadow;
    let wasOpen = false;
    if (!host) {
      host = document.createElement('div');
      host.className = HOST_CLASS;
      shadow = host.attachShadow({ mode: 'open' });
      mesText.insertAdjacentElement('afterend', host);
    } else {
      shadow = host.shadowRoot;
      wasOpen = !!shadow?.querySelector('details.td-bar')?.open;
    }
    if (!shadow) continue;

    host.setAttribute('data-td-sig', sig);
    const dateStr = formatCalendarDate(snap, calCfg);
    const nextEv = upcoming[0] || null;
    const evRows = upcoming.length
      ? upcoming.map((ev) => `<div class="td-ev-row"><span>${esc(ev.name)}</span><span class="td-muted">${ev.month}月${ev.day}日 · ${esc(formatDaysLeft(ev.daysLeft))}</span></div>`).join('')
      : `<div class="td-muted">暂无临近的重要日程，可在「日历」页添加。</div>`;

    shadow.innerHTML = `
      <style>${INLINE_CSS}</style>
      <details class="td-bar"${wasOpen ? ' open' : ''}>
        <summary>
          <span class="td-pill"><span class="td-dot"></span><span class="td-date">${esc(dateStr)}</span></span>
          ${snap.weekday ? `<span class="td-muted">${esc(snap.weekday)}</span>` : ''}
          ${snap.period ? `<span class="td-pill">${esc(snap.period)}</span>` : ''}
          ${snap.weather ? `<span class="td-muted">· ${esc(snap.weather)}</span>` : ''}
          ${snap.location ? `<span class="td-muted">· ${esc(snap.location)}</span>` : ''}
          <span class="td-spacer"></span>
          ${nextEv ? `<span class="td-badge">${esc(nextEv.name)} · ${esc(formatDaysLeft(nextEv.daysLeft))}</span>` : ''}
        </summary>
        <div class="td-body">
          ${evRows}
          <div class="td-actions">
            <button type="button" class="td-btn" data-act="open-cal">打开日历</button>
            <button type="button" class="td-btn" data-act="edit-floor">修改本楼时间</button>
          </div>
        </div>
      </details>
    `;

    shadow.querySelectorAll('.td-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (_onOpenCalendar) _onOpenCalendar(idx, btn.getAttribute('data-act'));
      });
    });
  }
}

export function scheduleInlineCalendarRender() {
  if (typeof document === 'undefined') return;
  if (_debounceTimer) clearTimeout(_debounceTimer);
  _debounceTimer = setTimeout(() => {
    _debounceTimer = null;
    try { renderInlineCalendars(); } catch (e) { console.warn('[天道仪] 内联日历条渲染异常', e); }
  }, 120);
}

export function startInlineCalendarObserver(onOpenCalendar = null) {
  _onOpenCalendar = onOpenCalendar;
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  if (_observer) _observer.disconnect();
  const chatRoot = document.querySelector('#chat');
  if (!chatRoot) {
    // 若 #chat 尚未挂载，稍后再试一次
    setTimeout(() => startInlineCalendarObserver(onOpenCalendar), 800);
    return;
  }
  _observer = new MutationObserver((mutations) => {
    const meaningful = mutations.some((m) => {
      for (const n of [...m.addedNodes, ...m.removedNodes]) {
        if (n.nodeType === 1 && !n.classList?.contains(HOST_CLASS)) return true;
      }
      return false;
    });
    if (meaningful) scheduleInlineCalendarRender();
  });
  _observer.observe(chatRoot, { childList: true, subtree: false });
  renderInlineCalendars();
}

export function stopInlineCalendarObserver() {
  if (_observer) {
    _observer.disconnect();
    _observer = null;
  }
  if (_debounceTimer) {
    clearTimeout(_debounceTimer);
    _debounceTimer = null;
  }
}
