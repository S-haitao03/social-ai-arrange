import { generateDatePlanWithAI } from './aiService.js';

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

const EXTRAS = {
  budgetHint: '人均可参考 80–200 元区间，首次约会不必铺张',
  etiquette: ['提前确认忌口与辣度', '主动 AA 或提前说好请客方式', '注意手机静音，专注倾听'],
  safety: ['首次尽量选公共场所', '夜间注意回家路线', '可把行程分享给信任的人'],
  miniGames: ['「二选一」快问快答', '互相推荐一首歌当场一起听'],
  followUp: ['结束前约定下次大致时间窗口', '当晚简单报平安消息'],
};

export async function buildDatePlan(userA, userB, customLocs = []) {
  try {
    // 优先尝试 AI 生成
    const aiPlan = await generateDatePlanWithAI(userA, userB, customLocs);
    return {
      ...aiPlan,
      generatedAt: new Date().toISOString(),
      isAI: true,
    };
  } catch (err) {
    console.warn('AI 生成失败，切换为本地降级逻辑:', err.message);
    // 以下为本地降级逻辑 (原有逻辑)
    const city = userA.city || userB.city || '同城';
    const ia = parseInterests(userA);
    const ib = parseInterests(userB);
    const common = ia.filter((x) => ib.includes(x));
    const merged = [...new Set([...ia, ...ib])].slice(0, 8);

    // 如果有自定义地点，将其置顶
    const customRests = customLocs
      .filter((l) => l.type === 'restaurant')
      .map((l) => ({
        name: l.name,
        tag: '自定义推荐',
        reason: '你们标记过想去的地方',
        score: 1.0,
        distanceHint: '按计划前往',
      }));

    const baseRestaurants = RESTAURANTS.map((r, i) => ({
      ...r,
      score: 0.85 - i * 0.02,
      distanceHint: city === '同城' ? '建议选地铁 30 分钟内' : `「${city}」商圈 3km 内`,
    }));

    const restaurants = [...customRests, ...baseRestaurants].slice(0, 5);

    const customSpots = customLocs.filter((l) => l.type === 'spot').map((l) => l.name);

    const spotDescriptions = customSpots.map(name => ({
      name,
      desc: `位于 ${city} 的人气地点，适合与心爱的人一起漫步，留下美好回忆。`
    }));

    if (spotDescriptions.length === 0) {
      spotDescriptions.push({ name: '约会圣地', desc: '每一个角落都散发着浪漫气息，是享受二人世界的绝佳选择。' });
    }

    // 本地降级时根据心愿地点生成行程，而不是显示硬编码的默认值
    let itinerary = [];
    const baseLat = userA.latitude || 39.9088;
    const baseLon = userA.longitude || 116.3975;

    if (customLocs.length > 0) {
      // 按照时间排序
      const sortedLocs = [...customLocs].sort((a, b) => {
        const timeA = a.time || '00:00';
        const timeB = b.time || '00:00';
        return timeA.localeCompare(timeB);
      });

      itinerary = sortedLocs.map((loc, idx) => ({
        time: loc.time || (idx === 0 ? '14:00' : '18:00'),
        title: loc.name,
        detail: loc.detail || (loc.type === 'restaurant' ? '享受美食时光' : '打卡心愿地点'),
        // 如果有坐标则用坐标，没有则在基准点附近偏移
        latitude: Number(loc.latitude) || (baseLat + idx * 0.01),
        longitude: Number(loc.longitude) || (baseLon + idx * 0.015)
      }));
    } else {
      // 没有任何心愿地点时的兜底
      const firstRest = restaurants[0]?.name || '特色餐厅';
      itinerary = [
        { 
          time: '15:30', 
          title: '起点: 城市探索', 
          detail: `在 ${city} 开启浪漫的一天`,
          latitude: baseLat,
          longitude: baseLon
        },
        { 
          time: '18:30', 
          title: '正餐: ' + firstRest, 
          detail: `预约 ${firstRest}，开始美食之旅`,
          latitude: baseLat + 0.02,
          longitude: baseLon + 0.03
        }
      ];
    }

    return {
      summary: `AI 暂时休息，已为您生成基础行程：${userA.nickname} × ${userB.nickname}${
        customLocs.length > 0 ? `（包含 ${customLocs.length} 个心愿地点）` : ''
      }。建议在「${city}」开启约会。`,
      mergedTags: merged,
      restaurants,
      spotDescriptions,
      itinerary,
      extras: EXTRAS,
      generatedAt: new Date().toISOString(),
      isAI: false,
    };
  }
}
