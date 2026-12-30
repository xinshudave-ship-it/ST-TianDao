// 🔮 神谕问答与 MVU 变量诊断页签
// 顶部提供按角色卡独立的三态 MVU 开关（自动检测 / 强制开 / 关闭）+ 一键撤销

import { getCharacterKey, getChat, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { getCardMvuMode, getSettings, setCardMvuMode } from '../../core/settings.js';
import { getChatStore, saveChatStore } from '../../core/storage.js';
import { parseDestinyDraft } from '../../modules/destiny/schema.js';
import { inspectCurrentCardMvu, runMvuDiagnose, undoMvuFix } from '../../modules/mvu/engine.js';
import { askOracle, clearOracleHistory, ORACLE_QUICK_PROMPTS } from '../../modules/oracle/chat.js';
import { esc, formatRelativeTime } from '../components.js';

let _oracleAbort = null;
let _lastCardProbe = { charKey: '', label: '检测中…', hasMvu: false };

export function renderOracleTab(container, ctx) {
  const s = getSettings();
  const store = getChatStore();
  const charKey = getCharacterKey();
  const cardMode = getCardMvuMode(charKey, s);
  const history = store.oracleHistory || [];
  const logs = (store.mvuLogs || []).slice(0, 6);

  const probeBadge = _lastCardProbe.charKey === charKey
    ? `<span class="td-badge ${_lastCardProbe.hasMvu ? 'td-badge-ok' : ''}">${esc(_lastCardProbe.label)}</span>`
    : `<span class="td-badge">探测中…</span>`;

  const msgsHtml = history.length
    ? history.map((m) => {
        const hasPlan = m.role === 'assistant' && /<destiny_plan>/i.test(m.content || '');
        return `
          <div class="td-msg td-msg-${m.role === 'user' ? 'user' : 'assistant'}">
            <div>${esc(m.content)}</div>
            ${hasPlan ? `<div style="margin-top:6px"><button type="button" class="td-btn td-btn-sm td-btn-primary" data-adopt-id="${esc(m.id)}">采纳为天意规划</button></div>` : ''}
          </div>`;
      }).join('')
    : `<div class="td-empty">随时在这里问剧情动机、核对设定、盘点伏笔，或让神谕帮你想一段天意规划——不会写入主聊天。</div>`;

  const logsHtml = logs.length
    ? logs.map((l) => `
      <div class="td-beat">
        <div class="td-row-between">
          <span><strong>#${l.floor}</strong> · ${esc(l.summary)}</span>
          <div class="td-row">
            <span class="td-card-sub">${formatRelativeTime(l.createdAt)}</span>
            ${l.applied && !l.undone && l.snapshot ? `<button type="button" class="td-btn td-btn-sm" data-undo-id="${esc(l.id)}">撤销</button>` : ''}
            ${l.undone ? `<span class="td-badge">已撤销</span>` : ''}
          </div>
        </div>
        ${(l.diff || []).map((d) => `<div class="td-diff-row">${esc(d.path)}: ${esc(JSON.stringify(d.before))} → ${esc(JSON.stringify(d.after))}</div>`).join('')}
      </div>`).join('')
    : `<div class="td-muted">暂无变量检查记录。无变量卡在「自动检测」下会静默跳过。</div>`;

  container.innerHTML = `
    <div class="td-card">
      <div class="td-card-head">
        <span>MVU 变量纠错（当前角色卡）</span>
        ${probeBadge}
      </div>
      <div class="td-row-between">
        <div class="td-seg" data-role="card-mvu">
          <button type="button" data-mode="auto" class="${cardMode === 'auto' ? 'is-active' : ''}">自动检测</button>
          <button type="button" data-mode="on" class="${cardMode === 'on' ? 'is-active' : ''}">强制开启</button>
          <button type="button" data-mode="off" class="${cardMode === 'off' ? 'is-active' : ''}">关闭</button>
        </div>
        <button type="button" class="td-btn td-btn-sm" data-act="diag-now">立即检查变量</button>
      </div>
      <div class="td-muted">「自动检测」下，玩不带变量的卡会自动跳过、零 API 消耗；若某张卡检测不准，可直接切换本卡开关。</div>
      <details class="td-details">
        <summary>最近纠错记录（${logs.length}）</summary>
        <div class="td-details-body">${logsHtml}</div>
      </details>
    </div>

    <div class="td-card" style="flex:1">
      <div class="td-card-head">
        <span>戏外神谕问答</span>
        ${history.length ? `<button type="button" class="td-btn td-btn-sm" data-act="clear-chat">清空对话</button>` : ''}
      </div>
      <div class="td-row">
        ${ORACLE_QUICK_PROMPTS.map((qp, i) => `<button type="button" class="td-btn td-btn-sm" data-qp="${i}">${esc(qp.label)}</button>`).join('')}
      </div>
      <div class="td-chat-list" data-role="chat-list">${msgsHtml}</div>
      <div class="td-row" style="align-items:flex-end">
        <textarea class="td-textarea" data-role="q-input" style="min-height:54px;flex:1" placeholder="问点什么…（Ctrl+Enter 发送）"></textarea>
        <div class="td-col">
          <button type="button" class="td-btn td-btn-primary" data-act="ask">提问</button>
          <button type="button" class="td-btn td-btn-sm" data-act="stop" style="display:none">停止</button>
        </div>
      </div>
    </div>
  `;

  // 异步探测当前角色卡是否含变量
  if (_lastCardProbe.charKey !== charKey) {
    inspectCurrentCardMvu(getChat()).then((res) => {
      const label = !res.detection.apiAvailable
        ? '未装 MVU'
        : res.detection.hasMvu
          ? '当前卡：有变量'
          : '当前卡：无变量';
      _lastCardProbe = { charKey: res.charKey, label, hasMvu: res.detection.hasMvu };
      const badge = container.querySelector('.td-card-head .td-badge');
      if (badge) {
        badge.textContent = label;
        badge.className = `td-badge ${res.detection.hasMvu ? 'td-badge-ok' : ''}`;
      }
    }).catch(() => {});
  }

  // 三态开关
  container.querySelectorAll('[data-role="card-mvu"] button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!charKey) return showToast('当前未打开角色卡', 'warn');
      setCardMvuMode(charKey, btn.getAttribute('data-mode'));
      ctx.rerender();
    });
  });

  // 手动检查变量
  container.querySelector('[data-act="diag-now"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await runMvuDiagnose({ chat: getChat(), store, settings: getSettings(), manual: true });
      if (res.status === 'fixed') showToast(`已修复 #${res.log.floor} 楼的变量偏差`, 'success');
      else if (res.status === 'clean') showToast('检查通过，变量状态正常', 'success');
      else showToast(res.reason || `检查完成：${res.status}`, 'info');
      ctx.rerender();
    } catch (err) {
      showToast(`检查失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 撤销
  container.querySelectorAll('[data-undo-id]').forEach((btn) => btn.addEventListener('click', async () => {
    const res = await undoMvuFix(btn.getAttribute('data-undo-id'), store);
    if (!res.ok) showToast(res.reason || '撤销失败', 'warn');
    ctx.rerender();
  }));

  // 采纳神谕答复中的天意规划
  container.querySelectorAll('[data-adopt-id]').forEach((btn) => btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-adopt-id');
    const msg = history.find((m) => m.id === id);
    const parsed = parseDestinyDraft(msg?.content || '');
    if (!parsed) return showToast('未能从该答复解析出天意规划', 'warn');
    store.destiny = parsed;
    saveChatStore(store);
    refreshStaticInjections();
    showToast(`已采纳天意规划「${parsed.title || '新路线'}」`, 'success');
    ctx.switchTab('destiny');
  }));

  // 快捷提问
  const qInput = container.querySelector('[data-role="q-input"]');
  container.querySelectorAll('[data-qp]').forEach((btn) => btn.addEventListener('click', () => {
    const idx = Number(btn.getAttribute('data-qp'));
    if (qInput && ORACLE_QUICK_PROMPTS[idx]) {
      qInput.value = ORACLE_QUICK_PROMPTS[idx].text;
      qInput.focus();
    }
  }));

  const chatList = container.querySelector('[data-role="chat-list"]');
  if (chatList) chatList.scrollTop = chatList.scrollHeight;

  const askBtn = container.querySelector('[data-act="ask"]');
  const stopBtn = container.querySelector('[data-act="stop"]');
  const doAsk = async () => {
    const q = qInput?.value?.trim();
    if (!q) return;
    qInput.value = '';
    if (_oracleAbort) _oracleAbort.abort();
    const ctrl = new AbortController();
    _oracleAbort = ctrl;
    askBtn.disabled = true;
    stopBtn.style.display = 'inline-flex';

    // 先即时插入用户气泡和流式占位气泡
    const uEl = document.createElement('div');
    uEl.className = 'td-msg td-msg-user';
    uEl.textContent = q;
    const aEl = document.createElement('div');
    aEl.className = 'td-msg td-msg-assistant';
    aEl.textContent = '思考中…';
    const empty = chatList?.querySelector('.td-empty');
    if (empty) empty.remove();
    chatList?.appendChild(uEl);
    chatList?.appendChild(aEl);
    if (chatList) chatList.scrollTop = chatList.scrollHeight;

    try {
      await askOracle({
        question: q,
        store,
        chat: getChat(),
        settings: getSettings(),
        signal: ctrl.signal,
        onDelta: (_d, acc) => {
          aEl.textContent = acc;
          if (chatList) chatList.scrollTop = chatList.scrollHeight;
        },
      });
    } catch (err) {
      if (!ctrl.signal.aborted) showToast(`提问失败：${err?.message || err}`, 'error');
    } finally {
      if (_oracleAbort === ctrl) _oracleAbort = null;
      askBtn.disabled = false;
      stopBtn.style.display = 'none';
      ctx.rerender();
    }
  };

  askBtn?.addEventListener('click', doAsk);
  stopBtn?.addEventListener('click', () => _oracleAbort?.abort());
  qInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      doAsk();
    }
  });

  container.querySelector('[data-act="clear-chat"]')?.addEventListener('click', () => {
    clearOracleHistory(store);
    ctx.rerender();
  });
}
