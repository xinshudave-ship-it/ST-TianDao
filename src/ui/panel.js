// 主面板外壳（Shadow DOM 彻底隔离）：统一单入口悬浮球 + 可选输入栏按钮 + 6 页签总控台

import { VERSION } from '../constants.js';
import { getRuntimeStatus, onRuntimeStatus } from '../core/lifecycle.js';
import { registerToastHandler } from '../core/host.js';
import { getSettings, updateSettings } from '../core/settings.js';
import { createToastManager, esc, ICONS } from './components.js';
import { PANEL_CSS } from './styles.js';
import { renderDestinyTab } from './tabs/destinyTab.js';
import { renderMemoryTab } from './tabs/memoryTab.js';
import { renderWorldTab } from './tabs/worldTab.js';
import { renderCalendarTab } from './tabs/calendarTab.js';
import { renderOracleTab } from './tabs/oracleTab.js';
import { renderSettingsTab } from './tabs/settingsTab.js';

const TABS = [
  { id: 'destiny', label: '天意', icon: ICONS.destiny, render: renderDestinyTab },
  { id: 'memory', label: '记忆', icon: ICONS.memory, render: renderMemoryTab },
  { id: 'world', label: '世界', icon: ICONS.world, render: renderWorldTab },
  { id: 'calendar', label: '日历', icon: ICONS.calendar, render: renderCalendarTab },
  { id: 'oracle', label: '神谕', icon: ICONS.oracle, render: renderOracleTab },
  { id: 'settings', label: '设置', icon: ICONS.settings, render: renderSettingsTab },
];

let _hostEl = null;
let _shadow = null;
let _shell = null;
let _panel = null;
let _fab = null;
let _barBtn = null;
let _bodyEl = null;
let _statusEl = null;
let _statusDot = null;
let _activeTab = 'destiny';
let _isOpen = false;
let _targetFloor = -1;

function detectAutoTheme() {
  try {
    const cls = `${document.body?.className || ''} ${document.documentElement?.className || ''}`;
    if (/light/i.test(cls)) return 'light';
    const bg = globalThis.getComputedStyle?.(document.body)?.backgroundColor || '';
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) {
      const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
      if (lum > 170) return 'light';
    }
  } catch { /* 默认深色 */ }
  return 'dark';
}

function applyTheme() {
  if (!_shell) return;
  const pref = getSettings()?.ui?.theme || 'auto';
  _shell.setAttribute('data-theme', pref === 'auto' ? detectAutoTheme() : pref);
}

function syncEntryVisibility() {
  const s = getSettings();
  const mode = s?.ui?.entryMode || 'fab';
  if (_fab) {
    _fab.style.display = (mode === 'fab' || mode === 'both') ? 'flex' : 'none';
    _fab.classList.toggle('is-off', !s?.enabled);
  }
  if (mode === 'bar' || mode === 'both') {
    mountBarButton();
  } else if (_barBtn) {
    _barBtn.remove();
    _barBtn = null;
  }
}

function mountBarButton() {
  if (_barBtn && document.body.contains(_barBtn)) return;
  const bar = document.querySelector('#leftSendForm') || document.querySelector('#options_button')?.parentElement;
  if (!bar) return;
  const btn = document.createElement('div');
  btn.id = 'td-chatbar-btn';
  btn.className = 'fa-solid fa-compass interactable';
  btn.title = '打开天道仪';
  btn.style.cursor = 'pointer';
  btn.addEventListener('click', () => togglePanel());
  bar.appendChild(btn);
  _barBtn = btn;
}

function mountExtensionMenuEntry() {
  const menu = document.querySelector('#extensionsMenu');
  if (!menu || menu.querySelector('#td-ext-menu-item')) return;
  const item = document.createElement('div');
  item.id = 'td-ext-menu-item';
  item.className = 'list-group-item flex-container flexGap5 interactable';
  item.innerHTML = `<i class="fa-solid fa-compass"></i><span>天道仪 · 叙事中枢</span>`;
  item.addEventListener('click', () => openPanel());
  menu.appendChild(item);
}

function renderActiveTab() {
  if (!_bodyEl) return;
  const tab = TABS.find((t) => t.id === _activeTab) || TABS[0];
  _shadow.querySelectorAll('.td-tab').forEach((b) => {
    b.classList.toggle('is-active', b.getAttribute('data-tab') === tab.id);
  });
  tab.render(_bodyEl, {
    rerender: renderActiveTab,
    switchTab: (id) => switchTab(id),
    syncEntry: syncEntryVisibility,
    applyTheme,
    targetFloor: _targetFloor,
  });
}

function switchTab(id, opts = {}) {
  if (Number.isInteger(opts.targetFloor)) _targetFloor = opts.targetFloor;
  _activeTab = TABS.some((t) => t.id === id) ? id : 'destiny';
  if (_isOpen) renderActiveTab();
}

