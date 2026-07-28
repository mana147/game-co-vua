import { $, api, el, fmtDate, showAlert, hideAlert, toast, copyText } from '/js/common.js';

const loginView = $('#login-view');
const panelView = $('#panel-view');

boot();

async function boot() {
  try {
    await load();
  } catch {
    loginView.style.display = '';
    $('#password').focus();
  }
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAlert($('#login-alert'));
  try {
    await api('/api/admin/login', { method: 'POST', body: { password: $('#password').value } });
    loginView.style.display = 'none';
    await load();
  } catch (err) {
    showAlert($('#login-alert'), err.message);
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' });
  location.reload();
});

$('#create-code').addEventListener('click', async () => {
  hideAlert($('#code-alert'));
  try {
    const { code } = await api('/api/admin/codes', {
      method: 'POST',
      body: {
        label: $('#label').value,
        code: $('#custom').value.trim(),
        maxUses: Number($('#maxUses').value) || 0,
        expiresInDays: Number($('#days').value) || 0,
      },
    });
    $('#label').value = '';
    $('#custom').value = '';
    showAlert($('#code-alert'), `Đã tạo mã ${code.code}. Link mời: ${location.origin}/join/${code.code}`, 'ok');
    await load();
  } catch (err) {
    showAlert($('#code-alert'), err.message);
  }
});

async function load() {
  const data = await api('/api/admin/state');
  panelView.style.display = '';
  loginView.style.display = 'none';
  renderStats(data.stats);
  renderCodes(data.codes);
  renderRooms(data.rooms);
  renderPlayers(data.players);
}

function renderStats(s) {
  const items = [
    ['Mã đang bật', `${s.activeCodes}/${s.codes}`],
    ['Người chơi', s.players],
    ['Phòng', s.rooms],
    ['Đang đấu', s.playing],
    ['Tổng nước đi', s.moves],
  ];
  $('#stats').replaceChildren(
    ...items.map(([k, v]) => el('div', { class: 'stat' }, el('div', { class: 'v' }, String(v)), el('div', { class: 'k' }, k))),
  );
}

function renderCodes(codes) {
  const body = $('#codes');
  body.replaceChildren();
  if (!codes.length) {
    body.append(el('tr', {}, el('td', { colspan: '7', class: 'muted' }, 'Chưa có mã nào — tạo mã đầu tiên ở trên.')));
    return;
  }
  for (const c of codes) {
    const link = `${location.origin}/join/${c.code}`;
    body.append(
      el(
        'tr',
        {},
        el('td', {}, el('b', { class: 'rid' }, c.code)),
        el('td', {}, c.label || '—'),
        el('td', {}, c.max_uses > 0 ? `${c.uses}/${c.max_uses}` : String(c.uses)),
        el('td', {}, String(c.player_count)),
        el('td', {}, c.expires_at ? fmtDate(c.expires_at) : '—'),
        el('td', {}, el('span', { class: `badge ${c.active ? 'on' : 'off'}` }, c.active ? 'Đang bật' : 'Đã khoá')),
        el(
          'td',
          {},
          el(
            'div',
            { class: 'row' },
            el('button', { class: 'small ghost', onclick: () => copyText(link) }, 'Copy link'),
            el(
              'button',
              {
                class: 'small ghost',
                onclick: async () => {
                  await api(`/api/admin/codes/${c.code}/toggle`, { method: 'POST' });
                  await load();
                },
              },
              c.active ? 'Khoá' : 'Mở',
            ),
            el(
              'button',
              {
                class: 'small danger',
                onclick: async () => {
                  if (!confirm(`Xoá mã ${c.code}? Người đã dùng mã này sẽ bị đăng xuất và mất các ván của họ.`)) return;
                  await api(`/api/admin/codes/${c.code}`, { method: 'DELETE' });
                  toast('Đã xoá mã');
                  await load();
                },
              },
              'Xoá',
            ),
          ),
        ),
      ),
    );
  }
}

function renderRooms(rooms) {
  const body = $('#rooms');
  body.replaceChildren();
  if (!rooms.length) {
    body.append(el('tr', {}, el('td', { colspan: '7', class: 'muted' }, 'Chưa có phòng nào.')));
    return;
  }
  for (const r of rooms) {
    const badge =
      r.status === 'playing'
        ? el('span', { class: 'badge play' }, 'Đang đấu')
        : r.status === 'finished'
          ? el('span', { class: 'badge' }, `Xong ${r.result || ''}`)
          : el('span', { class: 'badge on' }, 'Đang chờ');
    body.append(
      el(
        'tr',
        {},
        el('td', {}, el('a', { class: 'rid', href: `/room/${r.id}` }, r.id)),
        el('td', {}, r.name || '—'),
        el('td', {}, r.white || '—'),
        el('td', {}, r.black || '—'),
        el('td', {}, String(r.moveCount)),
        el('td', {}, badge),
        el(
          'td',
          {},
          el(
            'button',
            {
              class: 'small danger',
              onclick: async () => {
                if (!confirm(`Xoá phòng ${r.id}?`)) return;
                await api(`/api/admin/rooms/${r.id}`, { method: 'DELETE' });
                await load();
              },
            },
            'Xoá',
          ),
        ),
      ),
    );
  }
}

function renderPlayers(players) {
  const body = $('#players');
  body.replaceChildren();
  if (!players.length) {
    body.append(el('tr', {}, el('td', { colspan: '4', class: 'muted' }, 'Chưa có ai vào chơi.')));
    return;
  }
  for (const p of players) {
    body.append(
      el(
        'tr',
        {},
        el('td', {}, p.name),
        el('td', {}, el('span', { class: 'rid' }, p.code)),
        el('td', {}, fmtDate(p.createdAt)),
        el('td', {}, fmtDate(p.lastSeen)),
      ),
    );
  }
}
