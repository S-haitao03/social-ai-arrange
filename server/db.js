import Database from 'better-sqlite3';
import { randomBytes } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');

const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    openid TEXT UNIQUE NOT NULL,
    nickname TEXT NOT NULL DEFAULT '',
    avatar TEXT DEFAULT '',
    gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male','female','unknown')),
    bio TEXT DEFAULT '',
    city TEXT DEFAULT '',
    interests TEXT DEFAULT '[]',
    latitude REAL,
    longitude REAL,
    invite_code TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS likes (
    from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (from_user, to_user)
  );

  CREATE TABLE IF NOT EXISTS partnerships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('match','bind')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','terminating','ended')),
    invite_code TEXT UNIQUE,
    terminate_requested_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_low, user_high)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partnership_id INTEGER NOT NULL REFERENCES partnerships(id) ON DELETE CASCADE,
    from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS custom_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    partnership_id INTEGER NOT NULL REFERENCES partnerships(id) ON DELETE CASCADE,
    added_by INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'restaurant',
    time TEXT,
    detail TEXT,
    latitude REAL,
    longitude REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_users_gender ON users(gender);
  CREATE INDEX IF NOT EXISTS idx_partnership_users ON partnerships(user_low, user_high);
`);

try {
  db.prepare("ALTER TABLE custom_locations ADD COLUMN time TEXT").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE custom_locations ADD COLUMN detail TEXT").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE custom_locations ADD COLUMN latitude REAL").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE custom_locations ADD COLUMN longitude REAL").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE users ADD COLUMN latitude REAL").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE users ADD COLUMN longitude REAL").run();
} catch (e) {}

try {
  db.prepare("ALTER TABLE partnerships ADD COLUMN invite_code TEXT UNIQUE").run();
} catch (e) {}

const DEFAULT_AVATARS = {
  male: 'https://api.dicebear.com/7.x/avataaars/png?seed=Felix&backgroundColor=b6e3f4',
  female: 'https://api.dicebear.com/7.x/avataaars/png?seed=Aneka&backgroundColor=ffdfbf',
  unknown: 'https://mmbiz.qpic.cn/mmbiz/icTdbqMLcApXxLWJlLpvIjQpLp6Ev0p0z/0?wx_fmt=png'
};

/** 种子数据：插入几个 Mock 用户以便测试推荐功能 */
function seedMockData() {
  const mocks = [
    { openid: 'mock_1', nickname: '心动小陈', gender: 'male', city: '上海', bio: '喜欢摄影和徒步', interests: ['摄影', '徒步', '咖啡'] },
    { openid: 'mock_2', nickname: '甜甜小周', gender: 'female', city: '杭州', bio: '热爱美食和旅行', interests: ['美食', '旅行', '电影'] },
    { openid: 'mock_3', nickname: '阳光小王', gender: 'male', city: '北京', bio: '健身爱好者，爱打篮球', interests: ['健身', '篮球', '游戏'] },
    { openid: 'mock_4', nickname: '文艺小李', gender: 'female', city: '成都', bio: '喜欢读书，看展', interests: ['阅读', '艺术', '猫'] },
  ];

  for (const m of mocks) {
    const existing = db.prepare('SELECT 1 FROM users WHERE openid = ?').get(m.openid);
    if (!existing) {
      db.prepare(`
        INSERT INTO users (openid, nickname, gender, avatar, city, bio, interests, invite_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        m.openid, 
        m.nickname, 
        m.gender, 
        DEFAULT_AVATARS[m.gender], 
        m.city, 
        m.bio, 
        JSON.stringify(m.interests), 
        'MOCK' + m.openid.split('_')[1]
      );
    }
  }

  // 特殊处理：更新可能存在的“小明”和“我”的头像
  db.prepare(`
    UPDATE users SET avatar = ? WHERE nickname LIKE '%小明%' AND gender = 'male' AND (avatar IS NULL OR avatar = '' OR avatar LIKE '%mmbiz%')
  `).run(DEFAULT_AVATARS.male);
  
  db.prepare(`
    UPDATE users SET avatar = ? WHERE gender = 'female' AND (avatar IS NULL OR avatar = '' OR avatar LIKE '%mmbiz%')
  `).run(DEFAULT_AVATARS.female);

  db.prepare(`
    UPDATE users SET avatar = ? WHERE gender = 'male' AND (avatar IS NULL OR avatar = '' OR avatar LIKE '%mmbiz%')
  `).run(DEFAULT_AVATARS.male);
}

seedMockData();

function genInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const buf = randomBytes(8);
  for (let i = 0; i < 6; i++) s += chars[buf[i] % chars.length];
  return s;
}

export function ensureUser(openid) {
  let row = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
  if (row) return row;
  let code;
  for (let i = 0; i < 10; i++) {
    code = genInviteCode();
    try {
      db.prepare(
        `INSERT INTO users (openid, nickname, invite_code) VALUES (?, ?, ?)`
      ).run(openid, '用户' + String(openid).slice(-4), code);
      break;
    } catch {
      /* duplicate invite_code */
    }
  }
  return db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
}

export function getUserById(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export function updateUser(id, fields) {
  const allowed = ['nickname', 'avatar', 'gender', 'bio', 'city', 'interests'];
  const sets = [];
  const vals = [];
  for (const k of allowed) {
    if (fields[k] !== undefined) {
      sets.push(`${k} = ?`);
      vals.push(k === 'interests' ? JSON.stringify(fields[k]) : fields[k]);
    }
  }
  if (!sets.length) return getUserById(id);
  vals.push(id);
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return getUserById(id);
}

export function createSession(userId, ttlMs = 30 * 24 * 3600 * 1000) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = Date.now() + ttlMs;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt
  );
  return { token, expiresAt };
}

export function getSessionUser(token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?`
    )
    .get(token, Date.now());
  return row || null;
}

export function activePartnershipForUser(userId) {
  const uid = Number(userId);
  return db
    .prepare(
      `SELECT * FROM partnerships WHERE (user_low = ? OR user_high = ?) AND status IN ('active','terminating') AND source = 'bind'`
    )
    .get(uid, uid);
}

export function otherUserInPartnership(p, userId) {
  const uid = Number(userId);
  return p.user_low === uid ? p.user_high : p.user_low;
}

export { db };
