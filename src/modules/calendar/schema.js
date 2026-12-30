// 故事日历数据模型：支持标准公历与自定义架空纪年、零成本正则时间抽取、日程倒计时计算

export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const CN_WEEKDAY_MAP = {
  '一': '周一', '二': '周二', '三': '周三', '四': '周四', '五': '周五', '六': '周六', '日': '周日', '天': '周日',
};
const PERIOD_WORDS = ['凌晨', '清晨', '拂晓', '早上', '上午', '正午', '中午', '午后', '下午', '黄昏', '傍晚', '入夜', '晚上', '夜晚', '深夜', '子夜'];
const WEATHER_WORDS = ['暴风雨', '暴雨', '雷阵雨', '阵雨', '小雨', '细雨', '中雨', '大雨', '雨夹雪', '暴雪', '大雪', '小雪', '飘雪', '雪', '雨', '浓雾', '大雾', '雾霾', '雾', '沙尘', '冰雹', '阴天', '阴', '多云', '晴朗', '晴天', '微风', '大风', '狂风', '晴'];

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInMonth(year, month, calConfig = {}) {
  if (calConfig?.mode === 'custom') {
    return Math.max(1, Number(calConfig.daysPerMonth) || 30);
  }
  const m = Number(month);
  if (m === 2) return isLeapYear(Number(year) || 2026) ? 29 : 28;
  if ([4, 6, 9, 11].includes(m)) return 30;
  return 31;
}

export function getYearLength(year, calConfig = {}) {
  if (calConfig?.mode === 'custom') {
    return Math.max(1, (Number(calConfig.monthsPerYear) || 12) * (Number(calConfig.daysPerMonth) || 30));
  }
  return isLeapYear(Number(year) || 2026) ? 366 : 365;
}

export function dayOfYear(month, day, year = 2026, calConfig = {}) {
  const mMax = calConfig?.mode === 'custom' ? (Number(calConfig.monthsPerYear) || 12) : 12;
  const m = Math.max(1, Math.min(mMax, Number(month) || 1));
  let total = 0;
  for (let i = 1; i < m; i++) total += getDaysInMonth(year, i, calConfig);
  return total + Math.max(1, Number(day) || 1);
}

export function computeWeekday(year, month, day, calConfig = {}) {
  if (calConfig?.mode === 'custom') {
    const names = Array.isArray(calConfig.weekdayNames) && calConfig.weekdayNames.length
      ? calConfig.weekdayNames
      : ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const doy = dayOfYear(month, day, year, calConfig);
    return names[(doy - 1) % names.length];
  }
  const d = new Date(Number(year) || 2026, (Number(month) || 1) - 1, Number(day) || 1);
  if (Number.isNaN(d.getTime())) return '';
  return WEEKDAYS[d.getDay()];
}

