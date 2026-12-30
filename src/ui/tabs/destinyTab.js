// 🎯 天意规划页签：一句话生成整局路线图 + 阶段高亮 + 引导强度三档 + 锁定/手动推进/编辑

import { DESTINY_INTENSITIES } from '../../constants.js';
import { getActiveWorldInfoText, getChat, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { getSettings, updateSettings } from '../../core/settings.js';
import { getChatStore, saveChatStore } from '../../core/storage.js';
import { buildCalendarInjectionText } from '../../modules/calendar/engine.js';
import { generateDestinyPlan, judgeDestinyProgress } from '../../modules/destiny/engine.js';
import {
  advanceDestinyCursor,
  deleteDestinyBeat,
  normalizeDestinyPlan,
  reorderDestinyBeats,
  setDestinyCursor,
  toggleDestinyLock,
  upsertDestinyBeat,
} from '../../modules/destiny/schema.js';
import { buildMemorySummaryPrompt } from '../../modules/memory/engine.js';
import { buildWorldInjectionText } from '../../modules/world/inject.js';
import { esc, ICONS } from '../components.js';

export function renderDestinyTab(container, ctx) {
  const s = getSettings();
  const store = getChatStore();
  const plan = normalizeDestinyPlan(store.destiny);
  const intensity = s.modules?.destiny?.intensity || 'steady';

  const intensityBtns = Object.entries(DESTINY_INTENSITIES)
    .map(([k, v]) => `<button type="button" data-int="${k}" class="${intensity === k ? 'is-active' : ''}" title="${esc(v.desc)}">${esc(v.label)}</button>`)
    .join('');

  const beatsHtml = plan.beats.length
    ? plan.beats.map((b, i) => {
        const isActive = i === plan.cursor;
        const isDone = i < plan.cursor;
        const statusBadge = isActive
          ? `<span class="td-badge">当前天意</span>`
          : isDone
            ? `<span class="td-badge td-badge-ok">已达成</span>`
            : `<span class="td-badge">待到来</span>`;
        return `
          <div class="td-beat ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}" data-beat-id="${esc(b.id)}">
            <div class="td-row-between">
              <div class="td-row">
                <strong>${i + 1}. ${esc(b.title)}</strong>
                ${b.timeHint ? `<span class="td-muted">${esc(b.timeHint)}</span>` : ''}
                ${b.type ? `<span class="td-badge">${esc(b.type)}</span>` : ''}
              </div>
              ${statusBadge}
            </div>
            ${b.direction ? `<div>${esc(b.direction)}</div>` : ''}
            ${b.milestone ? `<div class="td-muted">落点：${esc(b.milestone)}</div>` : ''}
            ${b.subtext ? `<div class="td-muted" style="font-style:italic">${esc(b.subtext)}</div>` : ''}
            <div class="td-row" style="margin-top:2px">
              ${!isActive ? `<button type="button" class="td-btn td-btn-sm" data-act="jump" data-idx="${i}">设为当前</button>` : ''}
              <button type="button" class="td-btn td-btn-sm" data-act="up" data-idx="${i}" ${i === 0 ? 'disabled' : ''}>上移</button>
              <button type="button" class="td-btn td-btn-sm" data-act="down" data-idx="${i}" ${i === plan.beats.length - 1 ? 'disabled' : ''}>下移</button>
              <button type="button" class="td-btn td-btn-sm td-btn-danger" data-act="del" data-id="${esc(b.id)}">删除</button>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="td-empty">还没有天意规划。在下方输入你的设想（比如一段剧情弧线甚至整局主线），AI 会生成阶段路线图并默默引导故事按这个方向走。</div>`;

  container.innerHTML = `
    <div class="td-card">
      <div class="td-card-head">
        <span>天意引导强度</span>
        <div class="td-seg" data-role="intensity">${intensityBtns}</div>
      </div>
      <div class="td-muted">${esc(DESTINY_INTENSITIES[intensity]?.desc || '')}</div>
      <div class="td-row-between">
        <span class="td-muted">${plan.lastJudgeNote ? esc(plan.lastJudgeNote) : '回复后自动检测当前阶段是否达成'}</span>
        <div class="td-row">
          <button type="button" class="td-btn td-btn-sm" data-act="toggle-lock" title="锁定后不会自动推进游标">
            ${plan.locked ? `${ICONS.lock} 已锁定` : `${ICONS.unlock} 未锁定`}
          </button>
          <button type="button" class="td-btn td-btn-sm" data-act="advance" ${!plan.beats.length || plan.cursor >= plan.beats.length ? 'disabled' : ''}>推进下一拍</button>
          <button type="button" class="td-btn td-btn-sm" data-act="judge" ${!plan.beats.length ? 'disabled' : ''}>立即判定</button>
        </div>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>规划或续写路线图</span>
        <span class="td-card-sub">填好通用 LLM API 即可生成</span>
      </div>
      <textarea class="td-textarea" data-role="idea" placeholder="写下你想经历的剧情走向、氛围、结局或某段篇幅的设想。例如：先在学院平稳相处建立信任，秋祭时暗线势力露出破绽，期末前迎来一次关键抉择。"></textarea>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-primary" data-act="gen-replace">生成新规划</button>
        <button type="button" class="td-btn" data-act="gen-append" ${!plan.beats.length ? 'disabled' : ''}>续写后续阶段</button>
        <button type="button" class="td-btn td-btn-sm" data-act="add-manual">手动新增一拍</button>
        ${plan.beats.length ? `<button type="button" class="td-btn td-btn-sm td-btn-danger" data-act="clear-plan" style="margin-left:auto">清空规划</button>` : ''}
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>${esc(plan.title || '当前天意路线图')}</span>
        <span class="td-card-sub">${plan.beats.length ? `${Math.min(plan.cursor + 1, plan.beats.length)}/${plan.beats.length}` : '0 阶段'}</span>
      </div>
      ${plan.premise ? `<div class="td-muted">主轴：${esc(plan.premise)}</div>` : ''}
      ${plan.tone ? `<div class="td-muted">基调：${esc(plan.tone)}${plan.taboos ? ` · 避讳：${esc(plan.taboos)}` : ''}</div>` : ''}
      <div class="td-col">${beatsHtml}</div>
    </div>
  `;

  // 引导强度切换
  container.querySelectorAll('[data-role="intensity"] button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-int');
      updateSettings((d) => { d.modules.destiny.intensity = val; return d; });
      refreshStaticInjections();
      ctx.rerender();
    });
  });

  const ideaEl = container.querySelector('[data-role="idea"]');
  const runGen = async (mode) => {
    const idea = ideaEl?.value?.trim() || '';
    const genBtns = container.querySelectorAll('[data-act="gen-replace"], [data-act="gen-append"]');
    genBtns.forEach((b) => { b.disabled = true; });
    try {
      const chat = getChat();
      const wi = await getActiveWorldInfoText({ includeMvuRules: false, maxChars: 1200 });
      await generateDestinyPlan({
        userIdea: idea,
        mode,
        chat,
        store,
        memoryText: buildMemorySummaryPrompt(store, chat),
        worldText: buildWorldInjectionText(store.world, { maxChars: 1200 }),
        calendarText: buildCalendarInjectionText(store),
        worldInfoText: wi,
        settings: getSettings(),
      });
      refreshStaticInjections();
      showToast(mode === 'append' ? '已续写天意后续阶段' : '新的天意规划已生效', 'success');
      ctx.rerender();
    } catch (e) {
      showToast(`生成失败：${e?.message || e}`, 'error');
    } finally {
      genBtns.forEach((b) => { b.disabled = false; });
    }
  };

  container.querySelector('[data-act="gen-replace"]')?.addEventListener('click', () => runGen('replace'));
  container.querySelector('[data-act="gen-append"]')?.addEventListener('click', () => runGen('append'));

  container.querySelector('[data-act="toggle-lock"]')?.addEventListener('click', () => {
    store.destiny = toggleDestinyLock(store.destiny);
    saveChatStore(store);
    ctx.rerender();
  });

  container.querySelector('[data-act="advance"]')?.addEventListener('click', () => {
    store.destiny = advanceDestinyCursor(store.destiny);
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  });

  container.querySelector('[data-act="judge"]')?.addEventListener('click', async () => {
    try {
      const res = await judgeDestinyProgress({ chat: getChat(), store, settings: getSettings() });
      refreshStaticInjections();
      if (res.status === 'advanced') showToast(`已达成《${res.fromTitle}》，推进至下一阶段`, 'success');
      else if (res.status === 'hold') showToast(`当前仍处于《${res.currentTitle}》`, 'info');
      else showToast('当前无需判定或已锁定', 'info');
      ctx.rerender();
    } catch (e) {
      showToast(`判定失败：${e?.message || e}`, 'error');
    }
  });

  container.querySelector('[data-act="add-manual"]')?.addEventListener('click', () => {
    const title = globalThis.prompt('输入新阶段标题：');
    if (!title?.trim()) return;
    const direction = globalThis.prompt('输入该阶段的发展方向（可留空）：') || '';
    const milestone = globalThis.prompt('输入达成标准（可留空）：') || '';
    store.destiny = upsertDestinyBeat(store.destiny, { title: title.trim(), direction: direction.trim(), milestone: milestone.trim() });
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  });

  container.querySelector('[data-act="clear-plan"]')?.addEventListener('click', () => {
    if (!globalThis.confirm('确认清空当前聊天的天意规划？')) return;
    store.destiny = normalizeDestinyPlan({});
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  });

  container.querySelectorAll('[data-act="jump"]').forEach((b) => b.addEventListener('click', () => {
    store.destiny = setDestinyCursor(store.destiny, Number(b.getAttribute('data-idx')));
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  }));

  container.querySelectorAll('[data-act="up"]').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.getAttribute('data-idx'));
    store.destiny = reorderDestinyBeats(store.destiny, i, i - 1);
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  }));

  container.querySelectorAll('[data-act="down"]').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.getAttribute('data-idx'));
    store.destiny = reorderDestinyBeats(store.destiny, i, i + 1);
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  }));

  container.querySelectorAll('[data-act="del"]').forEach((b) => b.addEventListener('click', () => {
    store.destiny = deleteDestinyBeat(store.destiny, b.getAttribute('data-id'));
    saveChatStore(store);
    refreshStaticInjections();
    ctx.rerender();
  }));
}
