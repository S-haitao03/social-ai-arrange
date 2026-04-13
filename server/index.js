import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import {
  db,
  ensureUser,
  getUserById,
  updateUser,
  createSession,
  getSessionUser,
  activePartnershipForUser,
  otherUserInPartnership,
} from './db.js';
import { buildDatePlan } from './planService.js';
import { generateDatePlanWithAI, parseKeywordsToLocations } from './aiService.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

function auth(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || req.query.token;
  const user = getSessionUser(token);
  if (!user) {
    return res.status(401).json({ error: '未登录或会话已过期' });
  }
  req.user = user;
  req.token = token;
  next();
}

function publicUser(u) {
  if (!u) return null;
  let interests = [];
  try {
    interests = JSON.parse(u.interests || '[]');
  } catch {
    interests = [];
  }
  return {
    id: u.id,
    nickname: u.nickname,
    avatar: u.avatar,
    gender: u.gender,
    bio: u.bio,
    city: u.city,
    interests,
    latitude: u.latitude,
    longitude: u.longitude,
    inviteCode: u.invite_code,
  };
}

function oppositeGender(g) {
  if (g === 'male') return 'female';
  if (g === 'female') return 'male';
  return null;
}

/** 登录：开发环境用 code 作为 openid；生产应对接 wx.login + code2Session */
app.post('/api/auth/login', (req, res) => {
  const { code } = req.body || {};
  const openid = code && String(code).trim() ? `dev_${code}` : `anon_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const user = ensureUser(openid);
  const { token } = createSession(user.id);
  res.json({ token, user: publicUser(user) });
});

app.get('/api/user/profile', auth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

const DEFAULT_AVATARS = {
  male: 'https://api.dicebear.com/7.x/avataaars/png?seed=Felix&backgroundColor=b6e3f4',
  female: 'https://api.dicebear.com/7.x/avataaars/png?seed=Aneka&backgroundColor=ffdfbf',
  unknown: 'https://mmbiz.qpic.cn/mmbiz/icTdbqMLcApXxLWJlLpvIjQpLp6Ev0p0z/0?wx_fmt=png'
};

app.put('/api/user/profile', auth, (req, res) => {
  const { nickname, avatar, gender, bio, city, interests } = req.body || {};
  const g = gender === 'male' || gender === 'female' ? gender : req.user.gender;
  
  // 逻辑：如果用户更改了性别，且当前头像还是默认的或者是空的，则自动更新为对应性别的默认头像
  let finalAvatar = avatar;
  const isDefaultOrEmpty = !req.user.avatar || req.user.avatar.includes('dicebear.com') || req.user.avatar.includes('mmbiz.qpic.cn');
  
  if (g !== req.user.gender && isDefaultOrEmpty && !avatar) {
    finalAvatar = DEFAULT_AVATARS[g];
  }

  const row = updateUser(req.user.id, {
    nickname: nickname !== undefined ? String(nickname).slice(0, 32) : undefined,
    avatar: finalAvatar !== undefined ? String(finalAvatar).slice(0, 512) : undefined,
    gender: g,
    bio: bio !== undefined ? String(bio).slice(0, 200) : undefined,
    city: city !== undefined ? String(city).slice(0, 32) : undefined,
    interests: Array.isArray(interests) ? interests.slice(0, 10).map(String) : undefined,
  });
  res.json({ user: publicUser(row) });
});

/** 当前配对状态 */
app.get('/api/partnership', auth, (req, res) => {
  const p = activePartnershipForUser(req.user.id);
  if (!p) {
    return res.json({ partnership: null });
  }
  const otherId = otherUserInPartnership(p, req.user.id);
  const other = getUserById(otherId);
  res.json({
    partnership: {
      id: p.id,
      source: p.source,
      status: p.status,
      inviteCode: p.invite_code,
      terminateRequestedBy: p.terminate_requested_by,
      partner: publicUser(other),
    },
  });
});

/** 通过邀请码绑定 */
app.post('/api/bind/invite', auth, (req, res) => {
  const me = req.user;
  const { inviteCode } = req.body || {};
  if (!inviteCode) {
    return res.status(400).json({ error: '邀请码不能为空' });
  }

  // 1. 检查自己是否已有配对
  const myActiveP = activePartnershipForUser(me.id);
  if (myActiveP) {
    return res.status(400).json({ error: '您已有活跃配对，无法绑定新邀请码' });
  }

  // 2. 查找邀请码对应的用户
  const targetUser = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(inviteCode);
  if (!targetUser) {
    return res.status(404).json({ error: '邀请码无效或不存在' });
  }
  if (targetUser.id === me.id) {
    return res.status(400).json({ error: '不能绑定自己的邀请码' });
  }

  // 3. 检查对方是否已有配对
  const targetActiveP = activePartnershipForUser(targetUser.id);
  if (targetActiveP) {
    return res.status(400).json({ error: '对方已有活跃配对，无法绑定' });
  }

  // 4. 检查性别是否匹配 (异性)
  const og = oppositeGender(me.gender);
  if (!og || targetUser.gender !== og) {
    return res.status(400).json({ error: '仅可与异性建立配对' });
  }

  // 5. 建立配对
  const low = Math.min(me.id, targetUser.id);
  const high = Math.max(me.id, targetUser.id);
  
  try {
    db.prepare(`
      INSERT INTO partnerships (user_low, user_high, source, status, invite_code)
      VALUES (?, ?, 'bind', 'active', ?)
      ON CONFLICT(user_low, user_high) DO UPDATE SET
        status = 'active',
        source = 'bind',
        invite_code = ?,
        terminate_requested_by = NULL
    `).run(low, high, inviteCode, inviteCode);

    const newP = activePartnershipForUser(me.id);
    const otherId = otherUserInPartnership(newP, me.id);
    return res.json({
      matched: true,
      partnership: {
        id: newP.id,
        source: newP.source,
        status: newP.status,
        inviteCode: newP.invite_code,
        terminateRequestedBy: newP.terminate_requested_by,
        partner: publicUser(getUserById(otherId)),
      },
    });
  } catch (err) {
    console.error('绑定邀请码失败:', err);
    return res.status(500).json({ error: '绑定失败: ' + err.message });
  }
});



/** 通过邀请码绑定 */
app.post('/api/bind', auth, (req, res) => {
  const me = req.user;
  const { inviteCode } = req.body || {};
  const code = String(inviteCode || '')
    .trim()
    .toUpperCase();
  if (!code || code.length < 4) {
    return res.status(400).json({ error: '请输入有效邀请码' });
  }
  if (activePartnershipForUser(me.id)) {
    return res.status(400).json({ error: '已有配对，无法绑定' });
  }
  const other = db.prepare('SELECT * FROM users WHERE invite_code = ?').get(code);
  if (!other || other.id === me.id) {
    return res.status(404).json({ error: '邀请码无效' });
  }
  if (activePartnershipForUser(other.id)) {
    return res.status(400).json({ error: '对方已有配对' });
  }
  const og = oppositeGender(me.gender);
  if (!og || other.gender !== og) {
    return res.status(400).json({ error: '仅可与异性绑定，请检查双方资料中的性别' });
  }

  const low = Math.min(me.id, other.id);
  const high = Math.max(me.id, other.id);
  db.prepare(`
    INSERT INTO partnerships (user_low, user_high, source, status)
    VALUES (?, ?, 'bind', 'active')
    ON CONFLICT(user_low, user_high) DO UPDATE SET
      status = 'active',
      source = 'bind',
      terminate_requested_by = NULL
  `).run(low, high);
  const newP = activePartnershipForUser(me.id);
  const otherId = otherUserInPartnership(newP, me.id);
  res.json({
    matched: true,
    partnership: { id: newP.id, source: 'bind', partner: publicUser(getUserById(otherId)) },
  });
});

/** 解约申请 */
app.post('/api/terminate/request', auth, (req, res) => {
  const me = req.user;
  const p = activePartnershipForUser(me.id);
  if (!p || p.status !== 'active') {
    return res.status(400).json({ error: '当前无有效配对' });
  }
  db.prepare(
    `UPDATE partnerships SET status = 'terminating', terminate_requested_by = ? WHERE id = ?`
  ).run(me.id, p.id);
  res.json({ ok: true });
});

/** 同意解约 */
app.post('/api/terminate/confirm', auth, (req, res) => {
  const me = req.user;
  const p = db
    .prepare(
      `SELECT * FROM partnerships WHERE (user_low = ? OR user_high = ?) AND status = 'terminating'`
    )
    .get(me.id, me.id);
  if (!p) {
    return res.status(400).json({ error: '没有待确认的解约申请' });
  }
  if (p.terminate_requested_by === me.id) {
    return res.status(400).json({ error: '不能确认自己发起的解约' });
  }
  db.prepare(`UPDATE partnerships SET status = 'ended', terminate_requested_by = NULL WHERE id = ?`).run(
    p.id
  );
  res.json({ ok: true });
});

/** 撤销解约申请（仅发起方可撤销） */
app.post('/api/terminate/cancel', auth, (req, res) => {
  const me = req.user;
  const p = db
    .prepare(
      `SELECT * FROM partnerships WHERE (user_low = ? OR user_high = ?) AND status = 'terminating'`
    )
    .get(me.id, me.id);
  if (!p || p.terminate_requested_by !== me.id) {
    return res.status(400).json({ error: '无法撤销' });
  }
  db.prepare(`UPDATE partnerships SET status = 'active', terminate_requested_by = NULL WHERE id = ?`).run(
    p.id
  );
  res.json({ ok: true });
});

/** 消息列表 */
app.get('/api/chat/messages', auth, (req, res) => {
  const me = req.user;
  const p = activePartnershipForUser(me.id);
  if (!p || p.status !== 'active') {
    return res.status(400).json({ error: '无有效配对，无法聊天' });
  }
  const afterId = Number(req.query.afterId) || 0;
  const rows = db
    .prepare(
      `SELECT * FROM messages WHERE partnership_id = ? AND id > ? ORDER BY id ASC LIMIT 200`
    )
    .all(p.id, afterId);
  res.json({ messages: rows });
});

app.post('/api/chat/send', auth, (req, res) => {
  const me = req.user;
  const { content } = req.body || {};
  const text = String(content || '').trim();
  if (!text || text.length > 2000) {
    return res.status(400).json({ error: '消息内容无效' });
  }
  const p = activePartnershipForUser(me.id);
  if (!p || p.status !== 'active') {
    return res.status(400).json({ error: '无有效配对或正在解约流程中' });
  }
  const r = db
    .prepare(
      `INSERT INTO messages (partnership_id, from_user, content) VALUES (?, ?, ?)`
    )
    .run(p.id, me.id, text);
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(r.lastInsertRowid);
  res.json({ message: msg });
});

/** 约会方案（餐厅、话题、行程、天气提示等） */
app.get('/api/plan/suggestions', auth, async (req, res) => {
  const me = req.user;
  const p = activePartnershipForUser(me.id);
  if (!p) {
    return res.status(400).json({ error: '需要先配对' });
  }
  const otherId = otherUserInPartnership(p, me.id);
  const a = me;
  const b = getUserById(otherId);
  if (!b) {
    return res.status(404).json({ error: '配对的用户不存在' });
  }
  const customLocs = db.prepare('SELECT * FROM custom_locations WHERE partnership_id = ?').all(p.id);
  try {
    const plan = await buildDatePlan(a, b, customLocs);
    res.json(plan);
  } catch (error) {
    res.status(500).json({ error: '生成方案失败' });
  }
});

/** 自定义地点 API */
app.get('/api/plan/locations', auth, (req, res) => {
  const me = req.user;
  const p = activePartnershipForUser(me.id);
  if (!p) return res.status(400).json({ error: '需要先配对' });
  const rows = db.prepare('SELECT * FROM custom_locations WHERE partnership_id = ?').all(p.id);
  res.json({ locations: rows });
});

app.post('/api/plan/locations', auth, async (req, res) => {
  const me = req.user;
  let { name, type, time, detail, latitude, longitude } = req.body || {};
  const n = String(name || '').trim();
  if (!n) return res.status(400).json({ error: '地点名称不能为空' });
  const p = activePartnershipForUser(me.id);
  if (!p) return res.status(400).json({ error: '需要先配对' });

  // 如果没有经纬度，尝试 AI 解析
  if (!latitude || !longitude) {
    try {
      const result = await parseKeywordsToLocations(`我在${me.city || '北京'}，请帮我解析这个地点的详细信息和坐标：${n}`, me.city || '北京');
      if (result.locations && result.locations.length > 0) {
        const loc = result.locations[0];
        latitude = loc.latitude;
        longitude = loc.longitude;
        if (!detail) detail = loc.detail;
        if (!type) type = loc.type;
      }
    } catch (e) {
      console.warn('自动解析坐标失败:', e.message);
    }
  }

  try {
    db.prepare(
      `INSERT INTO custom_locations (partnership_id, added_by, name, type, time, detail, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(p.id, me.id, n, type || 'spot', time || null, detail || null, latitude || null, longitude || null);
    res.json({ ok: true });
  } catch (err) {
    console.error('添加地点失败:', err);
    res.status(500).json({ error: '服务器添加地点失败: ' + err.message });
  }
});

