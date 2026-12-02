// 起動演出の絵（T13：仮の図形）。DOM・localStorage・Date.now() には触らず、
// canvas の 2D コンテキストに描くだけ。後でドット絵に差し替えるときも、この2つの関数の形は変えない。

const LID_OPEN_MS = 300;  // 蓋が開く時刻（演出開始からのミリ秒）
const FLAME_MS = 400;     // 炎が出る時刻

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/**
 * 手元画面。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w 論理ドット数（横）
 * @param {number} h 論理ドット数（縦）
 * @param {{t: number|null, phase: 'idle'|'igniting', left: number, size: number, frame: number}} opts
 */
export function drawHand(ctx, w, h, opts) {
  const { t, phase, left, size, frame } = opts;
  const igniting = phase === 'igniting' && t !== null;
  rect(ctx, '#10201F', 0, 0, w, h);

  // 箱（左下）：ターコイズの長方形と、その上にたばこの点（7列×2行）
  const boxW = 34;
  const boxH = 56;
  const boxX = Math.floor(w * 0.07);
  const boxY = h - boxH - 16;
  rect(ctx, '#2AB3AE', boxX, boxY, boxW, boxH);
  rect(ctx, '#0F5E5C', boxX, boxY, boxW, 2);
  for (let i = 0; i < size; i++) {
    const col = i % 7;
    const row = Math.floor(i / 7);
    const filled = i < left;
    rect(ctx, filled ? '#EDE5D3' : '#0F5E5C', boxX + 3 + col * 4, boxY + 6 + row * 4, 3, 2);
  }

  // ライター（右下）
  const lw = 24;
  const lh = 36;
  const lx = w - lw - Math.floor(w * 0.08);
  const ly = h - lh - 16;
  rect(ctx, '#8A8F8F', lx, ly, lw, lh);
  rect(ctx, '#B5BABA', lx, ly, 3, lh);
  const open = igniting && t >= LID_OPEN_MS;
  if (!open) {
    rect(ctx, '#A3A8A8', lx, ly - 8, lw, 8); // 閉じた蓋
  } else {
    rect(ctx, '#A3A8A8', lx + lw - 10, ly - 18, 10, 6); // 開いた蓋
  }

  // 炎（橙の三角）
  if (igniting && t >= FLAME_MS) {
    const fh = 12 + (frame % 3);
    const cx = lx + 8;
    const base = ly - 1;
    for (let i = 0; i < fh; i++) {
      const half = Math.max(0, Math.round(((fh - i) / fh) * 5));
      rect(ctx, i < 4 ? '#F2C14E' : '#E8873F', cx - half, base - fh + i, half * 2 + 1, 1);
    }
    ctx.fillStyle = 'rgba(232,135,63,0.18)'; // 手元が火の色に照らされる
    ctx.fillRect(0, 0, w, h);
  }
}

const SKY = {
  morning: ['#F2B880', '#F7E0B0'],
  day: ['#6FB5E0', '#BFE3F2'],
  evening: ['#7A3E5C', '#E8873F'],
  night: ['#0B1830', '#1E3A52'],
};
const GROUND = {
  morning: '#B58A5A',
  day: '#C39A62',
  evening: '#6B3F2E',
  night: '#1A2A2A',
};

/**
 * 遠景。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {{band: 'morning'|'day'|'evening'|'night', frame: number}} opts
 */
export function drawScene(ctx, w, h, opts) {
  const band = SKY[opts.band] ? opts.band : 'day';
  const [top, bottom] = SKY[band];
  const horizon = Math.floor(h * 0.7);
  const mid = Math.floor(horizon / 2);
  rect(ctx, top, 0, 0, w, mid);
  rect(ctx, bottom, 0, mid, w, horizon - mid);
  rect(ctx, GROUND[band], 0, horizon, w, h - horizon);
}
