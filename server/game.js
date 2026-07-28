import crypto from 'node:crypto';
import { Chess } from 'chess.js';
import {
  addMessage,
  addMove,
  clearMoves,
  getRoom,
  listMessages,
  listMoves,
  updateRoom,
} from './db.js';

export const START_FEN = new Chess().fen();

/** Id công khai suy ra từ token — không bao giờ lộ token của người chơi ra client. */
export function publicId(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 12);
}

/* --------------------------- ván cờ trong bộ nhớ --------------------------- */

const games = new Map(); // roomId -> Chess

export function getGame(roomId) {
  if (games.has(roomId)) return games.get(roomId);
  const room = getRoom(roomId);
  if (!room) return null;
  const chess = new Chess();
  for (const m of listMoves(roomId)) {
    try {
      chess.move({ from: m.from_sq, to: m.to_sq, promotion: m.promotion || undefined });
    } catch {
      break; // dữ liệu không nhất quán: dùng tới đâu hay tới đó
    }
  }
  games.set(roomId, chess);
  return chess;
}

export function resetGame(roomId) {
  const chess = new Chess();
  games.set(roomId, chess);
  return chess;
}

export function forgetGame(roomId) {
  games.delete(roomId);
}

/* ------------------------------- kết quả ván ------------------------------- */

function outcome(chess) {
  if (!chess.isGameOver()) return null;
  if (chess.isCheckmate()) {
    const loser = chess.turn(); // bên tới lượt bị chiếu hết
    return {
      result: loser === 'w' ? '0-1' : '1-0',
      note: `Chiếu hết — ${loser === 'w' ? 'Đen' : 'Trắng'} thắng`,
    };
  }
  if (chess.isStalemate()) return { result: '1/2-1/2', note: 'Hoà — hết nước đi (stalemate)' };
  if (chess.isInsufficientMaterial()) return { result: '1/2-1/2', note: 'Hoà — không đủ quân chiếu hết' };
  if (chess.isThreefoldRepetition()) return { result: '1/2-1/2', note: 'Hoà — lặp nước 3 lần' };
  if (chess.isDraw()) return { result: '1/2-1/2', note: 'Hoà — luật 50 nước' };
  return { result: '1/2-1/2', note: 'Hoà' };
}

/* ------------------------------- hiện diện -------------------------------- */

const presence = new Map(); // roomId -> Map(publicId -> { name, sockets:Set<string> })
const offers = new Map(); // roomId -> { draw: 'w'|'b'|null, rematch: Set<'w'|'b'> }

function getOffers(roomId) {
  if (!offers.has(roomId)) offers.set(roomId, { draw: null, rematch: new Set() });
  return offers.get(roomId);
}

function addPresence(roomId, player, socketId) {
  if (!presence.has(roomId)) presence.set(roomId, new Map());
  const room = presence.get(roomId);
  const pid = publicId(player.id);
  if (!room.has(pid)) room.set(pid, { name: player.name, sockets: new Set() });
  const entry = room.get(pid);
  entry.name = player.name;
  entry.sockets.add(socketId);
}

function removePresence(roomId, player, socketId) {
  const room = presence.get(roomId);
  if (!room) return;
  const pid = publicId(player.id);
  const entry = room.get(pid);
  if (!entry) return;
  entry.sockets.delete(socketId);
  if (entry.sockets.size === 0) room.delete(pid);
  if (room.size === 0) presence.delete(roomId);
}

function isOnline(roomId, playerToken) {
  if (!playerToken) return false;
  return Boolean(presence.get(roomId)?.has(publicId(playerToken)));
}

function watchers(roomId, room) {
  const seated = new Set([room.white_id, room.black_id].filter(Boolean).map(publicId));
  const all = presence.get(roomId);
  if (!all) return [];
  return [...all.entries()].filter(([pid]) => !seated.has(pid)).map(([pid, v]) => ({ id: pid, name: v.name }));
}

/* ------------------------------ trạng thái phòng ---------------------------- */

export function seatOf(room, playerId) {
  if (playerId && room.white_id === playerId) return 'w';
  if (playerId && room.black_id === playerId) return 'b';
  return null;
}

export function roomState(roomId, viewerId = null) {
  const room = getRoom(roomId);
  if (!room) return null;
  const chess = getGame(roomId);
  const o = getOffers(roomId);
  const moves = listMoves(roomId).map((m) => ({
    ply: m.ply,
    color: m.color,
    san: m.san,
    from: m.from_sq,
    to: m.to_sq,
  }));

  return {
    room: {
      id: room.id,
      name: room.name,
      status: room.status,
      result: room.result,
      resultNote: room.result_note,
      createdAt: room.created_at,
    },
    fen: chess.fen(),
    turn: chess.turn(),
    inCheck: chess.inCheck(),
    lastMove: moves.length ? { from: moves[moves.length - 1].from, to: moves[moves.length - 1].to } : null,
    moves,
    white: room.white_id
      ? { id: publicId(room.white_id), name: playerName(room.white_id), online: isOnline(roomId, room.white_id) }
      : null,
    black: room.black_id
      ? { id: publicId(room.black_id), name: playerName(room.black_id), online: isOnline(roomId, room.black_id) }
      : null,
    watchers: watchers(roomId, room),
    you: {
      seat: seatOf(room, viewerId),
      id: viewerId ? publicId(viewerId) : null,
    },
    offers: {
      draw: o.draw,
      rematch: [...o.rematch],
    },
    messages: listMessages(roomId, 80).map(publicMessage),
  };
}

function publicMessage(m) {
  return { id: m.id, name: m.name, text: m.text, at: m.created_at, from: m.player_id ? publicId(m.player_id) : null };
}

