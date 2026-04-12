/**
 * 基于双方资料的约会方案（可后续替换为真实大模型 API）
 */

function parseInterests(u) {
  try {
    return JSON.parse(u.interests || '[]');
  } catch {
    return [];
  }
}

const RESTAURANTS = [
  { name: '轻食咖啡馆', tag: '安静聊天', reason: '氛围轻松，适合第一次见面' },
  { name: '创意融合菜', tag: '仪式感', reason: '菜品有话题，不冷场' },
  { name: '日料板前', tag: '互动感', reason: '可边看边聊，节奏自然' },
  { name: '本地特色菜', tag: '城市记忆', reason: '用味道打开共同回忆' },
];

const TOPIC_SEEDS = [
  '最近一部让你上头的剧或书',
  '周末更喜欢宅家还是出门',
  '小时候最想实现的愿望',
  '如果多一天假期会怎么安排',
  '一道你拿手的菜或想学的菜',
];

export function buildDatePlan(userA, userB) {
  const city = userA.city || userB.city || '同城';
  const ia = parseInterests(userA);
  const ib = parseInterests(userB);
  const common = ia.filter((x) => ib.includes(x));
  const merged = [...new Set([...ia, ...ib])].slice(0, 8);

  const restaurants = RESTAURANTS.map((r, i) => ({
    ...r,
    score: 0.85 - i * 0.02,
    distanceHint: city === '同城' ? '建议选地铁 30 分钟内' : `「${city}」商圈 3km 内`,
  }));

  const topics = {
    icebreakers: TOPIC_SEEDS.slice(0, 4),
    basedOnCommonInterests:
      common.length > 0
        ? common.map((t) => `聊聊你们都感兴趣的「${t}」：最近有什么新发现？`)
        : ['从「最近的小确幸」开始分享一件开心事'],
    deep: ['对未来的一个小目标', '你心中理想的周末一天'],
  };

  const itinerary = [
    { time: '16:00', title: '碰头', detail: '选地标清晰、好找的门或地铁口' },
    { time: '16:30', title: '咖啡或散步', detail: '先轻松走动，缓解紧张' },
    { time: '18:00', title: '正餐', detail: restaurants[0]?.name + ' 或同类备选' },
    { time: '20:00', title: '收尾', detail: '尊重节奏，顺路再聊 20 分钟' },
  ];

  const extras = {
    budgetHint: '人均可参考 80–200 元区间，首次约会不必铺张',
    etiquette: ['提前确认忌口与辣度', '主动 AA 或提前说好请客方式', '注意手机静音，专注倾听'],
    safety: ['首次尽量选公共场所', '夜间注意回家路线', '可把行程分享给信任的人'],
    miniGames: ['「二选一」快问快答', '互相推荐一首歌当场一起听'],
    followUp: ['结束前约定下次大致时间窗口', '当晚简单报平安消息'],
  };

  return {
    summary: `基于资料：${userA.nickname} × ${userB.nickname}，同城「${city}」可优先考虑氛围型餐厅与轻量步行路线。`,
    mergedTags: merged,
    restaurants,
    topics,
    itinerary,
    extras,
    generatedAt: new Date().toISOString(),
  };
}
