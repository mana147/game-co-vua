/**
 * Kiểm thử đầu-cuối: tự khởi động server với một file SQLite tạm,
 * chạy hết kịch bản rồi dọn dẹp.  Chạy bằng: npm test
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT) || 3111;
const BASE = `http://localhost:${PORT}`;
const TMP_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'covua-test-')), 'test.db');

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), ADMIN_PASSWORD: 'test1234', DB_FILE: TMP_DB, SESSION_SECRET: 'test-secret' },
  stdio: ['ignore', 'pipe', 'inherit'],
});

process.on('exit', () => server.kill());

await (async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return;
    } catch {
      /* chưa lên */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server không khởi động được');
})();

let ok = 0;
let fail = 0;
const check = (cond, label, extra = '') => {
  if (cond) { ok += 1; console.log('  ✓', label); }
  else { fail += 1; console.log('  ✗', label, extra); }
};

async function post(path, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  let data = {};
  try { data = await res.json(); } catch {}
  return { status: res.status, data, cookies: setCookie };
}

async function get(path, headers = {}) {
  const res = await fetch(BASE + path, { headers });
  let data = {};
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

const cookieOf = (list, name) => (list.find((c) => c.startsWith(name + '=')) || '').split(';')[0];

console.log('\n== Quản trị ==');
let r = await post('/api/admin/login', { password: 'sai-mat-khau' });
check(r.status === 401, 'sai mật khẩu admin bị từ chối');

r = await post('/api/admin/login', { password: 'test1234' });
check(r.status === 200, 'đăng nhập admin thành công');
const adminCookie = cookieOf(r.cookies, 'cv_admin');
check(Boolean(adminCookie), 'nhận cookie admin');

r = await get('/api/admin/state');
check(r.status === 401, 'không có cookie thì không xem được state');

r = await post('/api/admin/codes', { label: 'Gia đình', maxUses: 0 }, { Cookie: adminCookie });
check(r.status === 200 && /^[A-Z0-9]{6}$/.test(r.data.code.code), 'tạo mã ngẫu nhiên: ' + r.data.code?.code);
const CODE = r.data.code.code;

r = await post('/api/admin/codes', { code: 'LIMIT1', maxUses: 1 }, { Cookie: adminCookie });
check(r.status === 200, 'tạo mã tự đặt LIMIT1 giới hạn 1 lượt');

console.log('\n== Đăng nhập người chơi ==');
r = await post('/api/login', { code: 'KHONGCO', name: 'Ai đó' });
check(r.status === 403, 'mã sai bị từ chối: ' + r.data.error);

r = await post('/api/login', { code: CODE, name: '' });
check(r.status === 400, 'thiếu tên bị từ chối');

r = await post('/api/login', { code: CODE, name: 'Bố' });
check(r.status === 200, 'Bố đăng nhập được');
const boCookie = cookieOf(r.cookies, 'cv_player');
const boToken = r.data.token;
check(r.data.player.id !== boToken, 'id công khai khác token bí mật');

r = await post('/api/login', { code: CODE, name: 'Bin' });
const binCookie = cookieOf(r.cookies, 'cv_player');
const binToken = r.data.token;
check(r.status === 200, 'Bin đăng nhập được');

r = await post('/api/login', { code: CODE, name: 'Mẹ' });
const meToken = r.data.token;
check(r.status === 200, 'Mẹ đăng nhập được (khán giả)');

r = await post('/api/login', { code: 'LIMIT1', name: 'Khách 1' });
check(r.status === 200, 'mã giới hạn dùng lần 1 OK');
r = await post('/api/login', { code: 'LIMIT1', name: 'Khách 2' });
check(r.status === 403 && /hết lượt/.test(r.data.error), 'mã giới hạn hết lượt bị chặn');

console.log('\n== Phòng ==');
r = await post('/api/rooms', { name: 'Bố vs Bin', color: 'white' }, { Cookie: boCookie });
check(r.status === 200, 'tạo phòng');
const ROOM = r.data.room.id;
console.log('    phòng:', ROOM);

r = await get('/api/rooms', { Cookie: boCookie });
check(r.data.mine.some((x) => x.id === ROOM), 'phòng hiện trong "ván của bạn"');
check(!JSON.stringify(r.data).includes(boToken), 'API danh sách phòng không lộ token');

console.log('\n== Chơi qua socket ==');
const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ['websocket'], auth: { token } });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });

await new Promise((resolve) => {
  const s = io(BASE, { transports: ['websocket'], auth: { token: 'token-bia-dat' } });
  s.on('connect_error', (e) => { check(e.message === 'unauthorized', 'token giả bị chặn ở socket'); s.close(); resolve(); });
});

const bo = await connect(boToken);
const bin = await connect(binToken);
const me = await connect(meToken);

const emit = (s, ev, payload) => new Promise((res) => s.emit(ev, payload, res));

