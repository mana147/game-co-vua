import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'chess.db');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

export const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS access_codes (
    code        TEXT PRIMARY KEY,
    label       TEXT NOT NULL DEFAULT '',
    max_uses    INTEGER NOT NULL DEFAULT 0,   -- 0 = không giới hạn
    uses        INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    expires_at  INTEGER,                      -- epoch ms, NULL = không hết hạn
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS players (
    id          TEXT PRIMARY KEY,             -- token bí mật, dùng luôn làm id
    name        TEXT NOT NULL,
    code        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL,
    FOREIGN KEY (code) REFERENCES access_codes(code) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id           TEXT PRIMARY KEY,            -- mã phòng ngắn, ví dụ ABC123
    name         TEXT NOT NULL DEFAULT '',
    white_id     TEXT REFERENCES players(id) ON DELETE SET NULL,
    black_id     TEXT REFERENCES players(id) ON DELETE SET NULL,
    fen          TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'waiting', -- waiting | playing | finished
    result       TEXT,                        -- '1-0' | '0-1' | '1/2-1/2'
    result_note  TEXT,                        -- chiếu hết, đầu hàng, hoà...
    created_by   TEXT REFERENCES players(id) ON DELETE SET NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS moves (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id     TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    ply         INTEGER NOT NULL,
    color       TEXT NOT NULL,
    san         TEXT NOT NULL,
    from_sq     TEXT NOT NULL,
    to_sq       TEXT NOT NULL,
    promotion   TEXT,
    fen_after   TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    UNIQUE (room_id, ply)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id     TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    player_id   TEXT REFERENCES players(id) ON DELETE SET NULL,
    name        TEXT NOT NULL,
    text        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_moves_room ON moves(room_id, ply);
  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, id);
  CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status, updated_at);
  CREATE INDEX IF NOT EXISTS idx_players_code ON players(code);
`);

export const now = () => Date.now();

/* ---------------------------------- mã mời --------------------------------- */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bỏ I, O, 0, 1 cho dễ đọc

export function randomCode(len = 6) {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export function createAccessCode({ label = '', maxUses = 0, expiresAt = null, code } = {}) {
  let value = (code || '').toUpperCase().trim();
  if (value) {
    if (getAccessCode(value)) throw new Error('Mã này đã tồn tại');
  } else {
    do {
      value = randomCode();
    } while (getAccessCode(value));
  }
  db.prepare(
    `INSERT INTO access_codes (code, label, max_uses, uses, active, expires_at, created_at)
     VALUES (?, ?, ?, 0, 1, ?, ?)`,
  ).run(value, label, Math.max(0, Number(maxUses) || 0), expiresAt, now());
  return getAccessCode(value);
}

export function getAccessCode(code) {
  if (!code) return null;
  return db.prepare('SELECT * FROM access_codes WHERE code = ?').get(String(code).toUpperCase()) || null;
}

export function listAccessCodes() {
  return db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM players p WHERE p.code = c.code) AS player_count
       FROM access_codes c ORDER BY c.created_at DESC`,
    )
    .all();
}

export function setAccessCodeActive(code, active) {
  db.prepare('UPDATE access_codes SET active = ? WHERE code = ?').run(active ? 1 : 0, String(code).toUpperCase());
  return getAccessCode(code);
}

export function deleteAccessCode(code) {
  return db.prepare('DELETE FROM access_codes WHERE code = ?').run(String(code).toUpperCase()).changes > 0;
}

/**
 * Kiểm tra mã dùng được không. Trả về { ok, reason, row }.
 */
export function checkAccessCode(code) {
  const row = getAccessCode(code);
  if (!row) return { ok: false, reason: 'Mã không tồn tại' };
  if (!row.active) return { ok: false, reason: 'Mã đã bị khoá' };
  if (row.expires_at && row.expires_at < now()) return { ok: false, reason: 'Mã đã hết hạn' };
  if (row.max_uses > 0 && row.uses >= row.max_uses) return { ok: false, reason: 'Mã đã hết lượt sử dụng' };
  return { ok: true, row };
}

export function consumeAccessCode(code) {
  db.prepare('UPDATE access_codes SET uses = uses + 1 WHERE code = ?').run(String(code).toUpperCase());
}

/* --------------------------------- người chơi -------------------------------- */