export function openPanel(tabId = null, opts = {}) {
  if (tabId) _activeTab = tabId;
  if (Number.isInteger(opts.targetFloor)) _targetFloor = opts.targetFloor;
  _isOpen = true;
  if (_panel) _panel.classList.add('is-open');
  applyTheme();
  renderActiveTab();
}

export function closePanel() {
  _isOpen = false;
  if (_panel) _panel.classList.remove('is-open');
}

export function togglePanel() {
  if (_isOpen) closePanel();
  else openPanel();
}

function updateStatusDisplay(st) {
  if (!_statusEl || !_statusDot) return;
  const s = getSettings();
  if (!s?.enabled) {
    _statusEl.textContent = '已停用';
    _statusEl.classList.remove('is-err');
    _statusDot.className = 'td-status-dot off';
  } else {
    _statusEl.textContent = st.lastText || '待机中';
    _statusEl.classList.toggle('is-err', !!st.isError);
    _statusDot.className = `td-status-dot ${st.running ? 'running' : ''}`;
  }
  if (_fab) _fab.classList.toggle('is-running', !!st.running);
}

function bindFabDrag(fab) {
  const s = getSettings();
  const saved = s?.ui?.fabPos;
  const clampPos = (left, top) => {
    const w = globalThis.innerWidth || 1280;
    const h = globalThis.innerHeight || 720;
    return {
      left: Math.max(6, Math.min(w - 50, left)),
      top: Math.max(6, Math.min(h - 50, top)),
    };
  };
  const initPos = saved
    ? clampPos(saved.left, saved.top)
    : { left: Math.max(12, (globalThis.innerWidth || 1280) - 62), top: Math.max(80, Math.round((globalThis.innerHeight || 720) * 0.32)) };
  fab.style.left = `${initPos.left}px`;
  fab.style.top = `${initPos.top}px`;

  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let origL = 0;
  let origT = 0;

  fab.addEventListener('pointerdown', (e) => {
    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    origL = parseFloat(fab.style.left) || 0;
    origT = parseFloat(fab.style.top) || 0;
    fab.setPointerCapture?.(e.pointerId);
  });
  fab.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
    if (!moved) return;
    const p = clampPos(origL + dx, origT + dy);
    fab.style.left = `${p.left}px`;
    fab.style.top = `${p.top}px`;
  });
  fab.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (moved) {
      updateSettings((d) => {
        d.ui.fabPos = { left: parseFloat(fab.style.left) || 0, top: parseFloat(fab.style.top) || 0 };
        return d;
      });
    } else {
      togglePanel();
    }
  });
}

export function mountPanelUI() {
  if (typeof document === 'undefined') return null;
  if (_hostEl && document.body.contains(_hostEl)) return _hostEl;

  _hostEl = document.createElement('div');
  _hostEl.id = 'st-tiandao-root';
  _shadow = _hostEl.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = PANEL_CSS;
  _shadow.appendChild(styleEl);

  _shell = document.createElement('div');
  _shell.className = 'td-shell';
  _shell.innerHTML = `
    <button type="button" class="td-fab" title="天道仪 · 叙事中枢">${ICONS.logo}</button>
    <div class="td-panel" role="dialog" aria-label="天道仪控制台">
      <div class="td-header">
        <div class="td-brand">${ICONS.logo}<span>天道仪</span><span class="td-card-sub">v${esc(VERSION)}</span></div>
        <div class="td-status"><span class="td-status-dot"></span><span class="td-status-text">待机中</span></div>
        <button type="button" class="td-icon-btn" data-act="close" title="关闭">${ICONS.close}</button>
      </div>
      <div class="td-tabs">
        ${TABS.map((t) => `<button type="button" class="td-tab" data-tab="${t.id}">${t.icon}<span>${t.label}</span></button>`).join('')}
      </div>
      <div class="td-body"></div>
    </div>
  `;
  _shadow.appendChild(_shell);
  document.body.appendChild(_hostEl);

  const pushToast = createToastManager(_shadow);
  registerToastHandler(pushToast);

  _fab = _shell.querySelector('.td-fab');
  _panel = _shell.querySelector('.td-panel');
  _bodyEl = _shell.querySelector('.td-body');
  _statusEl = _shell.querySelector('.td-status-text');
  _statusDot = _shell.querySelector('.td-status-dot');

  bindFabDrag(_fab);
  _shell.querySelector('[data-act="close"]')?.addEventListener('click', closePanel);
  _shell.querySelectorAll('.td-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  applyTheme();
  syncEntryVisibility();
  mountExtensionMenuEntry();

  updateStatusDisplay(getRuntimeStatus());
  onRuntimeStatus(updateStatusDisplay);
  return _hostEl;
}
