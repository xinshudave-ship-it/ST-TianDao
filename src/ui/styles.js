// Shadow DOM 全局样式（自动继承酒馆 --SmartTheme* 变量，深浅主题无缝融合）

export const PANEL_CSS = `
:host {
  all: initial !important;
  font-family: "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif !important;
  color: var(--td-ink);
  font-size: 13px;
  line-height: 1.5;
}

.td-shell {
  --td-bg: var(--SmartThemeBlurTintColor, rgba(20, 24, 34, 0.94));
  --td-surface: rgba(125, 145, 180, 0.08);
  --td-surface-hover: rgba(125, 145, 180, 0.14);
  --td-border: var(--SmartThemeBorderColor, rgba(160, 174, 192, 0.22));
  --td-ink: var(--SmartThemeBodyColor, #e8edf5);
  --td-muted: rgba(180, 192, 210, 0.72);
  --td-accent: var(--SmartThemeQuoteColor, #6ea8fe);
  --td-accent-soft: rgba(110, 168, 254, 0.16);
  --td-ok: #3fb97a;
  --td-warn: #e3a93b;
  --td-err: #ef6b6b;
  --td-radius: 12px;
  --td-radius-sm: 8px;
}

.td-shell[data-theme="light"] {
  --td-bg: rgba(250, 251, 254, 0.96);
  --td-surface: rgba(30, 50, 90, 0.045);
  --td-surface-hover: rgba(30, 50, 90, 0.09);
  --td-border: rgba(30, 45, 75, 0.14);
  --td-ink: #1e2430;
  --td-muted: #606a7a;
  --td-accent: #2f6fde;
  --td-accent-soft: rgba(47, 111, 222, 0.1);
}

.td-shell * {
  box-sizing: border-box;
}

/* 悬浮球 */
.td-fab {
  position: fixed;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid var(--td-border);
  background: var(--td-bg);
  color: var(--td-accent);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 2990;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
  backdrop-filter: blur(12px);
  transition: transform 0.16s ease, box-shadow 0.16s ease, opacity 0.2s ease;
  user-select: none;
  touch-action: none;
}
.td-fab svg { width: 22px; height: 22px; }
.td-fab:hover { transform: scale(1.06); box-shadow: 0 8px 26px rgba(0, 0, 0, 0.38); }
.td-fab.is-running {
  animation: td-pulse 1.6s ease-in-out infinite;
  border-color: var(--td-accent);
}
.td-fab.is-off { opacity: 0.45; }
@keyframes td-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(110, 168, 254, 0.45), 0 6px 20px rgba(0,0,0,0.3); }
  50% { box-shadow: 0 0 0 9px rgba(110, 168, 254, 0), 0 6px 20px rgba(0,0,0,0.3); }
}

/* 主抽屉浮窗 */
.td-panel {
  position: fixed;
  top: 56px;
  right: 18px;
  width: min(560px, calc(100vw - 24px));
  height: min(740px, calc(100vh - 96px));
  background: var(--td-bg);
  color: var(--td-ink);
  border: 1px solid var(--td-border);
  border-radius: 16px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
  backdrop-filter: blur(18px);
  display: none;
  flex-direction: column;
  overflow: hidden;
  z-index: 2995;
}
.td-panel.is-open { display: flex; }

@media (max-width: 640px) {
  .td-panel {
    top: 10px;
    right: 6px;
    left: 6px;
    width: auto;
    height: calc(100vh - 20px);
    border-radius: 14px;
  }
}

/* 顶部栏 */
.td-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--td-border);
  flex-shrink: 0;
}
.td-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 14px;
  letter-spacing: 0.3px;
}
.td-brand svg { width: 18px; height: 18px; color: var(--td-accent); }
.td-status {
  margin-left: auto;
  font-size: 11px;
  color: var(--td-muted);
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 240px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.td-status.is-err { color: var(--td-err); }
.td-status-dot {
  width: 7px; height: 7px; border-radius: 50%; background: var(--td-ok); flex-shrink: 0;
}
.td-status-dot.running { background: var(--td-accent); animation: td-blink 1s infinite; }
.td-status-dot.off { background: var(--td-muted); }
@keyframes td-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }

.td-icon-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--td-muted);
  width: 28px; height: 28px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.td-icon-btn:hover { background: var(--td-surface-hover); color: var(--td-ink); }
.td-icon-btn svg { width: 16px; height: 16px; }

/* 导航页签 */
.td-tabs {
  display: flex;
  gap: 2px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--td-border);
  overflow-x: auto;
  flex-shrink: 0;
}
.td-tab {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--td-muted);
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.14s ease;
}
.td-tab svg { width: 14px; height: 14px; }
.td-tab:hover { background: var(--td-surface); color: var(--td-ink); }
.td-tab.is-active {
  background: var(--td-accent-soft);
  color: var(--td-accent);
  font-weight: 600;
}

/* 内容滚动区 */
.td-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 卡片与排版 */
.td-card {
  background: var(--td-surface);
  border: 1px solid var(--td-border);
  border-radius: var(--td-radius);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.td-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
  font-size: 13px;
}
.td-card-sub {
  font-size: 11px;
  color: var(--td-muted);
  font-weight: 400;
}
.td-muted { color: var(--td-muted); font-size: 12px; }
.td-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.td-row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.td-col { display: flex; flex-direction: column; gap: 6px; }
.td-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.td-grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }

/* 表单元素 */
.td-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: var(--td-muted);
}
.td-input, .td-select, .td-textarea {
  width: 100%;
  border: 1px solid var(--td-border);
  background: rgba(0, 0, 0, 0.16);
  color: var(--td-ink);
  border-radius: var(--td-radius-sm);
  padding: 7px 9px;
  font-size: 12px;
  font-family: inherit;
  outline: none;
}
.td-shell[data-theme="light"] .td-input,
.td-shell[data-theme="light"] .td-select,
.td-shell[data-theme="light"] .td-textarea {
  background: rgba(255, 255, 255, 0.9);
}
.td-input:focus, .td-select:focus, .td-textarea:focus {
  border-color: var(--td-accent);
}
.td-textarea { resize: vertical; min-height: 68px; line-height: 1.5; }

/* 按钮 */
.td-btn {
  appearance: none;
  border: 1px solid var(--td-border);
  background: var(--td-surface);
  color: var(--td-ink);
  border-radius: var(--td-radius-sm);
  padding: 6px 11px;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.td-btn:hover:not(:disabled) { background: var(--td-surface-hover); }
.td-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.td-btn-primary {
  background: var(--td-accent);
  border-color: transparent;
  color: #fff;
  font-weight: 500;
}
.td-btn-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--td-accent); }
.td-btn-danger { color: var(--td-err); border-color: rgba(239, 107, 107, 0.35); }
.td-btn-sm { padding: 4px 8px; font-size: 11px; }

/* 分段开关 */
.td-seg {
  display: inline-flex;
  border: 1px solid var(--td-border);
  border-radius: var(--td-radius-sm);
  overflow: hidden;
  background: var(--td-surface);
}
.td-seg button {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--td-muted);
  padding: 4px 9px;
  font-size: 11px;
  cursor: pointer;
}
.td-seg button.is-active {
  background: var(--td-accent);
  color: #fff;
  font-weight: 500;
}

/* 开关 toggle */
.td-switch {
  position: relative;
  display: inline-block;
  width: 34px;
  height: 19px;
  flex-shrink: 0;
}
.td-switch input { opacity: 0; width: 0; height: 0; }
.td-slider {
  position: absolute;
  inset: 0;
  cursor: pointer;
  background: rgba(140, 155, 175, 0.32);
  border-radius: 999px;
  transition: 0.16s;
}
.td-slider::before {
  content: "";
  position: absolute;
  width: 15px; height: 15px;
  left: 2px; top: 2px;
  background: #fff;
  border-radius: 50%;
  transition: 0.16s;
}
.td-switch input:checked + .td-slider { background: var(--td-accent); }
.td-switch input:checked + .td-slider::before { transform: translateX(15px); }

/* 标签徽章 */
.td-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--td-accent-soft);
  color: var(--td-accent);
  white-space: nowrap;
}
.td-badge-ok { background: rgba(63, 185, 122, 0.16); color: var(--td-ok); }
.td-badge-warn { background: rgba(227, 169, 59, 0.16); color: var(--td-warn); }
.td-badge-err { background: rgba(239, 107, 107, 0.16); color: var(--td-err); }
.td-badge-dark { background: rgba(168, 130, 255, 0.18); color: #b79dff; }

/* 天意路线图节点 */
.td-beat {
  border: 1px solid var(--td-border);
  border-radius: 10px;
  padding: 9px 11px;
  background: rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.td-beat.is-active {
  border-color: var(--td-accent);
  background: var(--td-accent-soft);
}
.td-beat.is-done { opacity: 0.62; }

/* 月历网格 */
.td-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 4px;
  text-align: center;
}
.td-cal-head { font-size: 11px; color: var(--td-muted); padding: 3px 0; }
.td-cal-day {
  padding: 6px 2px;
  border-radius: 7px;
  border: 1px solid transparent;
  font-size: 12px;
  position: relative;
  background: rgba(125, 145, 180, 0.05);
}
.td-cal-day.is-today {
  border-color: var(--td-accent);
  background: var(--td-accent-soft);
  color: var(--td-accent);
  font-weight: 600;
}
.td-cal-day.has-ev::after {
  content: "";
  position: absolute;
  bottom: 2px;
  left: 50%;
  transform: translateX(-50%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--td-warn);
}

/* 神谕聊天记录 */
.td-chat-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}
.td-msg {
  padding: 8px 10px;
  border-radius: 10px;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  border: 1px solid var(--td-border);
}
.td-msg-user {
  align-self: flex-end;
  max-width: 86%;
  background: var(--td-accent-soft);
  border-color: rgba(110, 168, 254, 0.28);
}
.td-msg-assistant {
  align-self: flex-start;
  max-width: 96%;
  background: var(--td-surface);
}

/* 折叠详情 */
.td-details {
  border: 1px solid var(--td-border);
  border-radius: var(--td-radius);
  overflow: hidden;
}
.td-details > summary {
  cursor: pointer;
  padding: 10px 12px;
  font-size: 12px;
  font-weight: 600;
  color: var(--td-muted);
  list-style: none;
  background: var(--td-surface);
}
.td-details > summary::-webkit-details-marker { display: none; }
.td-details-body {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-top: 1px solid var(--td-border);
}

/* Toast 通知（带一键撤销按钮） */
.td-toasts {
  position: fixed;
  right: 18px;
  bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  z-index: 3010;
  pointer-events: none;
}
.td-toast {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--td-bg);
  color: var(--td-ink);
  border: 1px solid var(--td-border);
  border-left: 3px solid var(--td-accent);
  border-radius: 10px;
  padding: 9px 12px;
  font-size: 12px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
  max-width: 340px;
}
.td-toast-success { border-left-color: var(--td-ok); }
.td-toast-error { border-left-color: var(--td-err); }
.td-toast-warn { border-left-color: var(--td-warn); }
.td-toast-act {
  appearance: none;
  border: 1px solid var(--td-accent);
  background: var(--td-accent-soft);
  color: var(--td-accent);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.td-empty {
  text-align: center;
  padding: 20px 10px;
  color: var(--td-muted);
  font-size: 12px;
}
.td-diff-row {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  padding: 3px 6px;
  background: rgba(0, 0, 0, 0.14);
  border-radius: 5px;
  word-break: break-all;
}
`;
