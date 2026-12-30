// 故事日历引擎：每楼时间自动更新（正则优先，LLM 轻量兜底）+ 统一时钟注入文本

import { callLLM } from '../../api/gateway.js';
import { extractJsonFromText, isRealAiMessage } from '../../core/host.js';
import { getFloorCal, saveChatStore, setFloorCal } from '../../core/storage.js';
import {
  computeWeekday,
  extractDateByRegex,
  formatCalendarDate,
  formatDaysLeft,
  getUpcomingEvents,
} from './schema.js';

export async function updateFloorCalendar({ floorIndex, chat, store, settings, signal = null } = {}) {
  const list = Array.isArray(chat) ? chat : [];
  const msg = list[floorIndex];
  if (!isRealAiMessage(msg)) return null;

  const calCfg = store?.calendar?.config || {};
  const prev = store?.calendar?.current || null;
  let snap = extractDateByRegex(msg.mes, prev, calCfg);

  // 正则没命中日期/时段且开启 LLM 兜底时，用极简 Prompt 推断一次时间变化
  if ((!snap || (!snap.month && !snap.storyDay)) && settings?.modules?.calendar?.llmFallback) {
    try {
      const prevDesc = prev
        ? `${formatCalendarDate(prev, calCfg)} ${prev.weekday || ''} ${prev.period || ''} 天气:${prev.weather || '未知'} 地点:${prev.location || '未知'}`
        : '尚无初始时间';
      const body = String(msg.mes || '')
        .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
        .replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '')
        .trim()
        .slice(0, 2000);
      const raw = await callLLM({
        module: 'calendar',
        messages: [
          {
            role: 'system',
            content: '你是故事时间记录员。根据上一轮时间和最新剧情，推断此刻最合理的时间信息，只输出一行 JSON：{"year":数字或null,"month":数字或null,"day":数字或null,"storyDay":数字或null,"period":"清晨/上午/中午/下午/傍晚/夜晚/深夜或具体时刻","weather":"简短天气","location":"简短地点"}。无明显跨日则沿用上一轮日期。不要任何解释。',
          },
          { role: 'user', content: `上一轮时间：${prevDesc}\n\n最新剧情：\n${body}` },
        ],
        temperature: 0.1,
        maxTokens: 160,
        signal,
        settingsOverride: settings,
      });
      const parsed = extractJsonFromText(raw);
      if (parsed && typeof parsed === 'object') {
        const y = Number.isFinite(Number(parsed.year)) ? Number(parsed.year) : (prev?.year ?? null);
        const m = Number.isFinite(Number(parsed.month)) ? Number(parsed.month) : (prev?.month ?? null);
        const d = Number.isFinite(Number(parsed.day)) ? Number(parsed.day) : (prev?.day ?? null);
        const sd = Number.isFinite(Number(parsed.storyDay)) ? Number(parsed.storyDay) : (prev?.storyDay ?? null);
        snap = {
          year: y,
          month: m,
          day: d,
          storyDay: sd,
          weekday: (m && d) ? computeWeekday(y || 2026, m, d, calCfg) : (prev?.weekday || ''),
          period: String(parsed.period || prev?.period || '').trim(),
          weather: String(parsed.weather || prev?.weather || '').trim(),
          location: String(parsed.location || prev?.location || '').trim(),
          rawText: '',
          source: 'llm',
        };
      }
    } catch (e) {
      console.warn('[天道仪] 日历 LLM 兜底推断跳过', e?.message || e);
    }
  }

  if (!snap) return null;
  if (!snap.weekday && snap.month && snap.day) {
    snap.weekday = computeWeekday(snap.year || 2026, snap.month, snap.day, calCfg);
  }
  snap.updatedAt = Date.now();
  setFloorCal(floorIndex, snap, { save: true });
  store.calendar.current = { ...snap };
  saveChatStore(store);
  return snap;
}

export function applyManualFloorCal(floorIndex, patch, store) {
  const calCfg = store?.calendar?.config || {};
  const chat = patch?.__chat;
  const cleanPatch = { ...patch };
  delete cleanPatch.__chat;
  const cur = (Array.isArray(chat) && getFloorCal(chat[floorIndex])) || store?.calendar?.current || {};
  const merged = {
    ...cur,
    ...cleanPatch,
    source: 'manual',
    updatedAt: Date.now(),
  };
  if (merged.month && merged.day) {
    merged.weekday = computeWeekday(merged.year || 2026, merged.month, merged.day, calCfg);
  }
  if (floorIndex >= 0) setFloorCal(floorIndex, merged, { save: true });
  store.calendar.current = { ...merged };
  saveChatStore(store);
  return merged;
}

export function buildCalendarInjectionText(store) {
  const cal = store?.calendar;
  if (!cal?.current) return '';
  const cfg = cal.config || {};
  const cur = cal.current;
  const dateStr = formatCalendarDate(cur, cfg);
  const segs = [dateStr, cur.weekday, cur.period, cur.weather ? `天气：${cur.weather}` : '', cur.location ? `地点：${cur.location}` : ''].filter(Boolean);

  const lines = [`【当前故事时间】${segs.join(' · ')}`];
  const upcoming = getUpcomingEvents(cal.events, cur, cfg, 5);
  if (upcoming.length) {
    lines.push('近期重要日程：' + upcoming.map((ev) => `${ev.name}（${ev.month}月${ev.day}日，${formatDaysLeft(ev.daysLeft)}）`).join('；'));
  }
  return lines.join('\n');
}

export function formatShortTimeLabel(store) {
  const cur = store?.calendar?.current;
  if (!cur) return '';
  return [formatCalendarDate(cur, store?.calendar?.config), cur.period].filter(Boolean).join(' ');
}
