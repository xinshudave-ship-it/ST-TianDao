// 世界状态注入文本构建器（移植自世界引擎的人话判词体系，确保正文模型易懂自然）

import { getUserName } from '../../core/host.js';

const REP_DIM_NAME = {
  authority: '官方与权力圈层',
  common: '公众与民间圈层',
  shadow: '非正式与地下圈层',
  circuit: '行业与专业圈层',
};

const REP_VERDICT = {
  authority: {
    天怒人怨: '普遍将其视为严重威胁，可能主动采取限制或追责行动',
    声名狼藉: '评价明显负面，对其保持警惕并倾向限制合作',
    默默无闻: '缺乏了解，尚未形成明确评价',
    受人尊敬: '评价总体正面，愿意给予一定信任与合作机会',
    万众敬仰: '高度认可其能力与影响力，愿意优先支持',
  },
  common: {
    天怒人怨: '公众普遍回避、抵制或公开反对',
    声名狼藉: '公众评价明显负面，缺乏信任',
    默默无闻: '公众缺乏了解，尚未形成广泛评价',
    受人尊敬: '公众评价总体正面，具备一定信任度',
    万众敬仰: '评价高度正面，具有广泛认同与号召力',
  },
  shadow: {
    天怒人怨: '被视为严重威胁，可能主动排斥或针对',
    声名狼藉: '评价负面，缺乏合作意愿并保持防备',
    默默无闻: '尚未进入视线，没有明确评价',
    受人尊敬: '总体正面，愿意提供有限合作或消息支持',
    万众敬仰: '高度认可其地位，具有较强协调动员能力',
  },
  circuit: {
    天怒人怨: '极度负面，可能取消合作或排除在外',
    声名狼藉: '评价负面，对其专业可靠性缺乏信任',
    默默无闻: '业内尚未形成明确评价',
    受人尊敬: '认可其专业能力与表现，愿意合作',
    万众敬仰: '高度认可其贡献，视为重要参考对象',
  },
};

const STATUS_VERDICT = {
  鼎盛: '资源充足、协作顺畅，行动能力极强',
  稳固: '结构稳定，正常推进既定事务',
  倾轧: '内部分歧明显，决策与执行效率下降',
  困顿: '资源紧张或受外部限制，抗风险能力弱',
  衰落: '持续流失资源或影响范围，稳定性下降',
  瓦解: '组织接近解体，运作能力极弱',
};

const RELATION_VERDICT = {
  血盟: '高度信任的长期盟友，优先提供支持',
  盟友: '稳定合作，愿在共同利益上支援并共享信息',
  友好: '倾向合作，愿提供有限便利',
  中立: '暂无明确倾向，依自身利益决定行动',
  冷淡: '保持距离，合作意愿较低',
  敌对: '公开对立，可能施压阻碍或正面冲突',
  世仇: '持续强烈敌对，可能采取长期针对行动',
};

const CLIMATE_VERDICT = {
  繁荣: '市场活跃，流通顺畅',
  平稳: '市面运行正常，仅有常规波动',
  衰退: '活动减少，部分资源供应趋紧',
  动荡: '秩序不稳，价格与供应剧烈波动',
};

const WIND_TYPE_NAMES = {
  announcement: '公告',
  report: '消息',
  rumor: '流言',
  sentiment: '舆情',
};

export function buildWorldInjectionText(worldState, { maxChars = 3600 } = {}) {
  if (!worldState || (worldState.round <= 0 && !worldState.events?.length && !worldState.factions?.length)) {
    return '';
  }
  const userName = getUserName();
  const lines = [
    '【世界局势与背后暗流（供环境氛围与NPC行为参考，勿机械报账）】',
    `演进轮次：第 ${worldState.round || 0} 轮`,
    `整体态势：${worldState.worldDigest || '平稳发展中'}`,
  ];

  // 事件链（明线 + 暗线区分标记）
  const events = Array.isArray(worldState.events) ? worldState.events : [];
  if (events.length) {
    lines.push('进行中的事件与暗线：');
    for (const e of events) {
      const vis = e.visibility === 'dark' ? '暗线' : '明线';
      const tp = e.type === 'progress' ? '推进' : '冲突';
      lines.push(`- [${vis}·${tp} Lv.${e.level || 1}] ${e.name}（${e.stage}）${e.detail ? '：' + e.detail : ''}`);
    }
  }

  // 势力
  const factions = Array.isArray(worldState.factions) ? worldState.factions : [];
  if (factions.length) {
    lines.push('相关势力与立场：');
    for (const f of factions) {
      const stDesc = STATUS_VERDICT[f.status] || f.status || '状态不明';
      const relDesc = RELATION_VERDICT[f.relation] || f.relation || '中立';
      const goal = f.currentGoal ? `，当前目标：${f.currentGoal}` : '';
      lines.push(`- ${f.name}：${stDesc}；对${userName}${f.relation || '中立'}（${relDesc}）${goal}`);
    }
  }

  // 风声（优先高影响力 Lv.2+）
  const winds = (worldState.winds || []).filter((w) => (w.level || 1) >= 2).slice(-6);
  if (winds.length) {
    lines.push('公开信息与市井风声：' + winds.map((w) => `[${WIND_TYPE_NAMES[w.type] || '流言'}·${w.scope || '局部'}] ${w.content}`).join('；'));
  }

  // 声誉（跳过全部默默无闻，节省 token）
  const rep = worldState.reputation || {};
  const notableReps = ['authority', 'common', 'shadow', 'circuit']
    .filter((k) => rep[k] && rep[k] !== '默默无闻')
    .map((k) => `${REP_DIM_NAME[k]}${rep[k]}（${REP_VERDICT[k]?.[rep[k]] || ''}）`);
  if (notableReps.length) {
    lines.push('社会评价：' + notableReps.join('；'));
  }

  // 经济
  const econ = worldState.economy || {};
  if ((econ.climate && econ.climate !== '平稳') || econ.signals?.length) {
    const sig = (econ.signals || []).map((s) => `${s.summary}（${s.scope}）`).join('；');
    lines.push(`经济气候：${econ.climate || '平稳'}（${CLIMATE_VERDICT[econ.climate] || CLIMATE_VERDICT['平稳']}）${sig ? '；' + sig : ''}`);
  }

  // 幕后暗流
  if (worldState.secretFlows?.length) {
    lines.push('未公开暗流（仅作为角色不知情但可能产生间接影响的因素）：' +
      worldState.secretFlows.map((s) => `${s.actor}正在${s.action}（暴露度${s.exposure || 0}%）`).join('；'));
  }

  const text = lines.join('\n');
  return maxChars > 0 && text.length > maxChars ? text.slice(0, maxChars) : text;
}
