/**
 * 对接大语言模型 (DeepSeek/OpenAI/Claude 等)
 * 采用 OpenAI 兼容协议格式进行调用
 */

const API_KEY = process.env.AI_API_KEY;
const API_BASE = process.env.AI_API_BASE || 'https://api.deepseek.com';
const MODEL = process.env.AI_MODEL || 'deepseek-chat';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url, options, maxRetries = 4) {
  let lastError;
  for (let i = 0; i < maxRetries; i++) {
    try {
      const response = await fetch(url, options);
      
      if (response.status === 429) {
        const retryDelay = 2000 + Math.random() * 1000; // 2-3s 延迟，带抖动
        console.warn(`AI 服务触发限流 (429)，正在进行第 ${i + 1} 次重试... 延迟 ${Math.floor(retryDelay)}ms`);
        await sleep(retryDelay);
        lastError = new Error(`AI 服务限流 (429): 请稍后再试 (重试了 ${maxRetries} 次仍失败)`);
        continue;
      }
      
      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`AI 服务异常: ${response.status} ${errBody}`);
      }
      
      return await response.json();
    } catch (err) {
      lastError = err;
      console.warn(`AI 请求发生错误: ${err.message}，正在进行第 ${i + 1} 次重试...`);
      if (i < maxRetries - 1) {
        await sleep(1500);
      }
    }
  }
  throw lastError || new Error('AI 请求失败且无具体错误信息');
}

export async function generateDatePlanWithAI(userA, userB, customLocs = []) {
  if (!API_KEY || API_KEY.includes('YOUR_API_KEY')) {
    throw new Error('未配置 AI API Key');
  }

  const systemPrompt = `你是一位浪漫且细心的约会规划 AI 助手。
你必须返回一个严格的、完整的、合法的 JSON 对象，严禁截断。
JSON 结构：
{
  "summary": "一句导语",
  "mergedTags": ["标签1", "标签2"],
  "restaurants": [{"name": "名", "tag": "标签", "reason": "理由", "score": 0.9, "distanceHint": "距离", "latitude": 39.9, "longitude": 116.4}],
  "spotDescriptions": [{"name": "景点名", "desc": "30-50字浓缩简介"}],
  "itinerary": [{"time": "HH:mm", "title": "地点", "detail": "建议", "latitude": 39.9, "longitude": 116.4}],
  "extras": {"budgetHint": "预算", "etiquette": ["礼仪"], "safety": ["安全"], "miniGames": ["游戏"], "followUp": ["后续"]}
}

规则：
1. **心愿优先**：itinerary 必须包含且仅按照时间顺序排列所有 customLocs。
2. **禁止截断**：控制内容长度，确保 JSON 闭合。
3. **坐标必填**：itinerary 中的每一个环节都必须包含真实的 GCJ-02 坐标（latitude 和 longitude），不得为 null 或 0。
4. **景点百科**：spotDescriptions 必须包含行程中所有景点的浓缩简介，语言要精炼、有趣。
5. **真实坐标**：使用 GCJ-02 坐标 (${userA.city})。尽量准确，例如天安门广场大约是 39.9088, 116.3975。`;

  const userPrompt = `
用户 A: ${userA.nickname}, ${userA.gender}, 城市 ${userA.city}, 兴趣 ${userA.interests}
用户 B: ${userB.nickname}, ${userB.gender}, 城市 ${userB.city}, 兴趣 ${userB.interests}
心愿地点 (必须包含):
${customLocs.map((l) => `- ${l.name}${l.time ? ` (${l.time})` : ''}`).join('\n')}`;

  try {
    const data = await fetchWithRetry(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 1500, // 增加 Token 限制，防止截断
      }),
    });

    let content = data.choices[0].message.content.trim();
    
    // 修复可能存在的 Markdown 代码块包裹
    if (content.startsWith('```')) {
      content = content.replace(/^```json\n?/, '').replace(/\n?```$/, '');
    }

    try {
      return JSON.parse(content);
    } catch (parseErr) {
      console.error('JSON 解析原始内容:', content);
      throw new Error(`AI 返回格式错误: ${parseErr.message}`);
    }
  } catch (error) {
    console.error('AI 生成方案失败:', error);
    throw error;
  }
}

/**
 * 处理用户发送的约会关键词/描述
 * 将其解析为结构化的时间和地点列表
 */
export async function parseKeywordsToLocations(message, city = '北京') {
  if (!API_KEY || API_KEY.includes('YOUR_API_KEY')) {
    throw new Error('未配置 AI API Key');
  }

  const systemPrompt = `你是一个约会行程解析专家。
你的任务是从用户的一段话中提取出约会的“时间”和“地点名称”。
如果用户没有提到具体时间，请根据逻辑合理推测。
如果用户提到了餐厅或景点，请给出具体的、真实的地点全称。

你必须返回一个严格的 JSON 对象，格式如下：
{
  "locations": [
    {
      "time": "HH:mm", 
      "name": "地点全称", 
      "type": "restaurant/spot", 
      "detail": "一句浪漫的游玩/用餐建议",
      "latitude": 39.9,
      "longitude": 116.4
    }
  ]
}
注意：
1. type 字段：餐厅填 restaurant，景点/公园/商场填 spot。
2. detail 字段：请为每个地点生成一句 20 字左右的浪漫建议或特色描述。
3. 坐标字段：必须返回真实的 GCJ-02 坐标（latitude 和 longitude），不得为 null。每一个地点的坐标必须是其真实地理位置对应的经纬度，严禁多个地点使用同一个坐标。例如，如果行程包含天安门和王府井，它们的坐标必须是不同的。
城市背景：${city}`;

  try {
    const data = await fetchWithRetry(`${API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: message },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.2,
      }),
    });

    let content = data.choices[0].message.content.trim();
    if (content.startsWith('```')) {
      content = content.replace(/^```json\n?/, '').replace(/\n?```$/, '');
    }
    return JSON.parse(content);
  } catch (error) {
    console.error('解析关键词失败:', error);
    throw error;
  }
}