// 零成本优先从正文/状态栏识别日期、星期、时段、天气与地点
export function extractDateByRegex(rawText, prev = null, calConfig = {}) {
  const text = String(rawText || '')
    .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '');
  if (!text.trim()) return null;

  let hitAny = false;
  const result = {
    year: prev?.year ?? null,
    month: prev?.month ?? null,
    day: prev?.day ?? null,
    storyDay: prev?.storyDay ?? null,
    weekday: prev?.weekday || '',
    period: '',
    weather: '',
    location: '',
    rawText: '',
    source: 'regex',
  };

  // 1. 完整公历日期 2026年5月14日 / 2026-05-14 / 2026/5/14
  const fullDate = text.match(/(\d{4})\s*[年\-/]\s*(\d{1,2})\s*[月\-/]\s*(\d{1,2})\s*日?/);
  if (fullDate) {
    const y = Number(fullDate[1]);
    const m = Number(fullDate[2]);
    const d = Number(fullDate[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      result.year = y;
      result.month = m;
      result.day = d;
      result.rawText = fullDate[0].trim();
      hitAny = true;
    }
  } else {
    // 2. 月日 5月14日
    const mdMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    if (mdMatch) {
      const m = Number(mdMatch[1]);
      const d = Number(mdMatch[2]);
      const mMax = calConfig?.mode === 'custom' ? (Number(calConfig.monthsPerYear) || 12) : 12;
      if (m >= 1 && m <= mMax && d >= 1 && d <= 31) {
        result.month = m;
        result.day = d;
        result.rawText = mdMatch[0].trim();
        hitAny = true;
      }
    }
  }

  // 3. 故事相对天数 第3天 / Day 5
  const dayMatch = text.match(/第\s*(\d{1,5})\s*天|Day\s*(\d{1,5})/i);
  if (dayMatch) {
    const sd = Number(dayMatch[1] || dayMatch[2]);
    if (Number.isFinite(sd) && sd > 0) {
      result.storyDay = sd;
      if (!result.rawText) result.rawText = `第${sd}天`;
      hitAny = true;
    }
  }

  // 4. 星期
  const wkMatch = text.match(/(?:星期|周|礼拜)([一二三四五六日天])/);
  if (wkMatch) {
    result.weekday = CN_WEEKDAY_MAP[wkMatch[1]] || '';
    hitAny = true;
  } else if (result.month && result.day && (fullDate || result.year)) {
    result.weekday = computeWeekday(result.year || 2026, result.month, result.day, calConfig);
  }

  // 5. 常见时间点（如 14:30 / 下午3点）与时段词
  const clockMatch = text.match(/(?:时间[：:\s]*)?([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)/);
  if (clockMatch) {
    const hh = Number(clockMatch[1]);
    const mm = clockMatch[2];
    const autoPeriod = hh < 6 ? '凌晨' : hh < 9 ? '清晨' : hh < 12 ? '上午' : hh < 14 ? '中午' : hh < 18 ? '下午' : hh < 22 ? '夜晚' : '深夜';
    result.period = `${String(hh).padStart(2, '0')}:${mm} ${autoPeriod}`;
    hitAny = true;
  } else {
    for (const pw of PERIOD_WORDS) {
      if (text.includes(pw)) {
        result.period = pw;
        break;
      }
    }
  }

  // 6. 天气（优先从「天气：xx」字段提取，再回退常见天气词）
  const weatherLabel = text.match(/天气[：:\s]+([^\s，。；,\n|｜]{1,6})/);
  if (weatherLabel) {
    result.weather = weatherLabel[1].trim();
  } else {
    for (const w of WEATHER_WORDS) {
      if (text.includes(w)) {
        result.weather = w;
        break;
      }
    }
  }

  // 7. 地点字段（如 地点：咖啡馆 / 位置：教学楼）
  const locMatch = text.match(/(?:地点|位置|场景)[：:\s]+([^\s\n|｜,，。；]{1,18})/);
  if (locMatch) {
    result.location = locMatch[1].trim();
  }

  if (!hitAny && !result.period && !result.location) return null;
  if (!result.period && prev?.period) result.period = prev.period;
  if (!result.weather && prev?.weather) result.weather = prev.weather;
  if (!result.location && prev?.location) result.location = prev.location;
  if (!result.rawText && result.storyDay) result.rawText = `第${result.storyDay}天`;
  return result;
}

export function formatCalendarDate(snap, calConfig = {}) {
  if (!snap) return '时间未标注';
  const era = calConfig?.mode === 'custom' && calConfig.eraName ? calConfig.eraName : '';
  if (snap.month && snap.day) {
    const yPrefix = snap.year ? `${era ? era + ' ' : ''}${snap.year}年` : (era ? `${era} ` : '');
    return `${yPrefix}${snap.month}月${snap.day}日`;
  }
  if (snap.storyDay) return `第${snap.storyDay}天`;
  return snap.rawText || '时间未标注';
}

// 计算某日程距当前故事日期还有多少天（<0 进行中，0 今天，>0 倒计时）
export function daysUntilEvent(ev, currentSnap, calConfig = {}) {
  if (!ev || !currentSnap?.month || !currentSnap?.day) return null;
  const year = currentSnap.year || 2026;
  const total = getYearLength(year, calConfig);
  const curDoy = dayOfYear(currentSnap.month, currentSnap.day, year, calConfig);
  const evStart = dayOfYear(ev.month, ev.day, year, calConfig);
  const span = Math.max(1, Number(ev.days) || 1);

  // 判断是否正在持续期内（含跨年）
  for (let offset = 0; offset < span; offset++) {
    const d = ((evStart - 1 + offset) % total) + 1;
    if (d === curDoy) return offset === 0 ? 0 : -1;
  }

  let diff = evStart - curDoy;
  if (diff < 0) diff += total;
  return diff;
}

export function getUpcomingEvents(events, currentSnap, calConfig = {}, limit = 5) {
  if (!Array.isArray(events) || !events.length || !currentSnap?.month || !currentSnap?.day) {
    return [];
  }
  return events
    .map((ev) => ({ ...ev, daysLeft: daysUntilEvent(ev, currentSnap, calConfig) }))
    .filter((x) => x.daysLeft !== null && Number.isFinite(x.daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft || (a.month - b.month) || (a.day - b.day))
    .slice(0, limit);
}

export function formatDaysLeft(d) {
  if (d === -1) return '进行中';
  if (d === 0) return '今天';
  return `还有 ${d} 天`;
}
