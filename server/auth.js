import crypto from 'node:crypto';
import { getPlayer, touchPlayer, getAccessCode, now } from './db.js';

export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000; // 12 giờ

export const PLAYER_COOKIE = 'cv_player';
export const ADMIN_COOKIE = 'cv_admin';

export function newPlayerToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function sign(value) {
  return crypto.createHmac('sha256', SECRET).update(value).digest('base64url');
}

export function makeAdminToken() {
  const payload = `admin.${now() + ADMIN_TTL_MS}`;
  return `${payload}.${sign(payload)}`;
}

export function verifyAdminToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = sign(payload);
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return Number(parts[1]) > now();
}

export function checkAdminPassword(password) {
  const a = Buffer.from(String(password ?? ''));
  const b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Lấy người chơi từ cookie/header, đồng thời kiểm tra mã mời còn hiệu lực. */
export function resolvePlayer(req) {
  const token =
    req.cookies?.[PLAYER_COOKIE] ||
    (req.get?.('authorization') || '').replace(/^Bearer\s+/i, '') ||
    null;
  return playerFromToken(token);
}

export function playerFromToken(token) {
  if (!token) return null;
  const player = getPlayer(token);
  if (!player) return null;
  const code = getAccessCode(player.code);
  if (!code || !code.active) return null;
  if (code.expires_at && code.expires_at < now()) return null;
  touchPlayer(player.id);
  return player;
}

export function requirePlayer(req, res, next) {
  const player = resolvePlayer(req);
  if (!player) return res.status(401).json({ error: 'Chưa đăng nhập hoặc mã mời không còn hiệu lực' });
  req.player = player;
  return next();
}

export function requireAdmin(req, res, next) {
  const token = req.cookies?.[ADMIN_COOKIE] || (req.get('x-admin-token') || '');
  if (!verifyAdminToken(token)) return res.status(401).json({ error: 'Cần đăng nhập quản trị' });
  return next();
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1',
  maxAge: 30 * 24 * 60 * 60 * 1000,
};