export function createPlayer({ id, name, code }) {
  const ts = now();
  db.prepare('INSERT INTO players (id, name, code, created_at, last_seen) VALUES (?, ?, ?, ?, ?)').run(
    id,
    name,
    String(code).toUpperCase(),
    ts,
    ts,
  );
  return getPlayer(id);
}

export function getPlayer(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM players WHERE id = ?').get(id) || null;
}

export function touchPlayer(id) {
  db.prepare('UPDATE players SET last_seen = ? WHERE id = ?').run(now(), id);
}

export function renamePlayer(id, name) {
  db.prepare('UPDATE players SET name = ? WHERE id = ?').run(name, id);
  return getPlayer(id);
}

export function listPlayers(limit = 200) {
  return db.prepare('SELECT * FROM players ORDER BY last_seen DESC LIMIT ?').all(limit);
}

/* ----------------------------------- phòng ---------------------------------- */

export function createRoom({ id, name, fen, createdBy, whiteId = null, blackId = null }) {
  const ts = now();
  db.prepare(
    `INSERT INTO rooms (id, name, white_id, black_id, fen, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
  ).run(id, name, whiteId, blackId, fen, createdBy, ts, ts);
  return getRoom(id);
}

export function getRoom(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM rooms WHERE id = ?').get(String(id).toUpperCase()) || null;
}

export function updateRoom(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return getRoom(id);
  const sql = `UPDATE rooms SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
  db.prepare(sql).run(...keys.map((k) => fields[k]), now(), id);
  return getRoom(id);
}

export function deleteRoom(id) {
  return db.prepare('DELETE FROM rooms WHERE id = ?').run(String(id).toUpperCase()).changes > 0;
}

export function listRooms({ statuses = ['waiting', 'playing'], limit = 50 } = {}) {
  const marks = statuses.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT r.*,
              w.name AS white_name,
              b.name AS black_name,
              (SELECT COUNT(*) FROM moves m WHERE m.room_id = r.id) AS move_count
       FROM rooms r
       LEFT JOIN players w ON w.id = r.white_id
       LEFT JOIN players b ON b.id = r.black_id
       WHERE r.status IN (${marks})
       ORDER BY r.updated_at DESC
       LIMIT ?`,
    )
    .all(...statuses, limit);
}

export function listRoomsForPlayer(playerId, limit = 20) {
  return db
    .prepare(
      `SELECT r.*, w.name AS white_name, b.name AS black_name,
              (SELECT COUNT(*) FROM moves m WHERE m.room_id = r.id) AS move_count
       FROM rooms r
       LEFT JOIN players w ON w.id = r.white_id
       LEFT JOIN players b ON b.id = r.black_id
       WHERE r.white_id = ? OR r.black_id = ?
       ORDER BY r.updated_at DESC
       LIMIT ?`,
    )
    .all(playerId, playerId, limit);
}

/* ---------------------------------- nước đi --------------------------------- */

export function addMove(roomId, move) {
  db.prepare(
    `INSERT INTO moves (room_id, ply, color, san, from_sq, to_sq, promotion, fen_after, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    roomId,
    move.ply,
    move.color,
    move.san,
    move.from,
    move.to,
    move.promotion || null,
    move.fenAfter,
    now(),
  );
}

export function listMoves(roomId) {
  return db.prepare('SELECT * FROM moves WHERE room_id = ? ORDER BY ply ASC').all(roomId);
}

export function clearMoves(roomId) {
  db.prepare('DELETE FROM moves WHERE room_id = ?').run(roomId);
}

/* ----------------------------------- chat ----------------------------------- */

export function addMessage(roomId, { playerId, name, text }) {
  const info = db
    .prepare('INSERT INTO messages (room_id, player_id, name, text, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(roomId, playerId, name, text, now());
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
}

export function listMessages(roomId, limit = 100) {
  return db
    .prepare('SELECT * FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT ?')
    .all(roomId, limit)
    .reverse();
}

/* ---------------------------------- thống kê --------------------------------- */

export function stats() {
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  return {
    codes: one('SELECT COUNT(*) AS n FROM access_codes'),
    activeCodes: one('SELECT COUNT(*) AS n FROM access_codes WHERE active = 1'),
    players: one('SELECT COUNT(*) AS n FROM players'),
    rooms: one('SELECT COUNT(*) AS n FROM rooms'),
    playing: one("SELECT COUNT(*) AS n FROM rooms WHERE status = 'playing'"),
    moves: one('SELECT COUNT(*) AS n FROM moves'),
  };
}