app.delete('/api/plan/locations/:id', auth, (req, res) => {
  const me = req.user;
  const id = Number(req.params.id);
  const p = activePartnershipForUser(me.id);
  if (!p) return res.status(400).json({ error: '需要先配对' });
  db.prepare('DELETE FROM custom_locations WHERE id = ? AND partnership_id = ?').run(id, p.id);
  res.json({ ok: true });
});

app.put('/api/plan/locations/:id', auth, async (req, res) => {
  const me = req.user;
  const id = Number(req.params.id);
  let { name, time, detail, latitude, longitude } = req.body || {};
  const p = activePartnershipForUser(me.id);
  if (!p) return res.status(400).json({ error: '需要先配对' });

  // 如果名字改了且没有经纬度，尝试 AI 重新解析
  if (name && (!latitude || !longitude)) {
    try {
      const result = await parseKeywordsToLocations(`我在${me.city || '北京'}，请帮我解析这个地点的详细信息和坐标：${name}`, me.city || '北京');
      if (result.locations && result.locations.length > 0) {
        const loc = result.locations[0];
        latitude = loc.latitude;
        longitude = loc.longitude;
        if (!detail) detail = loc.detail;
      }
    } catch (e) {
      console.warn('更新时自动解析坐标失败:', e.message);
    }
  }
  
  try {
    db.prepare(
      `UPDATE custom_locations SET name = ?, time = ?, detail = ?, latitude = ?, longitude = ? WHERE id = ? AND partnership_id = ?`
    ).run(name, time, detail || null, latitude || null, longitude || null, id, p.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: '更新失败: ' + err.message });
  }
});

