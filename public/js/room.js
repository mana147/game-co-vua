import { $, el, mountTopbar, requireLogin, toast, copyText } from '/js/common.js';
import { BoardView, sanPairs } from '/js/board.js';

const roomId = decodeURIComponent(location.pathname.split('/')[2] || '').toUpperCase();
const player = await requireLogin();
if (player) start();

function start() {
  mountTopbar(player, { active: 'room' });

  const board = new BoardView($('#board'), { onMove: sendMove });
  const socket = io({ transports: ['websocket', 'polling'] });
  let state = null;
  let flipped = false;
  let lastChatId = 0;
  let lastPly = 0;

  $('#rid').textContent = roomId;
  $('#link').value = `${location.origin}/room/${roomId}`;
  $('#copy').addEventListener('click', () => copyText($('#link').value));
  $('#flip').addEventListener('click', () => {
    flipped = !flipped;
    applyOrientation();
  });
  $('#draw').addEventListener('click', () => act('draw:offer'));
  $('#resign').addEventListener('click', () => {
    if (confirm('Bạn chắc chắn muốn đầu hàng?')) act('resign');
  });
  $('#rematch').addEventListener('click', () => act('rematch'));

  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    socket.emit('chat', { text }, (res) => {
      if (res?.error) toast(res.error);
    });
  });

  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') {
      location.replace(`/?next=${encodeURIComponent(location.pathname)}`);
    } else {
      toast('Mất kết nối, đang thử lại…');
    }
  });

  socket.on('connect', () => {
    socket.emit('room:join', { roomId }, (res) => {
      if (res?.error) {
        toast(res.error);
        setTimeout(() => location.replace('/lobby'), 1500);
        return;
      }
      apply(res.state);
    });
  });

  socket.on('room:state', apply);

  function act(event, payload = {}) {
    socket.emit(event, payload, (res) => {
      if (res?.error) toast(res.error);
      else if (res?.waiting) toast('Đã gửi lời mời đấu lại, chờ đối thủ.');
      else if (res?.restarted) toast('Ván mới bắt đầu — hai bên đã đổi màu.');
      else if (res?.declined) toast('Đã từ chối hoà.');
    });
  }

  function sendMove({ from, to, promotion }) {
    socket.emit('move', { from, to, promotion }, (res) => {
      if (res?.error) {
        toast(res.error);
        if (state) apply(state); // vẽ lại theo trạng thái server
      }
    });
  }

  function mySeat() {
    return state?.you?.seat || null;
  }

  function applyOrientation() {
    const base = mySeat() === 'b' ? 'b' : 'w';
    board.setOrientation(flipped ? (base === 'w' ? 'b' : 'w') : base);
    if (state) renderPlayers(state);
  }

  function apply(next) {
    const first = !state;
    state = next;
    document.title = `${state.room.name || 'Ván cờ'} · ${roomId}`;
    $('#room-title').textContent = state.room.name || 'Ván cờ';
    $('#watchers').textContent = String(state.watchers.length);

    if (first) applyOrientation();

    board.update({
      fen: state.fen,
      lastMove: state.lastMove,
      seat: mySeat(),
      canPlay: state.room.status === 'playing' && Boolean(mySeat()),
    });

    renderPlayers(state);
    renderMoves(state);
    renderBanner(state);
    renderChat(state);
    notifyMove(state);
  }

  function seatInfo(state, color) {
    const p = color === 'w' ? state.white : state.black;
    return {
      name: p?.name || 'Đang chờ người chơi…',
      online: Boolean(p?.online),
      isYou: p && state.you.id && p.id === state.you.id,
      turn: state.room.status === 'playing' && state.turn === color,
    };
  }

  function renderPlayers(state) {
    const bottomColor = board.orientation;
    const topColor = bottomColor === 'w' ? 'b' : 'w';
    fillPlayer($('#bottom-player'), bottomColor, seatInfo(state, bottomColor));
    fillPlayer($('#top-player'), topColor, seatInfo(state, topColor));
  }

  function fillPlayer(node, color, info) {
    node.querySelector('.chip').className = `chip ${color}`;
    node.querySelector('.nm').textContent = info.name + (info.isYou ? ' (bạn)' : '');
    node.querySelector('.dotstat').className = `dotstat ${info.online ? 'on' : ''}`;
    node.classList.toggle('turn', info.turn);
  }

  function renderMoves(state) {
    const box = $('#moves');
    if (!state.moves.length) {
      box.replaceChildren(el('p', { class: 'small muted' }, 'Chưa có nước nào.'));
      return;
    }
    const table = el('table');
    for (const row of sanPairs(state.moves)) {
      table.append(
        el('tr', {}, el('td', { class: 'n' }, `${row.n}.`), el('td', {}, row.w), el('td', {}, row.b)),
      );
    }
    box.replaceChildren(table);
    box.scrollTop = box.scrollHeight;
  }

  function renderBanner(state) {
    const banner = $('#banner');
    const seat = mySeat();
    const nodes = [];

    if (state.room.status === 'finished') {
      nodes.push(el('div', { class: 'result-banner' }, `${state.room.resultNote || 'Ván đã kết thúc'} (${state.room.result || ''})`));
    } else if (state.room.status === 'waiting') {
      nodes.push(el('div', { class: 'result-banner' }, 'Đang chờ người thứ hai — gửi link phòng cho người thân.'));
    } else if (seat) {
      const yourTurn = state.turn === seat;
      nodes.push(
        el(
          'div',
          { class: 'result-banner', style: yourTurn ? '' : 'background:#20242f;border-color:#333949' },
          yourTurn ? (state.inCheck ? 'Tới lượt bạn — đang bị chiếu!' : 'Tới lượt bạn') : 'Đang chờ đối thủ đi…',
        ),
      );
    }

    if (state.offers.draw && seat && state.offers.draw !== seat && state.room.status === 'playing') {
      nodes.push(
        el(
          'div',
          { class: 'row', style: 'margin-top:8px' },
          el('span', { class: 'small' }, 'Đối thủ xin hoà.'),
          el('button', { class: 'small', onclick: () => act('draw:accept') }, 'Đồng ý'),
          el('button', { class: 'small ghost', onclick: () => act('draw:decline') }, 'Từ chối'),
        ),
      );
    } else if (state.offers.draw && state.offers.draw === seat) {
      nodes.push(el('p', { class: 'small muted' }, 'Đã gửi lời mời hoà, đang chờ trả lời.'));
    }

    banner.replaceChildren(...nodes);

    const finished = state.room.status === 'finished';
    $('#rematch').style.display = finished && seat ? '' : 'none';
    $('#draw').disabled = !seat || state.room.status !== 'playing';
    $('#resign').disabled = !seat || state.room.status !== 'playing';
    if (finished && state.offers.rematch.includes(seat)) $('#rematch').textContent = 'Đang chờ đối thủ…';
    else $('#rematch').textContent = 'Đấu lại';
  }

  function renderChat(state) {
    const box = $('#chat');
    box.replaceChildren();
    for (const m of state.messages) {
      box.append(el('div', { class: 'msg' }, el('span', { class: 'who' }, `${m.name}: `), m.text));
    }
    const newest = state.messages.at(-1);
    if (newest && lastChatId && newest.id > lastChatId && newest.from !== state.you.id) {
      toast(`${newest.name}: ${newest.text.slice(0, 60)}`);
    }
    lastChatId = newest ? newest.id : 0;
    box.scrollTop = box.scrollHeight;
  }

  function notifyMove(state) {
    const ply = state.moves.length;
    if (ply > lastPly && lastPly > 0) {
      const last = state.moves.at(-1);
      if (mySeat() && last.color !== mySeat()) toast(`Đối thủ đi ${last.san}`);
    }
    lastPly = ply;
  }
}
