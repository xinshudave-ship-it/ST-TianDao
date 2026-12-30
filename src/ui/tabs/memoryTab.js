// 📖 记忆与向量召回页签：统计面板、补建向量索引、查看压缩总述/叶子/人物/物品、召回调试透视

import { getChat, getChatId, getLatestAiFloor, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { getSettings } from '../../core/settings.js';
import { getChatStore } from '../../core/storage.js';
import { extractFloorMemory, getMemoryStats, maybeCompressMemories, tryIndexLeafVector } from '../../modules/memory/engine.js';
import { collectAllLeaves, deleteSummaryNode } from '../../modules/memory/store.js';
import { clearVectorsByScope, getLastRecallDebug, syncMissingVectors } from '../../modules/memory/vector.js';
import { formatShortTimeLabel } from '../../modules/calendar/engine.js';
import { esc } from '../components.js';

export function renderMemoryTab(container, ctx) {
  const chat = getChat();
  const store = getChatStore();
  const stats = getMemoryStats(store, chat);
  const leaves = collectAllLeaves(chat).slice().reverse();
  const sums = (store.memory?.summaries || []).slice().reverse();
  const npcs = store.memory?.npcs || [];
  const items = store.memory?.items || [];
  const recallDbg = getLastRecallDebug();

  const sumsHtml = sums.length
    ? sums.map((s) => `
      <div class="td-beat">
        <div class="td-row-between">
          <span class="td-badge">总述 L${s.level || 1} · #${s.floorRange?.[0] ?? '?'}-#${s.floorRange?.[1] ?? '?'}</span>
          <button type="button" class="td-btn td-btn-sm td-btn-danger" data-del-sum="${esc(s.id)}">删除</button>
        </div>
        <div>${esc(s.content)}</div>
      </div>`).join('')
    : `<div class="td-muted">尚未生成阶段总述，对话达到阈值后自动压缩。</div>`;

  const leavesHtml = leaves.length
    ? leaves.slice(0, 20).map((l) => `
      <div class="td-beat">
        <div class="td-row-between">
          <span class="td-muted">#${l.floor}${l.timeLabel ? ' · ' + esc(l.timeLabel) : ''}</span>
          ${l.entities?.length ? `<span class="td-card-sub">${esc(l.entities.slice(0, 4).join(' / '))}</span>` : ''}
        </div>
        <div>${esc(l.summary)}</div>
      </div>`).join('')
    : `<div class="td-empty">还没有记忆叶子。正常对话后自动提取，也可以点上方「立即总结最新楼」。</div>`;

  const npcsHtml = npcs.length
    ? npcs.map((n) => `<div class="td-row-between" style="font-size:12px"><span><strong>${esc(n.name)}</strong> ${n.role ? `<span class="td-muted">· ${esc(n.role)}</span>` : ''}</span><span class="td-muted">${esc(n.relation || n.traits || '')}</span></div>`).join('')
    : `<div class="td-muted">暂无人物档案。</div>`;

  const itemsHtml = items.length
    ? items.map((it) => `<div class="td-row-between" style="font-size:12px"><span><strong>${esc(it.name)}</strong> ${it.owner ? `<span class="td-muted">(${esc(it.owner)})</span>` : ''}</span><span class="td-badge">${esc(it.status || '持有中')}</span></div>`).join('')
    : `<div class="td-muted">暂无物品记录。</div>`;

  const hitsHtml = recallDbg.hits?.length
    ? recallDbg.hits.map((h) => `<div class="td-row-between" style="font-size:11px"><span>[${esc(h.tier)}] #${h.floor} ${esc(h.preview)}</span><span class="td-muted">emb ${h.embedScore}${h.rerankScore != null ? ` / rr ${h.rerankScore}` : ''}</span></div>`).join('')
    : `<div class="td-muted">${esc(recallDbg.status || '暂无召回记录')}</div>`;

  container.innerHTML = `
    <div class="td-card">
      <div class="td-card-head">
        <span>长期记忆总览</span>
        <span class="td-card-sub">向量模式：${esc(recallDbg.mode || 'idle')}</span>
      </div>
      <div class="td-grid-3" style="text-align:center">
        <div><strong style="font-size:16px">${stats.leafCount}</strong><div class="td-muted">楼层摘要</div></div>
        <div><strong style="font-size:16px">${stats.summaryCount}</strong><div class="td-muted">阶段总述</div></div>
        <div><strong style="font-size:16px">${stats.npcCount} / ${stats.itemCount}</strong><div class="td-muted">人物 / 物品</div></div>
      </div>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-primary td-btn-sm" data-act="summarize-now">立即总结最新楼</button>
        <button type="button" class="td-btn td-btn-sm" data-act="compress-now">立即压缩总述</button>
        <button type="button" class="td-btn td-btn-sm" data-act="sync-vec">补建向量索引</button>
        <button type="button" class="td-btn td-btn-sm td-btn-danger" data-act="clear-vec" style="margin-left:auto">清空向量库</button>
      </div>
    </div>

    <details class="td-details">
      <summary>最近一次向量召回透视（${recallDbg.hits?.length || 0} 条命中）</summary>
      <div class="td-details-body">${hitsHtml}</div>
    </details>

    <details class="td-details" open>
      <summary>阶段总述（${sums.length}）</summary>
      <div class="td-details-body">${sumsHtml}</div>
    </details>

    <details class="td-details" open>
      <summary>人物与物品档案（${npcs.length} 人 / ${items.length} 物）</summary>
      <div class="td-details-body">
        <div class="td-muted" style="font-weight:600">人物</div>${npcsHtml}
        <div class="td-muted" style="font-weight:600;margin-top:6px">物品</div>${itemsHtml}
      </div>
    </details>

    <details class="td-details">
      <summary>楼层记忆叶子（显示最近 20 / 共 ${leaves.length} 条）</summary>
      <div class="td-details-body">${leavesHtml}</div>
    </details>
  `;

  container.querySelector('[data-act="summarize-now"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const floor = getLatestAiFloor(getChat());
    if (floor < 0) return showToast('暂无可总结的 AI 楼层', 'warn');
    btn.disabled = true;
    try {
      const s = getSettings();
      const curChat = getChat();
      const leaf = await extractFloorMemory({ floorIndex: floor, chat: curChat, store, timeLabel: formatShortTimeLabel(store), settings: s });
      if (leaf) await tryIndexLeafVector(getChatId() || 'default', leaf, curChat[floor]?.mes || '', s);
      refreshStaticInjections();
      showToast(`已总结 #${floor} 楼记忆`, 'success');
      ctx.rerender();
    } catch (err) {
      showToast(`总结失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('[data-act="compress-now"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const node = await maybeCompressMemories({ chat: getChat(), store, settings: getSettings(), force: true });
      if (!node) return showToast('未压缩的摘要不足 3 条，暂不压缩', 'info');
      refreshStaticInjections();
      showToast('已生成新的阶段总述', 'success');
      ctx.rerender();
    } catch (err) {
      showToast(`压缩失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('[data-act="sync-vec"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await syncMissingVectors(getChatId() || 'default', getChat(), { settingsOverride: getSettings() });
      showToast(`向量同步完成：新增 ${res.indexed} 条，跳过 ${res.skipped} 条`, 'success');
    } catch (err) {
      showToast(`补建向量失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('[data-act="clear-vec"]')?.addEventListener('click', async () => {
    if (!globalThis.confirm('确认清空当前聊天的本地向量索引？')) return;
    await clearVectorsByScope(getChatId() || 'default');
    showToast('已清空本聊天向量索引', 'info');
  });

  container.querySelectorAll('[data-del-sum]').forEach((btn) => btn.addEventListener('click', () => {
    if (deleteSummaryNode(store, btn.getAttribute('data-del-sum'))) {
      refreshStaticInjections();
      ctx.rerender();
    }
  }));
}
