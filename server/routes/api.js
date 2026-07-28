import express from 'express';
import {
  checkAccessCode,
  consumeAccessCode,
  createPlayer,
  createRoom,
  getRoom,
  listRooms,
  listRoomsForPlayer,
  randomCode,
  renamePlayer,
} from '../db.js';
import { PLAYER_COOKIE, cookieOptions, newPlayerToken, requirePlayer, resolvePlayer } from '../auth.js';
import { START_FEN, publicId, publicRoom } from '../game.js';

const router = express.Router();

function cleanName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function me(player) {
  return { id: publicId(player.id), name: player.name, code: player.code };
}

router.post('/login', (req, res) => {
  const name = cleanName(req.body?.name);
  const code = String(req.body?.code || '').toUpperCase().trim();
  if (!name) return res.status(400).json({ error: 'Hãy nhập tên hiển thị' });
  if (!code) return res.status(400).json({ error: 'Hãy nhập mã mời' });

  const check = checkAccessCode(code);
  if (!check.ok) return res.status(403).json({ error: check.reason });

  const token = newPlayerToken();
  const player = createPlayer({ id: token, name, code });
  consumeAccessCode(code);

  res.cookie(PLAYER_COOKIE, token, cookieOptions);
  return res.json({ ok: true, player: me(player), token });
});

router.get('/me', (req, res) => {
  const player = resolvePlayer(req);
  if (!player) return res.status(401).json({ error: 'Chưa đăng nhập' });
  return res.json({ player: me(player), token: player.id });
});

router.post('/logout', (req, res) => {
  res.clearCookie(PLAYER_COOKIE, { ...cookieOptions, maxAge: undefined });
  return res.json({ ok: true });
});

router.post('/profile', requirePlayer, (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: 'Tên không hợp lệ' });
  return res.json({ player: me(renamePlayer(req.player.id, name)) });
});

router.get('/rooms', requirePlayer, (req, res) => {
  res.json({
    open: listRooms({ statuses: ['waiting', 'playing'] }).map(publicRoom),
    mine: listRoomsForPlayer(req.player.id).map(publicRoom),
  });
});

router.post('/rooms', requirePlayer, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40) || `Ván của ${req.player.name}`;
  let color = String(req.body?.color || 'random');
  if (!['white', 'black', 'random'].includes(color)) color = 'random';
  if (color === 'random') color = Math.random() < 0.5 ? 'white' : 'black';

  let id;
  do {
    id = randomCode(5);
  } while (getRoom(id));

  const room = createRoom({
    id,
    name,
    fen: START_FEN,
    createdBy: req.player.id,
    whiteId: color === 'white' ? req.player.id : null,
    blackId: color === 'black' ? req.player.id : null,
  });

  return res.json({ ok: true, room: { id: room.id, name: room.name } });
});

router.get('/rooms/:id', requirePlayer, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Không tìm thấy phòng' });
  return res.json({ room: { id: room.id, name: room.name, status: room.status } });
});

export default router;
