import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { Server } from 'socket.io';

import { getPlayer, getRoom, listAccessCodes, updateRoom } from './db.js';
import { ADMIN_PASSWORD, PLAYER_COOKIE, playerFromToken } from './auth.js';
import apiRoutes from './routes/api.js';
import adminRoutes from './routes/admin.js';
import {
  acceptDraw,
  applyMove,
  declineDraw,
  offerDraw,
  postMessage,
  presenceApi,
  requestRematch,
  resign,
  roomState,
  seatOf,
  setNameLookup,
} from './game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 3000;

setNameLookup((id) => getPlayer(id)?.name || '');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());

app.use('/api/admin', adminRoutes);
app.use('/api', apiRoutes);

app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

// chess.js dùng chung cho trình duyệt (bản ESM tự chứa, không cần bước build)
const CHESS_ESM = path.join(__dirname, '..', 'node_modules', 'chess.js', 'dist', 'esm', 'chess.js');
app.get('/vendor/chess.js', (req, res) => res.type('application/javascript').sendFile(CHESS_ESM));
app.get('/vendor/chess.js.map', (req, res) => res.sendFile(`${CHESS_ESM}.map`));

const page = (file) => (req, res) => res.sendFile(path.join(PUBLIC_DIR, file));
app.get('/', page('index.html'));
app.get('/join/:code', page('index.html'));
app.get('/lobby', page('lobby.html'));
app.get('/room/:id', page('room.html'));
app.get('/admin', page('admin.html'));
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html')));

const server = http.createServer(app);
const io = new Server(server, { serveClient: true });

/* --------------------------------- socket ---------------------------------- */

function tokenFromHandshake(socket) {
  const fromAuth = socket.handshake.auth?.token;
  if (fromAuth) return String(fromAuth);
  const raw = socket.handshake.headers.cookie || '';
  const hit = raw
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${PLAYER_COOKIE}=`));
  return hit ? decodeURIComponent(hit.slice(PLAYER_COOKIE.length + 1)) : null;
}

io.use((socket, next) => {
  const player = playerFromToken(tokenFromHandshake(socket));
  if (!player) return next(new Error('unauthorized'));
  socket.data.player = player;
  return next();
});

io.on('connection', (socket) => {
  const player = socket.data.player;
  let joinedRoom = null;

  const broadcast = () => {
    if (!joinedRoom) return;
    for (const sid of io.sockets.adapter.rooms.get(joinedRoom) || []) {
      const s = io.sockets.sockets.get(sid);
      if (!s) continue;
      s.emit('room:state', roomState(joinedRoom, s.data.player?.id));
    }
  };

  socket.on('room:join', ({ roomId } = {}, ack) => {
    const room = getRoom(roomId);
    if (!room) return ack?.({ error: 'Không tìm thấy phòng' });

    // Ngồi vào ghế trống nếu có, còn lại thì xem.
    let current = room;
    if (!seatOf(current, player.id) && current.status !== 'finished') {
      if (!current.white_id) current = updateRoom(current.id, { white_id: player.id });
      else if (!current.black_id) current = updateRoom(current.id, { black_id: player.id });
    }
    if (current.white_id && current.black_id && current.status === 'waiting') {
      current = updateRoom(current.id, { status: 'playing' });
    }

    joinedRoom = current.id;
    socket.join(current.id);
    presenceApi.addPresence(current.id, player, socket.id);
    ack?.({ ok: true, state: roomState(current.id, player.id) });
    broadcast();
    return undefined;
  });

  socket.on('room:state', (payload, ack) => {
    if (!joinedRoom) return ack?.({ error: 'Chưa vào phòng' });
    return ack?.({ ok: true, state: roomState(joinedRoom, player.id) });
  });

  const guard = (fn) => (payload, ack) => {
    if (!joinedRoom) return ack?.({ error: 'Chưa vào phòng' });
    const out = fn(payload || {});
    if (out?.error) return ack?.({ error: out.error });
    broadcast();
    return ack?.({ ok: true, ...out });
  };

  socket.on('move', guard((p) => applyMove(joinedRoom, player.id, p)));
  socket.on('resign', guard(() => resign(joinedRoom, player.id)));
  socket.on('draw:offer', guard(() => offerDraw(joinedRoom, player.id)));
  socket.on('draw:accept', guard(() => acceptDraw(joinedRoom, player.id)));
  socket.on('draw:decline', guard(() => declineDraw(joinedRoom, player.id)));
  socket.on('rematch', guard(() => requestRematch(joinedRoom, player.id)));
  socket.on('chat', guard(({ text }) => postMessage(joinedRoom, player, text)));

  socket.on('disconnect', () => {
    if (!joinedRoom) return;
    presenceApi.removePresence(joinedRoom, player, socket.id);
    broadcast();
  });
});

server.listen(PORT, () => {
  const codes = listAccessCodes();
  console.log(`\n♟  Cờ vua online đang chạy: http://localhost:${PORT}`);
  console.log(`   Trang quản trị:            http://localhost:${PORT}/admin`);
  if (ADMIN_PASSWORD === 'admin123') {
    console.log('   ⚠  Đang dùng mật khẩu quản trị mặc định "admin123" — hãy đặt ADMIN_PASSWORD trong .env');
  }
  if (!codes.length) {
    console.log('   ℹ  Chưa có mã mời nào. Tạo ở trang /admin hoặc chạy: npm run admin:code\n');
  } else {
    console.log(`   ${codes.length} mã mời trong hệ thống (${codes.filter((c) => c.active).length} đang bật)\n`);
  }
});
