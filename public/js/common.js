export async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data;
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastTimer = null;
export function toast(message) {
  let node = document.querySelector('.toast');
  if (!node) {
    node = el('div', { class: 'toast' });
    document.body.append(node);
  }
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 2600);
}

export function showAlert(node, message, kind = 'err') {
  if (!node) return;
  node.className = `alert show ${kind}`;
  node.textContent = message;
}

export function hideAlert(node) {
  if (node) node.className = 'alert';
}

export async function requireLogin() {
  try {
    const { player } = await api('/api/me');
    return player;
  } catch {
    const next = encodeURIComponent(location.pathname + location.search);
    location.replace(`/?next=${next}`);
    return null;
  }
}

export function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s} giây trước`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ trước`;
  return `${Math.floor(h / 24)} ngày trước`;
}

export function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('vi-VN', { hour12: false });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Đã sao chép');
  } catch {
    toast('Không sao chép được, hãy chọn và copy thủ công');
  }
}

export function mountTopbar(player, { active } = {}) {
  const bar = $('#topbar');
  if (!bar) return;
  bar.append(
    el('div', { class: 'brand' }, '♞ Cờ vua gia đình'),
    el('div', { class: 'spacer' }),
    active === 'lobby' ? null : el('a', { class: 'btn ghost small', href: '/lobby' }, 'Sảnh'),
    el('span', { class: 'who' }, player ? `${player.name} · mã ${player.code}` : ''),
    el(
      'button',
      {
        class: 'ghost small',
        onclick: async () => {
          await api('/api/logout', { method: 'POST' });
          location.href = '/';
        },
      },
      'Thoát',
    ),
  );
}