let nameLookup = () => '';
export function setNameLookup(fn) {
  nameLookup = fn;
}
function playerName(id) {
  return nameLookup(id) || 'Người chơi';
}

/** Dạng công khai của một phòng dùng cho danh sách sảnh. */
export function publicRoom(row) {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    result: row.result,
    resultNote: row.result_note,
    white: row.white_name || null,
    black: row.black_name || null,
    moveCount: row.move_count ?? 0,
    seatsFree: (row.white_id ? 0 : 1) + (row.black_id ? 0 : 1),
    updatedAt: row.updated_at,
  };
}

/* --------------------------------- hành động -------------------------------- */

export function applyMove(roomId, playerId, { from, to, promotion }) {
  const room = getRoom(roomId);
  if (!room) return { error: 'Phòng không tồn tại' };
  if (room.status === 'finished') return { error: 'Ván đã kết thúc' };

  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn chỉ đang xem ván này' };
  if (!room.white_id || !room.black_id) return { error: 'Đang chờ đủ hai người chơi' };

  const chess = getGame(roomId);
  if (chess.turn() !== seat) return { error: 'Chưa tới lượt của bạn' };

  let move;
  try {
    move = chess.move({ from, to, promotion: promotion || undefined });
  } catch {
    move = null;
  }
  if (!move) return { error: 'Nước đi không hợp lệ' };

  const ply = listMoves(roomId).length + 1;
  addMove(roomId, {
    ply,
    color: move.color,
    san: move.san,
    from: move.from,
    to: move.to,
    promotion: move.promotion || null,
    fenAfter: chess.fen(),
  });

  const o = getOffers(roomId);
  o.draw = null; // đi một nước là huỷ lời mời hoà đang chờ

  const end = outcome(chess);
  updateRoom(roomId, {
    fen: chess.fen(),
    status: end ? 'finished' : 'playing',
    result: end ? end.result : null,
    result_note: end ? end.note : null,
  });

  return { ok: true, move, end };
}

export function resign(roomId, playerId) {
  const room = getRoom(roomId);
  if (!room) return { error: 'Phòng không tồn tại' };
  if (room.status === 'finished') return { error: 'Ván đã kết thúc' };
  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn không phải người chơi trong ván này' };

  const result = seat === 'w' ? '0-1' : '1-0';
  const note = `${seat === 'w' ? 'Trắng' : 'Đen'} đầu hàng`;
  updateRoom(roomId, { status: 'finished', result, result_note: note });
  getOffers(roomId).draw = null;
  return { ok: true, result, note };
}

export function offerDraw(roomId, playerId) {
  const room = getRoom(roomId);
  if (!room || room.status === 'finished') return { error: 'Ván đã kết thúc' };
  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn không phải người chơi trong ván này' };
  if (!room.white_id || !room.black_id) return { error: 'Chưa đủ hai người chơi' };
  const o = getOffers(roomId);
  if (o.draw === seat) return { error: 'Bạn đã mời hoà rồi' };
  if (o.draw && o.draw !== seat) return acceptDraw(roomId, playerId); // hai bên cùng mời = đồng ý
  o.draw = seat;
  return { ok: true, by: seat };
}

export function acceptDraw(roomId, playerId) {
  const room = getRoom(roomId);
  if (!room || room.status === 'finished') return { error: 'Ván đã kết thúc' };
  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn không phải người chơi trong ván này' };
  const o = getOffers(roomId);
  if (!o.draw || o.draw === seat) return { error: 'Không có lời mời hoà nào' };
  o.draw = null;
  updateRoom(roomId, { status: 'finished', result: '1/2-1/2', result_note: 'Hoà — hai bên đồng ý' });
  return { ok: true, accepted: true };
}

export function declineDraw(roomId, playerId) {
  const room = getRoom(roomId);
  if (!room) return { error: 'Phòng không tồn tại' };
  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn không phải người chơi trong ván này' };
  const o = getOffers(roomId);
  if (!o.draw || o.draw === seat) return { error: 'Không có lời mời hoà nào' };
  o.draw = null;
  return { ok: true, declined: true };
}

/** Xin đấu lại: cả hai bên cùng bấm thì bàn cờ được dựng lại và đổi màu. */
export function requestRematch(roomId, playerId) {
  const room = getRoom(roomId);
  if (!room) return { error: 'Phòng không tồn tại' };
  if (room.status !== 'finished') return { error: 'Ván chưa kết thúc' };
  const seat = seatOf(room, playerId);
  if (!seat) return { error: 'Bạn không phải người chơi trong ván này' };
  if (!room.white_id || !room.black_id) return { error: 'Chưa đủ hai người chơi' };

  const o = getOffers(roomId);
  o.rematch.add(seat);
  if (o.rematch.size < 2) return { ok: true, waiting: true, by: seat };

  o.rematch.clear();
  o.draw = null;
  clearMoves(roomId);
  const chess = resetGame(roomId);
  updateRoom(roomId, {
    fen: chess.fen(),
    status: 'playing',
    result: null,
    result_note: null,
    white_id: room.black_id, // đổi màu cho công bằng
    black_id: room.white_id,
  });
  return { ok: true, restarted: true };
}

export function postMessage(roomId, player, text) {
  const clean = String(text || '').trim().slice(0, 500);
  if (!clean) return { error: 'Tin nhắn rỗng' };
  const row = addMessage(roomId, { playerId: player.id, name: player.name, text: clean });
  return { ok: true, message: publicMessage(row) };
}

export const presenceApi = { addPresence, removePresence, isOnline, getOffers };
