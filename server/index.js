import express from 'express';
import cors from 'cors';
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

app.put('/api/user/profile', auth, (req, res) => {
  const { nickname, avatar, gender, bio, city, interests } = req.body || {};
  const g = gender === 'male' || gender === 'female' ? gender : req.user.gender;
  const row = updateUser(req.user.id, {
    nickname: nickname !== undefined ? String(nickname).slice(0, 32) : undefined,
    avatar: avatar !== undefined ? String(avatar).slice(0, 512) : undefined,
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
      terminateRequestedBy: p.terminate_requested_by,
      partner: publicUser(other),
    },
  });
});

/** 推荐下一位（仅异性、且双方均未处于 active/terminating 配对） */
app.get('/api/match/next', auth, (req, res) => {
  const me = req.user;
  const p = activePartnershipForUser(me.id);
  if (p) {
    return res.status(400).json({ error: '已有配对，无法使用推荐' });
  }
  const og = oppositeGender(me.gender);
  if (!og) {
    return res.status(400).json({ error: '请先在「我的」中设置性别为男或女，以便系统推荐异性' });
  }

  const liked = db.prepare('SELECT to_user FROM likes WHERE from_user = ?').all(me.id).map((r) => r.to_user);
  const likedPlaceholders = liked.length ? liked.map(() => '?').join(',') : null;

  let sql = `
    SELECT u.* FROM users u
    WHERE u.id != ?
      AND u.gender = ?
      AND NOT EXISTS (
        SELECT 1 FROM partnerships p
        WHERE p.status IN ('active','terminating')
          AND (p.user_low = u.id OR p.user_high = u.id)
      )
  `;
  const params = [me.id, og];
  if (likedPlaceholders) {
    sql += ` AND u.id NOT IN (${likedPlaceholders})`;
    params.push(...liked);
  }
  sql += ` ORDER BY RANDOM() LIMIT 1`;

  const candidate = db.prepare(sql).get(...params);
  if (!candidate) {
    return res.json({ candidate: null, message: '暂时没有合适的推荐，请稍后再试或尝试绑定' });
  }
  res.json({ candidate: publicUser(candidate) });
});

/** 喜欢 / 接受推荐：双向喜欢则建立配对 */
app.post('/api/match/like', auth, (req, res) => {
  const me = req.user;
  const { targetId } = req.body || {};
  const tid = Number(targetId);
  if (!tid || tid === me.id) {
    return res.status(400).json({ error: '参数无效' });
  }
  const p = activePartnershipForUser(me.id);
  if (p) {
    return res.status(400).json({ error: '已有配对' });
  }
  const target = getUserById(tid);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  const og = oppositeGender(me.gender);
  if (!og || target.gender !== og) {
    return res.status(400).json({ error: '仅可与异性建立配对' });
  }

  const existing = db
    .prepare('SELECT 1 FROM likes WHERE from_user = ? AND to_user = ?')
    .get(tid, me.id);

  db.prepare('INSERT OR IGNORE INTO likes (from_user, to_user) VALUES (?, ?)').run(me.id, tid);

  if (existing) {
    const low = Math.min(me.id, tid);
    const high = Math.max(me.id, tid);
    db.prepare(`
      INSERT INTO partnerships (user_low, user_high, source, status)
      VALUES (?, ?, 'match', 'active')
      ON CONFLICT(user_low, user_high) DO UPDATE SET
        status = 'active',
        source = 'match',
        terminate_requested_by = NULL
    `).run(low, high);

    const newP = activePartnershipForUser(me.id);
    const otherId = otherUserInPartnership(newP, me.id);
    return res.json({
      matched: true,
      partnership: { id: newP.id, source: 'match', partner: publicUser(getUserById(otherId)) },
    });
  }

  res.json({ matched: false, message: '已向对方送出心动，等待对方回应' });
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
app.get('/api/plan/suggestions', auth, (req, res) => {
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
  const plan = buildDatePlan(a, b);
  res.json(plan);
});

app.get('/api/health', (_, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`AI 约会机器人 API: http://127.0.0.1:${PORT}`);
});