let a = await emit(bo, 'room:join', { roomId: ROOM });
check(a.ok && a.state.you.seat === 'w', 'Bố ngồi ghế trắng');
a = await emit(bin, 'room:join', { roomId: ROOM });
check(a.ok && a.state.you.seat === 'b', 'Bin ngồi ghế đen');
check(a.state.room.status === 'playing', 'đủ 2 người → trạng thái đang đấu');
a = await emit(me, 'room:join', { roomId: ROOM });
check(a.ok && a.state.you.seat === null, 'Mẹ vào làm khán giả');
check(!JSON.stringify(a.state).includes(boToken) && !JSON.stringify(a.state).includes(binToken), 'state không lộ token');

a = await emit(bin, 'move', { from: 'e7', to: 'e5' });
check(a.error === 'Chưa tới lượt của bạn', 'đen không đi trước được');
a = await emit(me, 'move', { from: 'e2', to: 'e4' });
check(/chỉ đang xem/.test(a.error || ''), 'khán giả không đi được');
a = await emit(bo, 'move', { from: 'e2', to: 'e5' });
check(a.error === 'Nước đi không hợp lệ', 'nước sai luật bị chặn');

// Chiếu bí kiểu "fool's mate"
const line = [[bo, 'f2', 'f3'], [bin, 'e7', 'e5'], [bo, 'g2', 'g4'], [bin, 'd8', 'h4']];
for (const [who, from, to] of line) {
  a = await emit(who, 'move', { from, to });
  check(a.ok === true, `đi ${from}${to}`, a.error || '');
}
const st = await new Promise((res) => bo.emit('room:state', {}, res));
check(st.state.room.status === 'finished' && st.state.room.result === '0-1', 'phát hiện chiếu hết: ' + st.state.room.resultNote);
check(st.state.moves.length === 4 && st.state.moves[3].san === 'Qh4#', 'lịch sử nước đi đúng (' + st.state.moves.map((m) => m.san).join(' ') + ')');

a = await emit(bo, 'move', { from: 'a2', to: 'a3' });
check(/kết thúc/.test(a.error || ''), 'không đi được sau khi ván kết thúc');

console.log('\n== Đấu lại / chat ==');
a = await emit(bo, 'rematch', {});
check(a.waiting === true, 'một bên xin đấu lại → chờ');
a = await emit(bin, 'rematch', {});
check(a.restarted === true, 'hai bên đồng ý → ván mới');
const st2 = await new Promise((res) => bo.emit('room:state', {}, res));
check(st2.state.you.seat === 'b', 'đổi màu sau khi đấu lại');
check(st2.state.moves.length === 0 && st2.state.room.status === 'playing', 'bàn cờ được dựng lại');

a = await emit(bin, 'chat', { text: 'Ván này con đi trước nhé!' });
check(a.ok === true, 'gửi chat');
const st3 = await new Promise((res) => bo.emit('room:state', {}, res));
check(st3.state.messages.at(-1)?.text === 'Ván này con đi trước nhé!', 'chat lưu vào DB và phát lại');

console.log('\n== Hoà & đầu hàng ==');
a = await emit(bin, 'move', { from: 'd2', to: 'd4' }); // Bin giờ cầm trắng
check(a.ok === true, 'nước đi sau khi đổi màu', a.error || '');
a = await emit(bo, 'draw:offer', {});
check(a.ok === true, 'đen xin hoà');
a = await emit(bin, 'draw:accept', {});
check(a.accepted === true, 'trắng đồng ý hoà');
const st4 = await new Promise((res) => bo.emit('room:state', {}, res));
check(st4.state.room.result === '1/2-1/2', 'kết quả hoà: ' + st4.state.room.resultNote);

await emit(bo, 'rematch', {});
await emit(bin, 'rematch', {});
a = await emit(bo, 'resign', {});
check(a.ok === true, 'đầu hàng được xử lý: ' + a.note);

console.log('\n== Khoá mã ==');
r = await post(`/api/admin/codes/${CODE}/toggle`, {}, { Cookie: adminCookie });
check(r.data.code.active === 0, 'khoá mã mời');
r = await get('/api/me', { Cookie: boCookie });
check(r.status === 401, 'người dùng mã bị khoá không truy cập được nữa');
await new Promise((resolve) => {
  const s = io(BASE, { transports: ['websocket'], auth: { token: boToken } });
  s.on('connect_error', (e) => { check(e.message === 'unauthorized', 'socket từ chối mã bị khoá'); s.close(); resolve(); });
  s.on('connect', () => { check(false, 'socket từ chối mã bị khoá'); s.close(); resolve(); });
});

console.log('\n== Trang tĩnh ==');
for (const p of ['/', '/lobby', '/room/ABC12', '/admin', '/join/XYZ123', '/js/board.js', '/vendor/chess.js', '/css/style.css', '/socket.io/socket.io.js']) {
  const res = await fetch(BASE + p);
  check(res.ok, `GET ${p} → ${res.status}`);
}
const notFound = await fetch(BASE + '/khong-ton-tai');
check(notFound.status === 404, 'đường dẫn lạ trả 404');

for (const s of [bo, bin, me]) s.close();
server.kill();
fs.rmSync(path.dirname(TMP_DB), { recursive: true, force: true });
console.log(`\n${fail === 0 ? '✅' : '❌'}  ${ok} đạt, ${fail} lỗi\n`);
process.exit(fail === 0 ? 0 : 1);