/** 解析单一地点名称以获取坐标 */
app.post('/api/plan/resolve-location', auth, async (req, res) => {
  const me = req.user;
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: '地点名称不能为空' });

  try {
    const result = await parseKeywordsToLocations(`我在${me.city || '北京'}，请帮我解析这个地点的详细信息和坐标：${name}`, me.city || '北京');
    if (result.locations && result.locations.length > 0) {
      res.json({ location: result.locations[0] });
    } else {
      res.status(404).json({ error: '无法解析该地点' });
    }
  } catch (error) {
    console.error('解析地点失败:', error);
    res.status(500).json({ error: '解析失败: ' + error.message });
  }
});

/** AI 关键词智能规划 */
app.post('/api/plan/ai-chat', auth, async (req, res) => {
  const me = req.user;
  const { message } = req.body || {};
  if (!message) return res.status(400).json({ error: '消息内容不能为空' });

  const p = activePartnershipForUser(me.id);
  if (!p) return res.status(400).json({ error: '需要先配对' });

  try {
    // 1. 调用 AI 解析关键词
    const result = await parseKeywordsToLocations(message, me.city || '北京');
    
    if (result.locations && result.locations.length > 0) {
      // 2. 开启事务：先删除旧数据，再插入新数据
      const transaction = db.transaction((locs) => {
        // 删除该配对下的所有旧心愿地点
        db.prepare('DELETE FROM custom_locations WHERE partnership_id = ?').run(p.id);
        
        const insert = db.prepare(
          `INSERT INTO custom_locations (partnership_id, added_by, name, type, time, detail, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const loc of locs) {
          insert.run(p.id, me.id, loc.name, loc.type, loc.time, loc.detail || null, loc.latitude || null, loc.longitude || null);
        }
      });
      
      transaction(result.locations);
    }

    // 3. 异步触发一次“建议生成”，让 AI 补充详细描述和简介（可选）
    // 这里为了响应速度，先返回 ok，前端随后会调用 suggestions 获取 AI 润色后的结果
    res.json({ ok: true, count: result.locations?.length || 0 });
  } catch (error) {
    console.error('AI 关键词规划失败:', error);
    res.status(500).json({ error: 'AI 规划失败: ' + error.message });
  }
});

app.get('/api/health', (_, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`AI 约会机器人 API: http://127.0.0.1:${PORT}`);
});
