import express from 'express';
import {
  createAccessCode,
  deleteAccessCode,
  deleteRoom,
  getAccessCode,
  listAccessCodes,
  listPlayers,
  listRooms,
  now,
  setAccessCodeActive,
  stats,
} from '../db.js';
import { ADMIN_COOKIE, checkAdminPassword, cookieOptions, makeAdminToken, requireAdmin } from '../auth.js';
import { forgetGame, publicId, publicRoom } from '../game.js';

const router = express.Router();

const attempts = new Map(); // ip -> { count, until }
const MAX_ATTEMPTS = 8;
const LOCK_MS = 10 * 60 * 1000;

router.post('/login', (req, res) => {
  const ip = req.ip || 'unknown';
  const entry = attempts.get(ip);
  if (entry && entry.until > now() && entry.count >= MAX_ATTEMPTS) {
    return res.status(429).json({ error: 'Sai quá nhiều lần, thử lại sau 10 phút' });
  }
  if (!checkAdminPassword(req.body?.password)) {
    const next = entry && entry.until > now() ? entry : { count: 0, until: now() + LOCK_MS };
    next.count += 1;
    attempts.set(ip, next);
    return res.status(401).json({ error: 'Sai mật khẩu quản trị' });
  }
  attempts.delete(ip);
  res.cookie(ADMIN_COOKIE, makeAdminToken(), { ...cookieOptions, maxAge: 12 * 60 * 60 * 1000 });
  return res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  res.clearCookie(ADMIN_COOKIE, { ...cookieOptions, maxAge: undefined });
  return res.json({ ok: true });
});

router.use(requireAdmin);

router.get('/state', (req, res) => {
  res.json({
    stats: stats(),
    codes: listAccessCodes(),
    players: listPlayers().map((p) => ({
      id: publicId(p.id),
      name: p.name,
      code: p.code,
      createdAt: p.created_at,
      lastSeen: p.last_seen,
    })),
    rooms: listRooms({ statuses: ['waiting', 'playing', 'finished'], limit: 100 }).map(publicRoom),
  });
});

router.post('/codes', (req, res) => {
  const label = String(req.body?.label || '').trim().slice(0, 60);
  const maxUses = Number(req.body?.maxUses) || 0;
  const days = Number(req.body?.expiresInDays) || 0;
  const custom = String(req.body?.code || '').trim().toUpperCase();
  if (custom && !/^[A-Z0-9]{4,12}$/.test(custom)) {
    return res.status(400).json({ error: 'Mã tự đặt chỉ gồm 4-12 ký tự chữ hoa hoặc số' });
  }
  try {
    const code = createAccessCode({
      label,
      maxUses,
      expiresAt: days > 0 ? now() + days * 24 * 60 * 60 * 1000 : null,
      code: custom || undefined,
    });
    return res.json({ ok: true, code });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/codes/:code/toggle', (req, res) => {
  const row = getAccessCode(req.params.code);
  if (!row) return res.status(404).json({ error: 'Không tìm thấy mã' });
  return res.json({ ok: true, code: setAccessCodeActive(row.code, !row.active) });
});

router.delete('/codes/:code', (req, res) => {
  if (!deleteAccessCode(req.params.code)) return res.status(404).json({ error: 'Không tìm thấy mã' });
  return res.json({ ok: true });
});

router.delete('/rooms/:id', (req, res) => {
  const id = String(req.params.id).toUpperCase();
  if (!deleteRoom(id)) return res.status(404).json({ error: 'Không tìm thấy phòng' });
  forgetGame(id);
  return res.json({ ok: true });
});

export default router;
