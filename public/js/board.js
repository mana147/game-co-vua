import { Chess } from '/vendor/chess.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];
const GLYPH = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const PROMO = ['q', 'r', 'b', 'n'];

/** Bàn cờ thuần DOM: bấm chọn quân → bấm ô đích. Dùng tốt cả trên điện thoại. */
export class BoardView {
  constructor(root, { onMove } = {}) {
    this.root = root;
    this.onMove = onMove || (() => {});
    this.orientation = 'w';
    this.chess = new Chess();
    this.selected = null;
    this.lastMove = null;
    this.mySeat = null; // 'w' | 'b' | null
    this.locked = true;
    this.squares = new Map();

    this.board = document.createElement('div');
    this.board.className = 'board';
    this.promo = document.createElement('div');
    this.promo.className = 'promo';
    this.promo.innerHTML = '<div class="opts"></div>';
    this.root.replaceChildren(this.board, this.promo);
    this.board.addEventListener('click', (e) => this.handleClick(e));
    this.buildSquares();
  }

  buildSquares() {
    this.board.replaceChildren();
    this.squares.clear();
    const files = this.orientation === 'w' ? FILES : [...FILES].reverse();
    const ranks = this.orientation === 'w' ? RANKS : [...RANKS].reverse();
    for (const rank of ranks) {
      for (const file of files) {
        const name = file + rank;
        const dark = (FILES.indexOf(file) + Number(rank)) % 2 === 0;
        const sq = document.createElement('div');
        sq.className = `sq ${dark ? 'dark' : 'light'}`;
        sq.dataset.sq = name;
        if (file === files[0]) {
          const c = document.createElement('span');
          c.className = 'coord rank';
          c.textContent = rank;
          sq.append(c);
        }
        if (rank === ranks[ranks.length - 1]) {
          const c = document.createElement('span');
          c.className = 'coord file';
          c.textContent = file;
          sq.append(c);
        }
        this.board.append(sq);
        this.squares.set(name, sq);
      }
    }
  }

  setOrientation(color) {
    if (color === this.orientation) return;
    this.orientation = color === 'b' ? 'b' : 'w';
    this.buildSquares();
    this.render();
  }

  /** Cập nhật từ trạng thái server gửi xuống. */
  update({ fen, lastMove, seat, canPlay }) {
    this.chess.load(fen);
    this.lastMove = lastMove || null;
    this.mySeat = seat || null;
    this.locked = !canPlay;
    this.selected = null;
    this.hidePromo();
    this.render();
  }

  render() {
    const board = this.chess.board();
    const turn = this.chess.turn();
    const check = this.chess.inCheck();
    let kingSquare = null;

    for (const row of board) {
      for (const cell of row) {
        if (cell && cell.type === 'k' && cell.color === turn) kingSquare = cell.square;
      }
    }

    const targets = this.selected ? this.legalTargets(this.selected) : new Map();

    for (const [name, sq] of this.squares) {
      sq.classList.remove('sel', 'last', 'check', 'pickable');
      sq.querySelectorAll('.piece, .dot, .ring').forEach((n) => n.remove());

      const piece = this.chess.get(name);
      if (piece) {
        const span = document.createElement('span');
        span.className = `piece ${piece.color}`;
        span.textContent = GLYPH[piece.type];
        sq.append(span);
      }

      if (this.lastMove && (name === this.lastMove.from || name === this.lastMove.to)) sq.classList.add('last');
      if (check && name === kingSquare) sq.classList.add('check');
      if (name === this.selected) sq.classList.add('sel');

      if (targets.has(name)) {
        const mark = document.createElement('span');
        mark.className = piece ? 'ring' : 'dot';
        sq.append(mark);
        sq.classList.add('pickable');
      } else if (!this.locked && piece && piece.color === this.mySeat && this.chess.turn() === this.mySeat) {
        sq.classList.add('pickable');
      }
    }
  }

  legalTargets(from) {
    const map = new Map();
    if (!from) return map;
    let moves = [];
    try {
      moves = this.chess.moves({ square: from, verbose: true });
    } catch {
      moves = [];
    }
    for (const m of moves) {
      if (!map.has(m.to)) map.set(m.to, []);
      map.get(m.to).push(m);
    }
    return map;
  }

  canMoveNow() {
    return !this.locked && this.mySeat && this.chess.turn() === this.mySeat;
  }

  handleClick(e) {
    const sq = e.target.closest('.sq');
    if (!sq) return;
    const name = sq.dataset.sq;

    if (this.selected) {
      const targets = this.legalTargets(this.selected);
      if (targets.has(name)) {
        const options = targets.get(name);
        const needsPromo = options.some((m) => m.promotion);
        if (needsPromo) this.askPromotion(this.selected, name);
        else this.onMove({ from: this.selected, to: name });
        this.selected = null;
        this.render();
        return;
      }
    }

    const piece = this.chess.get(name);
    if (this.canMoveNow() && piece && piece.color === this.mySeat) {
      this.selected = this.selected === name ? null : name;
    } else {
      this.selected = null;
    }
    this.render();
  }

  askPromotion(from, to) {
    const color = this.chess.turn();
    const opts = this.promo.querySelector('.opts');
    opts.replaceChildren();
    for (const type of PROMO) {
      const b = document.createElement('button');
      b.textContent = GLYPH[type];
      b.style.color = color === 'w' ? '#111' : '#111';
      b.title = { q: 'Hậu', r: 'Xe', b: 'Tượng', n: 'Mã' }[type];
      b.addEventListener('click', () => {
        this.hidePromo();
        this.onMove({ from, to, promotion: type });
      });
      opts.append(b);
    }
    this.promo.classList.add('show');
  }

  hidePromo() {
    this.promo.classList.remove('show');
  }
}

export function sanPairs(moves) {
  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ n: i / 2 + 1, w: moves[i]?.san || '', b: moves[i + 1]?.san || '' });
  }
  return rows;
}
