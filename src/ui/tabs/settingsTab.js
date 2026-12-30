// ⚙️ 设置页签（极致清爽：首屏只管 3 个 API + 核心开关，高级参数收进折叠区）

import {
  fetchLLMModels,
  testEmbeddingConnection,
  testLLMConnection,
  testRerankConnection,
} from '../../api/gateway.js';
import { getConnectionProfiles, showToast } from '../../core/host.js';
import { refreshStaticInjections } from '../../core/injector.js';
import { exportSettingsJson, getSettings, importSettingsJson, updateSettings } from '../../core/settings.js';
import { renderInlineCalendars } from '../../modules/calendar/inline.js';
import { esc } from '../components.js';

export function renderSettingsTab(container, ctx) {
  const s = getSettings();
  const llm = s.api.llm;
  const emb = s.api.embedding;
  const rr = s.api.rerank;
  const mods = s.modules;
  const profiles = getConnectionProfiles();

  const profileOptions = profiles.length
    ? profiles.map((p) => `<option value="${esc(p.id)}" ${llm.profileId === p.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.model || p.api)})</option>`).join('')
    : `<option value="">未检测到酒馆连接配置</option>`;

  container.innerHTML = `
    <div class="td-card">
      <div class="td-row-between">
        <div>
          <strong>天道仪总开关</strong>
          <div class="td-muted">只需填好下方 3 组 API，其余默认已配好开箱即用</div>
        </div>
        <label class="td-switch"><input type="checkbox" data-bind="enabled" ${s.enabled ? 'checked' : ''}><span class="td-slider"></span></label>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>1. 通用 LLM API</span>
        <div class="td-seg" data-role="llm-mode">
          <button type="button" data-mode="direct" class="${llm.mode !== 'profile' ? 'is-active' : ''}">直连</button>
          <button type="button" data-mode="profile" class="${llm.mode === 'profile' ? 'is-active' : ''}">酒馆配置</button>
        </div>
      </div>
      <div class="td-muted">记忆、世界暗线、天意规划、日历兜底、神谕问答、MVU 纠错全部共用此 API。</div>
      ${llm.mode === 'profile'
        ? `<label class="td-label">选择酒馆连接配置文件<select class="td-select" data-api="llm.profileId">${profileOptions}</select></label>`
        : `
          <label class="td-label">API 地址（兼容 OpenAI / 火山方舟 /v3 等）<input class="td-input" data-api="llm.url" value="${esc(llm.url)}" placeholder="https://api.example.com/v1"></label>
          <label class="td-label">API Key<input class="td-input" type="password" data-api="llm.key" value="${esc(llm.key)}" placeholder="sk-..."></label>
          <div class="td-row" style="align-items:flex-end">
            <label class="td-label" style="flex:1">模型名称<input class="td-input" list="td-llm-models" data-api="llm.model" value="${esc(llm.model)}" placeholder="如 gpt-4o-mini / gemini-2.5-flash"><datalist id="td-llm-models"></datalist></label>
            <button type="button" class="td-btn td-btn-sm" data-act="fetch-models">拉取模型</button>
          </div>
        `}
      <div class="td-row">
        <button type="button" class="td-btn td-btn-sm" data-act="test-llm">测试连通</button>
        <span class="td-muted" data-msg="llm"></span>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>2. 向量 Embedding API</span>
        <span class="td-card-sub">用于语义记忆召回</span>
      </div>
      <label class="td-label">API 地址（支持 OpenAI /embeddings 与 Gemini）<input class="td-input" data-api="embedding.url" value="${esc(emb.url)}" placeholder="https://api.siliconflow.cn/v1"></label>
      <div class="td-grid-2">
        <label class="td-label">API Key<input class="td-input" type="password" data-api="embedding.key" value="${esc(emb.key)}" placeholder="sk-..."></label>
        <label class="td-label">向量模型<input class="td-input" data-api="embedding.model" value="${esc(emb.model)}" placeholder="如 BAAI/bge-m3"></label>
      </div>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-sm" data-act="test-emb">测试向量</button>
        <span class="td-muted" data-msg="emb"></span>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head">
        <span>3. 重排 Rerank API</span>
        <span class="td-card-sub">地址/Key 留空则自动复用向量 API</span>
      </div>
      <label class="td-label">API 地址（可留空复用上方）<input class="td-input" data-api="rerank.url" value="${esc(rr.url)}" placeholder="留空自动复用向量 API 地址"></label>
      <div class="td-grid-2">
        <label class="td-label">API Key（可留空复用）<input class="td-input" type="password" data-api="rerank.key" value="${esc(rr.key)}" placeholder="留空自动复用"></label>
        <label class="td-label">重排模型<input class="td-input" data-api="rerank.model" value="${esc(rr.model)}" placeholder="如 BAAI/bge-reranker-v2-m3"></label>
      </div>
      <div class="td-row">
        <button type="button" class="td-btn td-btn-sm" data-act="test-rr">测试重排</button>
        <span class="td-muted" data-msg="rr"></span>
      </div>
    </div>

    <div class="td-card">
      <div class="td-card-head"><span>核心功能开关</span></div>
      ${switchRow('destiny', '天意剧情规划', '按阶段大纲潜伏引导故事走向，自动推进', mods.destiny.enabled)}
      ${switchRow('memory', '长期记忆与向量召回', '自动总结沉淀、分层压缩与语义捞回往事', mods.memory.enabled)}
      ${switchRow('world', '世界动态与暗线', '后台推演明暗事件、势力立场、声誉与风声', mods.world.enabled)}
      ${switchRow('calendar', '故事日历与正文时间条', '每楼 AI 正文下方显示日期/时段/天气/日程', mods.calendar.enabled)}
      ${switchRow('mvu', 'MVU 变量自动纠错', '自动检测变量卡（无变量卡自动跳过零消耗）', mods.mvu.enabled)}
    </div>

    <details class="td-details">
      <summary>高级设置（常规使用无需调整）</summary>
      <div class="td-details-body">
        <div class="td-grid-2">
          <label class="td-label">保留近期全文楼数<input class="td-input" type="number" min="2" max="40" data-adv="memory.keepRecentFloors" value="${mods.memory.keepRecentFloors}"></label>
          <label class="td-label">每多少条摘要压缩<input class="td-input" type="number" min="4" max="40" data-adv="memory.compressEvery" value="${mods.memory.compressEvery}"></label>
          <label class="td-label">世界推演间隔轮数<input class="td-input" type="number" min="1" max="10" data-adv="world.evolveEvery" value="${mods.world.evolveEvery}"></label>
          <label class="td-label">入口显示方式
            <select class="td-select" data-ui="entryMode">
              <option value="fab" ${s.ui.entryMode === 'fab' ? 'selected' : ''}>悬浮球</option>
              <option value="bar" ${s.ui.entryMode === 'bar' ? 'selected' : ''}>仅输入栏图标</option>
              <option value="both" ${s.ui.entryMode === 'both' ? 'selected' : ''}>两者都显示</option>
            </select>
          </label>
          <label class="td-label">界面主题
            <select class="td-select" data-ui="theme">
              <option value="auto" ${s.ui.theme === 'auto' ? 'selected' : ''}>跟随酒馆</option>
              <option value="dark" ${s.ui.theme === 'dark' ? 'selected' : ''}>深色</option>
              <option value="light" ${s.ui.theme === 'light' ? 'selected' : ''}>浅色</option>
            </select>
          </label>
          <label class="td-label">启用向量召回
            <select class="td-select" data-adv="memory.vectorEnabled">
              <option value="true" ${mods.memory.vectorEnabled ? 'selected' : ''}>开启</option>
              <option value="false" ${!mods.memory.vectorEnabled ? 'selected' : ''}>关闭</option>
            </select>
          </label>
        </div>

        <div class="td-muted" style="font-weight:600;margin-top:4px">按模块单独指定 LLM 模型（留空则跟随全局模型）</div>
        <div class="td-grid-2">
          ${[['memory', '记忆'], ['world', '世界'], ['destiny', '天意'], ['calendar', '日历'], ['oracle', '神谕'], ['mvu', '纠错']]
            .map(([k, lbl]) => `<label class="td-label">${lbl}<input class="td-input" data-ov="${k}" value="${esc(llm.modelOverrides?.[k] || '')}" placeholder="跟随全局"></label>`)
            .join('')}
        </div>

        <div class="td-row" style="margin-top:6px">
          <button type="button" class="td-btn td-btn-sm" data-act="export-cfg">导出配置 JSON</button>
          <button type="button" class="td-btn td-btn-sm" data-act="import-cfg">导入配置 JSON</button>
        </div>
      </div>
    </details>
  `;

  // 总开关
  container.querySelector('[data-bind="enabled"]')?.addEventListener('change', (e) => {
    updateSettings({ enabled: e.target.checked });
    refreshStaticInjections();
    renderInlineCalendars();
    ctx.syncEntry();
  });

  // LLM 模式切换
  container.querySelectorAll('[data-role="llm-mode"] button').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateSettings((d) => { d.api.llm.mode = btn.getAttribute('data-mode'); return d; });
      ctx.rerender();
    });
  });

  // API 输入实时保存
  container.querySelectorAll('[data-api]').forEach((el) => {
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      const [group, field] = el.getAttribute('data-api').split('.');
      updateSettings((d) => { d.api[group][field] = el.value.trim(); return d; });
    });
  });

  // 模块开关
  container.querySelectorAll('[data-mod-toggle]').forEach((el) => {
    el.addEventListener('change', () => {
      const key = el.getAttribute('data-mod-toggle');
      updateSettings((d) => { d.modules[key].enabled = el.checked; return d; });
      refreshStaticInjections();
      renderInlineCalendars();
    });
  });

  // 高级参数
  container.querySelectorAll('[data-adv]').forEach((el) => {
    el.addEventListener('change', () => {
      const [mod, field] = el.getAttribute('data-adv').split('.');
      const val = field === 'vectorEnabled' ? el.value === 'true' : Number(el.value);
      updateSettings((d) => { d.modules[mod][field] = val; return d; });
      refreshStaticInjections();
    });
  });
  container.querySelectorAll('[data-ui]').forEach((el) => {
    el.addEventListener('change', () => {
      const key = el.getAttribute('data-ui');
      updateSettings((d) => { d.ui[key] = el.value; return d; });
      ctx.syncEntry();
      ctx.applyTheme();
    });
  });
  container.querySelectorAll('[data-ov]').forEach((el) => {
    el.addEventListener('input', () => {
      const key = el.getAttribute('data-ov');
      updateSettings((d) => { d.api.llm.modelOverrides[key] = el.value.trim(); return d; });
    });
  });

  // 拉取模型列表
  container.querySelector('[data-act="fetch-models"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const models = await fetchLLMModels();
      const dl = container.querySelector('#td-llm-models');
      if (dl) dl.innerHTML = models.map((m) => `<option value="${esc(m)}">`).join('');
      showToast(`已拉取 ${models.length} 个可用模型`, 'success');
    } catch (err) {
      showToast(`拉取失败：${err?.message || err}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 三个连通测试
  const bindTest = (act, msgKey, fn, fmtOk) => {
    container.querySelector(`[data-act="${act}"]`)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const msg = container.querySelector(`[data-msg="${msgKey}"]`);
      btn.disabled = true;
      if (msg) msg.textContent = '测试中…';
      try {
        const res = await fn();
        if (msg) msg.textContent = fmtOk(res);
      } catch (err) {
        if (msg) msg.textContent = `失败：${err?.message || err}`;
      } finally {
        btn.disabled = false;
      }
    });
  };
  bindTest('test-llm', 'llm', () => testLLMConnection(), (r) => `成功（${r.elapsedMs}ms）`);
  bindTest('test-emb', 'emb', () => testEmbeddingConnection(), (r) => `成功（${r.dimension} 维，${r.elapsedMs}ms）`);
  bindTest('test-rr', 'rr', () => testRerankConnection(), (r) => `成功（top=${r.topIndex}, score=${r.topScore}, ${r.elapsedMs}ms）`);

  // 导入导出配置
  container.querySelector('[data-act="export-cfg"]')?.addEventListener('click', () => {
    const json = exportSettingsJson();
    globalThis.navigator?.clipboard?.writeText?.(json).catch(() => {});
    showToast('配置 JSON 已复制到剪贴板', 'success');
  });
  container.querySelector('[data-act="import-cfg"]')?.addEventListener('click', () => {
    const txt = globalThis.prompt('请粘贴导出的配置 JSON：');
    if (!txt) return;
    try {
      importSettingsJson(txt);
      showToast('配置已导入', 'success');
      ctx.rerender();
      ctx.applyTheme();
      ctx.syncEntry();
    } catch (err) {
      showToast(`导入失败：${err?.message || err}`, 'error');
    }
  });
}

function switchRow(key, title, desc, checked) {
  return `
    <div class="td-row-between">
      <div><div style="font-size:12px;font-weight:500">${esc(title)}</div><div class="td-card-sub">${esc(desc)}</div></div>
      <label class="td-switch"><input type="checkbox" data-mod-toggle="${key}" ${checked ? 'checked' : ''}><span class="td-slider"></span></label>
    </div>`;
}
