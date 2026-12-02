// 起動演出の絵（T14：手元のドット絵）。DOM・localStorage・Date.now() には触らず、
// canvas の 2D コンテキストに fillRect の整数座標だけで描く（光の重ねだけ半透明）。
// drawHand / drawScene の引数の形は変えない。

// 論理座標 → 画面のドットへの変換。drawHand の間だけ拡大する（既定は等倍）。
// 各矩形の端を丸めてから幅を出すので、拡大しても隙間も重なりも出ない。
const T = { s: 1, cx: 0, cy: 0, ay: 0 };
function mapX(x) { return Math.round(T.cx + T.s * (x - T.cx)); }
function mapY(y) { return Math.round(T.cy + T.s * (y - T.ay)); }
function fr(ctx, x, y, w, h) {
  const x0 = mapX(x);
  const y0 = mapY(y);
  ctx.fillRect(x0, y0, mapX(x + w) - x0, mapY(y + h) - y0);
}
function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  fr(ctx, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

const HINT_ROWS = 12; // 下端のヒント用の空き

// ---- 色 ----
const SKIN = { base: '#D59A6E', sh: '#A8704C', hl: '#EDBF94', ol: '#6B4632' };
const SLEEVE = { base: '#5B4130', sh: '#3E2C20', cuff: '#2E2118' };
const BOX = { base: '#2AB3AE', sh: '#1E8A86', hl: '#5FD3CD', ol: '#0F5E5C', lid: '#167C78' };
const CIG = { base: '#D9A96A', sh: '#B07A3E', hl: '#F0CD94', hole: '#1A1410' };
const SILVER = { base: '#B8BEC2', sh: '#7E858A', hl: '#E8ECEE', ol: '#4A5055' };
const WARM = 'rgba(242,178,122,0.85)';

// ---- 背景（画面座標で描く） ----
const BG_TOP = [0x0e, 0x1a, 0x19];
const BG_BOTTOM = [0x1a, 0x15, 0x12];
const BG_STEPS = 5;
const STARS = [[0.08, 0.2], [0.21, 0.55], [0.37, 0.12], [0.5, 0.4], [0.66, 0.25], [0.78, 0.6], [0.9, 0.15], [0.3, 0.75], [0.58, 0.8]];
const MESAS = [[0.1, 0.24, 8], [0.5, 0.3, 12], [0.84, 0.2, 7]]; // 中心・幅（w比）・高さ

function bgColor(i) {
  const f = i / (BG_STEPS - 1);
  const c = BG_TOP.map((v, k) => Math.round(v + (BG_BOTTOM[k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function drawBackground(ctx, w, h, frame) {
  const bandH = h / BG_STEPS;
  for (let i = 0; i < BG_STEPS; i++) {
    const y0 = Math.round(i * bandH);
    const y1 = Math.round((i + 1) * bandH);
    ctx.fillStyle = bgColor(i);
    ctx.fillRect(0, y0, w, y1 - y0);
    if (i > 0) {
      // 境目の1行を市松にして前の段の色を混ぜる
      ctx.fillStyle = bgColor(i - 1);
      for (let x = (y0 % 2); x < w; x += 2) ctx.fillRect(x, y0, 1, 1);
    }
  }
  // ごく暗い遠景：星、地平線、メサ
  const hor = Math.round(h * 0.34);
  STARS.forEach(([fx, fy], i) => {
    const twinkle = (frame * 7 + i * 13) % 53 === 0;
    ctx.fillStyle = twinkle ? '#1F2B31' : '#3A4A55';
    ctx.fillRect(Math.round(w * fx), Math.round((hor - 6) * fy) + 2, 1, 1);
  });
  ctx.fillStyle = '#152322';
  for (const [fx, fw, mh] of MESAS) {
    const mw = Math.round(w * fw);
    const mx = Math.round(w * fx - mw / 2);
    ctx.fillRect(mx + 2, hor - mh, mw - 4, mh);          // 上の段
    ctx.fillRect(mx, hor - Math.round(mh * 0.45), mw, Math.round(mh * 0.45)); // すそ
  }
  ctx.fillRect(0, hor - 1, w, 3); // 地平線
  // 周辺を少し暗くする（段階的な帯）
  [0.3, 0.18, 0.09].forEach((a, k) => {
    ctx.fillStyle = `rgba(0,0,0,${a})`;
    ctx.fillRect(k * 2, 0, 2, h);
    ctx.fillRect(w - k * 2 - 2, 0, 2, h);
    ctx.fillRect(0, k * 2, w, 2);
  });
}

// ---- 手の部品 ----
// 指：dir=+1 は右に先端、-1 は左に先端。sx は根元側の端、len は長さ。
function fingerShapes(sx, y, len, h, dir) {
  if (dir > 0) return [[sx, y, len - 1, h], [sx + len - 1, y + 1, 1, h - 2]];
  return [[sx - len + 2, y, len - 1, h], [sx - len + 1, y + 1, 1, h - 2]];
}

function paintSkin(ctx, shapes) {
  for (const [x, y, w, h] of shapes) rect(ctx, SKIN.ol, x - 1, y - 1, w + 2, h + 2);
  for (const [x, y, w, h] of shapes) rect(ctx, SKIN.base, x, y, w, h);
}

function fingerDetail(ctx, sx, y, len, h, dir) {
  const x = dir > 0 ? sx : sx - len + 1;
  rect(ctx, SKIN.hl, dir > 0 ? x + 1 : x + 2, y, len - 3, 1);       // 上の光
  rect(ctx, SKIN.sh, x, y + h - 1, len - 1, 1);                       // 下の影（指の間）
  const kx = dir > 0 ? sx + len - 8 : sx - len + 8;                   // 関節
  rect(ctx, SKIN.sh, kx, y + 1, 1, h - 2);
  rect(ctx, SKIN.sh, kx + (dir > 0 ? -4 : 4), y + 2, 1, h - 3);
}

function glowDisc(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy));
    ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
  }
}

// ---- 箱と左手 ----
function drawBox(ctx, x0, y0, left, size) {
  const cols = Math.max(1, Math.ceil(size / 2));
  const slots = cols * 2;
  const cw = Math.max(2, Math.min(4, Math.floor(32 / cols)));
  const cx0 = x0 + Math.floor((38 - cols * cw) / 2);

  // 奥に倒れたふた
  rect(ctx, BOX.ol, x0 + 1, y0 - 9, 36, 6);
  rect(ctx, BOX.lid, x0 + 2, y0 - 8, 34, 4);
  rect(ctx, BOX.sh, x0 + 2, y0 - 5, 34, 1);
  rect(ctx, BOX.ol, x0, y0 - 5, 38, 2);

  // 内枠（生成り）と銀紙
  rect(ctx, '#EDE5D3', x0 + 1, y0 - 4, 36, 8);
  rect(ctx, '#C9CED1', x0 + 1, y0 + 3, 36, 2);
  rect(ctx, '#9AA1A5', x0 + 1, y0 + 4, 36, 1);

  // たばこ（2列）：手前の列の左から空く
  const empty = Math.max(0, slots - Math.max(0, Math.min(left, slots)));
  for (let row = 0; row < 2; row++) {
    const y = row === 0 ? y0 - 3 : y0; // row0 奥、row1 手前
    for (let c = 0; c < cols; c++) {
      const rank = row === 1 ? c : cols + c;
      const x = cx0 + c * cw;
      if (rank < empty) {
        rect(ctx, CIG.hole, x, y, cw, 3);
        rect(ctx, '#0C0907', x, y, cw, 1);
      } else {
        rect(ctx, CIG.base, x, y, cw, 3);
        rect(ctx, CIG.hl, x + 1, y, cw - 2, 1);
        rect(ctx, CIG.sh, x, y + 2, cw, 1);
        rect(ctx, CIG.sh, x + cw - 1, y + 1, 1, 1);
      }
    }
  }
  rect(ctx, BOX.ol, x0, y0 + 5, 38, 1);

  // 箱の正面
  rect(ctx, BOX.ol, x0, y0 + 5, 38, 48);
  rect(ctx, BOX.base, x0 + 1, y0 + 6, 36, 46);
  rect(ctx, BOX.hl, x0 + 1, y0 + 6, 36, 1);
  rect(ctx, BOX.hl, x0 + 1, y0 + 6, 1, 46);
  rect(ctx, BOX.sh, x0 + 33, y0 + 7, 4, 45);
  rect(ctx, BOX.sh, x0 + 2, y0 + 50, 35, 2);
  rect(ctx, BOX.sh, x0 + 2, y0 + 10, 31, 1); // ふたの付け根の線
}

function leftFingerSpec(x0, y0) {
  return [
    { y: y0 + 24, tip: x0 + 18 },
    { y: y0 + 29, tip: x0 + 19 },
    { y: y0 + 34, tip: x0 + 17 },
    { y: y0 + 39, tip: x0 + 13 },
  ].map((f) => ({ ...f, sx: x0 - 6, len: f.tip - (x0 - 6) + 1 }));
}

function drawLeftHand(ctx, yEnd, x0, y0, lit) {
  const ycuff = y0 + 60;
  const palm = [
    [x0 - 15, y0 + 14, 15, 41],
    [x0 - 15, y0 + 48, 23, 9],
    [x0 - 16, y0 + 54, 21, 8],
  ];
  const fingers = leftFingerSpec(x0, y0);
  const shapes = [...palm];
  for (const f of fingers) shapes.push(...fingerShapes(f.sx, f.y, f.len, 5, 1));
  // 親指：箱の左の側面から正面の上のほうへ巻きつく（先端は箱の上端より下）
  const thumb = { sx: x0 - 8, y: y0 + 16, len: 18 };
  shapes.push(...fingerShapes(thumb.sx, thumb.y, thumb.len, 5, 1));
  paintSkin(ctx, shapes);
  rect(ctx, SKIN.sh, x0 - 15, y0 + 14, 2, 43);
  rect(ctx, SKIN.sh, x0 - 8, y0 + 50, 14, 2);
  for (const f of fingers) fingerDetail(ctx, f.sx, f.y, f.len, 5, 1);
  fingerDetail(ctx, thumb.sx, thumb.y, thumb.len, 5, 1);
  rect(ctx, '#F3D3B8', thumb.sx + thumb.len - 4, thumb.y + 1, 1, 1); // 爪のハイライト
  // 袖
  for (let y = ycuff; y < yEnd; y++) {
    const s = Math.floor((y - ycuff) * 0.45);
    const l = x0 - 18 - s;
    const r = x0 + 8 - s;
    rect(ctx, SLEEVE.base, l, y, r - l, 1);
    rect(ctx, SLEEVE.sh, r - 4, y, 4, 1);
    rect(ctx, SLEEVE.cuff, l, y, 1, 1);
  }
  rect(ctx, SLEEVE.cuff, x0 - 19, ycuff, 28, 1);
  rect(ctx, SLEEVE.sh, x0 - 19, ycuff + 1, 28, 1);
  for (let k = 0; k < 4; k++) rect(ctx, SLEEVE.sh, x0 - 12 - k * 2, ycuff + 5 + k * 5, 6, 1); // しわ
  if (lit) {
    ctx.fillStyle = WARM;
    fr(ctx, x0 + 36, y0 + 7, 1, 44);                                     // 箱の右の縁
    for (const f of fingers) fr(ctx, f.tip + 1, f.y + 1, 1, 3);          // 指先
    fr(ctx, thumb.sx + thumb.len, thumb.y + 1, 1, 3);
  }
}

// ---- ライターと右手（胴 22x32、蓋 22x9） ----
const LW = 22;
const LH = 9;

function drawLid(ctx, px, py, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  for (let ty = -LW - 2; ty <= LW + 2; ty++) {
    for (let tx = -LW - 2; tx <= LW + 2; tx++) {
      const x = tx + 0.5;
      const y = ty + 0.5;
      const u = x * c + y * s;
      const v = -x * s + y * c;
      if (u < -LW || u >= 0 || v < -LH || v >= 0) continue;
      const iu = Math.floor(u + LW);
      const iv = Math.floor(v + LH);
      let col = SILVER.base;
      if (iu <= 2) col = SILVER.hl;
      else if (iu >= 18) col = SILVER.sh;
      if (iv === 1 && iu > 0 && iu < LW - 1) col = SILVER.hl;
      if (iu === 0 || iu === LW - 1 || iv === 0 || iv === LH - 1) col = SILVER.ol;
      if (iu >= LW - 3 && iv >= 3 && iv <= 5) col = SILVER.ol; // 蝶番
      ctx.fillStyle = col;
      fr(ctx, px + tx, py + ty, 1, 1);
    }
  }
}

function lidAngle(t) {
  if (t < 75) return 35;
  if (t < 150) return 80;
  if (t < 225) return 120;
  if (t < 300) return 150;
  return 165;
}

function drawLighterBody(ctx, lx, yb) {
  rect(ctx, SILVER.ol, lx, yb, LW, 32);
  rect(ctx, SILVER.base, lx + 1, yb + 1, LW - 2, 30);
  rect(ctx, SILVER.hl, lx + 1, yb + 1, 2, 30);
  rect(ctx, SILVER.sh, lx + 18, yb + 1, 3, 30);
  rect(ctx, SILVER.sh, lx + 1, yb + 1, LW - 2, 1);
  rect(ctx, SILVER.sh, lx + 3, yb + 29, LW - 4, 2);
}

function drawChimney(ctx, lx, yb) {
  rect(ctx, '#2A2420', lx + 8, yb - 12, 3, 3);   // 芯
  rect(ctx, '#E6DCC0', lx + 9, yb - 11, 1, 2);
  rect(ctx, SILVER.ol, lx + 3, yb - 10, 12, 10); // 風防
  rect(ctx, SILVER.base, lx + 4, yb - 9, 10, 9);
  rect(ctx, SILVER.hl, lx + 4, yb - 9, 1, 9);
  rect(ctx, SILVER.sh, lx + 12, yb - 9, 2, 9);
  ctx.fillStyle = SILVER.ol;
  for (let k = 0; k < 3; k++) {
    fr(ctx, lx + 5 + k * 3, yb - 7, 1, 1);
    fr(ctx, lx + 6 + k * 3, yb - 4, 1, 1);
  }
  rect(ctx, SILVER.ol, lx + 15, yb - 8, 5, 8);   // ホイールの受け
  rect(ctx, SILVER.sh, lx + 16, yb - 7, 3, 7);
}

function drawWheel(ctx, lx, yb) {
  rect(ctx, '#5A5F63', lx + 15, yb - 7, 5, 6);
  rect(ctx, '#2F3336', lx + 15, yb - 7, 5, 1);
  ctx.fillStyle = '#34383B';
  for (let k = 0; k < 3; k++) fr(ctx, lx + 15 + k * 2, yb - 6, 1, 5);
}

function rightFingerSpec(lx, yb) {
  // 胴の下半分だけを握る
  return [
    { y: yb + 16, tip: lx + 8 },
    { y: yb + 20, tip: lx + 7 },
    { y: yb + 24, tip: lx + 9 },
    { y: yb + 28, tip: lx + 12 },
  ].map((f) => ({ ...f, sx: lx + 28, len: lx + 28 - f.tip + 1 }));
}

function drawRightHand(ctx, yEnd, lx, yb, th, lit) {
  const ycuff = yb + 37;
  const fingers = rightFingerSpec(lx, yb);
  const shapes = [[lx + 21, yb + 14, 60, 26], [lx + 12, yb + 31, 70, 9]];
  for (const f of fingers) shapes.push(...fingerShapes(f.sx, f.y, f.len, 4, -1));
  // 親指：待機は胴の左上寄り、150ms からホイールの上へ
  const thumbLen = lx + 26 - th.tipX + 1;
  shapes.push(...fingerShapes(lx + 26, th.y, thumbLen, 5, -1));
  shapes.push([lx + 20, th.y + 2, 6, yb + 16 - th.y - 2]);
  paintSkin(ctx, shapes);
  rect(ctx, SKIN.sh, lx + 22, yb + 34, 12, 2);
  for (const f of fingers) fingerDetail(ctx, f.sx, f.y, f.len, 4, -1);
  fingerDetail(ctx, lx + 26, th.y, thumbLen, 5, -1);
  rect(ctx, '#F3D3B8', th.tipX + 2, th.y + 1, 1, 1); // 爪
  for (let y = ycuff; y < yEnd; y++) {
    const l = lx + 14 + Math.floor((y - ycuff) * 0.45);
    rect(ctx, SLEEVE.base, l, y, 80, 1);
    rect(ctx, SLEEVE.sh, l, y, 4, 1);
    rect(ctx, SLEEVE.cuff, l, y, 1, 1);
  }
  rect(ctx, SLEEVE.cuff, lx + 13, ycuff, 80, 1);
  rect(ctx, SLEEVE.sh, lx + 13, ycuff + 1, 80, 1);
  for (let k = 0; k < 4; k++) rect(ctx, SLEEVE.sh, lx + 26 + k * 2, ycuff + 5 + k * 5, 6, 1);
  if (lit) {
    ctx.fillStyle = WARM;
    fr(ctx, th.tipX + 1, th.y, 8, 1);
    fr(ctx, th.tipX - 1, th.y + 1, 1, 3);
    fr(ctx, fingers[0].tip + 1, fingers[0].y, 9, 1);
    fr(ctx, lx, yb + 1, 1, 30);                       // ライターの左の縁
    fr(ctx, lx + 1, yb, 20, 1);
  }
}

// ---- 炎 ----
const FLAME_W = [1, 1, 2, 3, 3, 4, 5, 5, 6, 7, 7, 7, 6, 5];

function drawFlame(ctx, cx, base, variant, small) {
  let widths = FLAME_W;
  let lean = [0, 0, 0, 0, 0, 0];
  if (variant === 1) lean = [1, 1, 1, 0, 0, 0];
  else if (variant === 2) {
    widths = [1, ...FLAME_W];
    lean = [-1, -1, -1, 0, 0, 0];
  }
  if (small) widths = widths.slice(widths.length - 8);
  const n = widths.length;
  for (let r = 0; r < n; r++) {
    const wd = widths[r];
    const y = base - n + 1 + r;
    const off = small ? 0 : (lean[r] || 0);
    const x = cx - Math.floor(wd / 2) + off;
    if (wd <= 2) {
      rect(ctx, '#C8641E', x, y, wd, 1);
      continue;
    }
    rect(ctx, '#C8641E', x, y, wd, 1);
    rect(ctx, '#E8782A', x + 1, y, wd - 2, 1);
    if (wd >= 4 && r >= n - 10) rect(ctx, '#FFC24A', x + 2, y, wd - 4, 1);
    if (wd >= 6 && r >= n - 6) rect(ctx, '#FFF6C8', x + 3, y, wd - 6, 1);
  }
  rect(ctx, '#4A7BD0', cx - 1, base, 3, 1);
  rect(ctx, '#4A7BD0', cx, base - 1, 1, 1);
}

function drawSparks(ctx, wx, wy, frame) {
  for (let i = 0; i < 6; i++) {
    const dx = ((frame * 7 + i * 5) % 15) - 8;
    const dy = -(((frame * 5 + i * 7) % 11)) + 1;
    ctx.fillStyle = i % 2 ? '#FFFFFF' : '#FFE27A';
    fr(ctx, wx + dx, wy + dy, i < 2 ? 2 : 1, 1);
  }
}

/**
 * 手元画面。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w 論理ドット数（横）
 * @param {number} h 論理ドット数（縦）
 * @param {{t: number|null, phase: 'idle'|'igniting', left: number, size: number, frame: number}} opts
 */
export function drawHand(ctx, w, h, opts) {
  const { phase, left, size, frame } = opts;
  const igniting = phase === 'igniting' && opts.t !== null && opts.t !== undefined;
  const t = igniting ? Math.max(0, opts.t) : 0;
  const open = igniting && t > 0;
  const flame = igniting && t >= 400;

  drawBackground(ctx, w, h, frame);

  // 下端を基準に論理座標を組み、まとまりを約1.35倍して縦の中心を画面の60%に置く
  const B = h - HINT_ROWS;
  const s = Math.max(1, Math.min(1.35, w / 70, (h * 0.6 - 4) / 43));
  T.s = s;
  T.cx = w * 0.4;
  T.cy = Math.round(h * 0.6);
  T.ay = B - 32;
  const yEnd = B + Math.ceil((h + 6) / s);

  const bobL = igniting ? 0 : (frame % 12 < 6 ? 0 : 1);
  const bobR = igniting ? 0 : ((frame + 3) % 12 < 6 ? 0 : 1);
  const x0 = Math.round(w * 0.32 - 19);
  const y0 = B - 66;
  const lx = Math.round(w * 0.70 - 11);
  const yb = B - 48;

  ctx.save();
  ctx.translate(0, bobL);
  drawBox(ctx, x0, y0, left, size);
  drawLeftHand(ctx, yEnd, x0, y0, flame);
  ctx.restore();

  // 親指：待機は胴の左上寄り、150ms からホイールの上へ、300〜400ms ではじいて2ドット下がる
  let th = { tipX: lx + 11, y: yb + 5 };
  if (igniting && t >= 150) th = { tipX: lx + 14, y: yb - 9 };
  if (igniting && t >= 300) th = { tipX: lx + 14, y: yb - 9 + 2 };

  ctx.save();
  ctx.translate(0, bobR);
  drawLighterBody(ctx, lx, yb);
  if (open) {
    drawChimney(ctx, lx, yb);
    drawWheel(ctx, lx, yb);
    drawLid(ctx, lx + LW, yb, (lidAngle(t) * Math.PI) / 180);
  } else {
    drawLid(ctx, lx + LW, yb, 0);
  }
  drawRightHand(ctx, yEnd, lx, yb, th, flame);
  ctx.restore();

  if (flame) {
    const v = frame % 3;
    const fx = lx + 9;
    const fbase = yb - 13;
    const wob = v === 1 ? 1 : 0;
    const gx = mapX(fx);
    const gy = mapY(fbase - 7);
    const rings = [[38 + wob, 0.05], [30, 0.07], [22 - wob, 0.09], [14, 0.12]];
    for (const [r, a] of rings) glowDisc(ctx, gx, gy, Math.round(r * s), `rgba(255,170,80,${a})`);
    drawFlame(ctx, fx, fbase, v, t < 450);
  } else if (igniting && t >= 300) {
    drawSparks(ctx, lx + 18, yb - 5, frame);
  }

  T.s = 1; T.cx = 0; T.cy = 0; T.ay = 0;

  // 下端のヒント用の空き：段階的に暗くして文字を読みやすくする
  const fade = [[B - 6, 2, 0.25], [B - 4, 2, 0.45], [B - 2, 2, 0.65], [B, HINT_ROWS, 0.8]];
  for (const [y, hh, a] of fade) {
    ctx.fillStyle = `rgba(14,10,8,${a})`;
    ctx.fillRect(0, y, w, hh);
  }
}

// ---- 遠景（T15）：荒野とメサ、朝昼は旅人・夕は焚き火・夜は眠る人 ----
// 論理座標はそのまま画面のドット（拡大なし）。地平線は高さの約48%。

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function dim(hex, f) {
  const c = hexRgb(hex).map((v) => Math.round(v * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// 帯で塗り、境目の1行を前の色との市松にしてなじませる
function bands(ctx, colors, y0, y1, w, cuts) {
  const n = colors.length;
  const hh = y1 - y0;
  for (let i = 0; i < n; i++) {
    const a = y0 + Math.round(hh * (cuts ? cuts[i] : i / n));
    const b = i === n - 1 ? y1 : y0 + Math.round(hh * (cuts ? cuts[i + 1] : (i + 1) / n));
    ctx.fillStyle = colors[i];
    ctx.fillRect(0, a, w, b - a);
    if (i > 0) {
      ctx.fillStyle = colors[i - 1];
      for (let x = a % 2; x < w; x += 2) ctx.fillRect(x, a, 1, 1);
    }
  }
}

// 行ごとの幅（中央そろえ）で円を描く。ellipse は縦を縮めた光の輪にも使う。
function ellipseRows(ctx, cx, cy, rx, ry, color) {
  ctx.fillStyle = color;
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.floor(rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry + 0.01))));
    ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
  }
}

function rows(ctx, color, cx, y, widths) {
  ctx.fillStyle = color;
  widths.forEach((wd, i) => ctx.fillRect(cx - Math.floor(wd / 2), y + i, wd, 1));
}

const SCENE = {
  morning: {
    sky: ['#6FA8D6', '#A9CBE3', '#F3D2A8', '#F7B98A'],
    cuts: [0, 0.3, 0.55, 0.8],
    mesa: { face: '#B0603A', shade: '#8A4528', line: '#9A5030', rim: null },
    ground: ['#C8955E', '#B88250', '#A8743F'],
    road: '#D8AE78',
    shadow: '#96683A',
    bush: ['#6E7A3A', '#556030'],
    stone: ['#8A7A6A', '#A89888'],
  },
  day: {
    sky: ['#2F7FC6', '#5FA3DB', '#9ACDEB', '#CDE7F2'],
    cuts: [0, 0.3, 0.55, 0.8],
    mesa: { face: '#B0603A', shade: '#8A4528', line: '#9A5030', rim: null },
    ground: ['#C8955E', '#B88250', '#A8743F'],
    road: '#D8AE78',
    shadow: '#96683A',
    bush: ['#6E7A3A', '#556030'],
    stone: ['#8A7A6A', '#A89888'],
  },
  evening: {
    sky: ['#2E2550', '#6B3A66', '#C8584A', '#EE8A3E', '#F6BE5E'],
    cuts: [0, 0.2, 0.42, 0.65, 0.84],
    mesa: { face: '#4A2A34', shade: '#3A2030', line: '#3A2030', rim: '#E8783A' },
    ground: ['#6B4A3A', '#5A3E30', '#4E362A'],
    road: '#7A5844',
    bush: [dim('#6E7A3A', 0.5), dim('#556030', 0.5)],
    stone: [dim('#8A7A6A', 0.6), dim('#A89888', 0.6)],
  },
  night: {
    sky: ['#070B1E', '#0E1A38', '#1C2C4E'],
    cuts: [0, 0.4, 0.78],
    mesa: { face: '#141A28', shade: '#0E1220', line: '#101626', rim: null },
    ground: ['#24222A', '#1E1E24', '#1A1A20'],
    road: '#2A2830',
    bush: [dim('#6E7A3A', 0.2), dim('#556030', 0.2)],
    stone: [dim('#8A7A6A', 0.25), dim('#A89888', 0.25)],
  },
};

// 人物の色（4つの場面で共通）
const P = {
  H: '#5A3E2A', h: '#3E2A1C', R: '#6E7F5A', r: '#55643F', K: '#6E5A3A', k: '#574729',
  E: '#A8744C', C: '#8A5A3A', c: '#6A4228', P: '#4A4038', B: '#2E2620', S: '#D59A6E',
};

function sprite(ctx, lines, x, y, outline) {
  if (outline) {
    ctx.fillStyle = outline;
    for (let r = 0; r < lines.length; r++) {
      for (let c = 0; c < lines[r].length; c++) {
        if (!P[lines[r][c]]) continue;
        ctx.fillRect(x + c - 1, y + r, 3, 1);
        ctx.fillRect(x + c, y + r - 1, 1, 3);
      }
    }
  }
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r];
    for (let c = 0; c < line.length; c++) {
      const col = P[line[c]];
      if (col) {
        ctx.fillStyle = col;
        ctx.fillRect(x + c, y + r, 1, 1);
      }
    }
  }
}

// ---- 空 ----
const MESA_LAYOUT = [[0.0, 0.2, 0.07], [0.42, 0.28, 0.05], [0.85, 0.34, 0.1]]; // 中心・幅(w比)・高さ(h比)

function lcg(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawSun(ctx, cx, cy, rowsW, halo, color) {
  halo.forEach(([extra, a]) => {
    ellipseRows(ctx, cx, cy, Math.round(rowsW / 2) + extra, Math.round(rowsW / 2) + extra, `rgba(255,226,160,${a})`);
  });
  const half = (rowsW - 1) / 2;
  const w = [];
  for (let dy = -half; dy <= half; dy++) {
    w.push(2 * Math.floor(Math.sqrt(Math.max(0, (half + 0.5) * (half + 0.5) - dy * dy)) - 0.3) + 1);
  }
  rows(ctx, color, cx, cy - half, w);
}

function cloud(ctx, x, y, big, base, shade) {
  const shape = big
    ? [[5, 8], [2, 14], [0, 18], [1, 16]]
    : [[3, 6], [0, 12], [1, 10]];
  shape.forEach(([o, wd], i) => {
    ctx.fillStyle = i === shape.length - 1 && shade ? shade : base;
    ctx.fillRect(x + o, y + i, wd, 1);
  });
}

function drawSky(ctx, w, hz, band, frame, h) {
  const S = SCENE[band];
  bands(ctx, S.sky, 0, hz, w, S.cuts);
  if (band === 'morning') {
    const sx = Math.round(w * 0.19);
    drawSun(ctx, sx, hz - 4, 7, [[5, 0.1], [3, 0.14]], '#FFE9B0');
    ctx.fillStyle = '#F2C6B4';
    ctx.fillRect(Math.round(w * 0.5), Math.round(h * 0.36), 22, 1);
    ctx.fillRect(Math.round(w * 0.58), Math.round(h * 0.36) + 1, 12, 1);
    ctx.fillRect(Math.round(w * 0.02), Math.round(h * 0.41), 15, 1);
    ctx.fillRect(Math.round(w * 0.06), Math.round(h * 0.41) + 1, 8, 1);
    ctx.fillRect(Math.round(w * 0.14), Math.round(h * 0.2), 24, 1);
  } else if (band === 'day') {
    drawSun(ctx, Math.round(w * 0.8), Math.round(h * 0.1), 9, [[5, 0.1], [3, 0.14]], '#FFF4C0');
    const span = w + 24;
    const drift = Math.floor(frame / 6);
    cloud(ctx, ((Math.round(w * 0.1) + drift) % span) - 20, Math.round(h * 0.36), true, '#F4F8FA', '#D6E4EC');
    cloud(ctx, ((Math.round(w * 0.62) + drift) % span) - 20, Math.round(h * 0.28), false, '#F4F8FA', '#D6E4EC');
  } else if (band === 'evening') {
    drawSun(ctx, Math.round(w * 0.19), hz, 9, [[5, 0.12], [3, 0.16]], '#FFD27A');
  } else {
    const rnd = lcg(7);
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(rnd() * w);
      const y = Math.floor(rnd() * (hz - 3));
      const tw = (frame + i * 13) % 61 < 2;
      ctx.fillStyle = tw ? '#3A4560' : (i % 3 === 0 ? '#8090A8' : '#C8D0E0');
      ctx.fillRect(x, y, 1, 1);
      if (i % 9 === 4 && !tw) ctx.fillRect(x, y + 1, 1, 1);
    }
    // 三日月
    const mx = Math.round(w * 0.74);
    const my = Math.round(h * 0.2);
    ctx.fillStyle = '#E8E4C8';
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const a = dx * dx + dy * dy <= 27;
        const b = (dx - 3) * (dx - 3) + (dy + 1) * (dy + 1) <= 21;
        if (a && !b) ctx.fillRect(mx + dx, my + dy, 1, 1);
      }
    }
  }
}

function drawMesas(ctx, w, hz, h, band) {
  const m = SCENE[band].mesa;
  for (const [fx, fw, fh] of MESA_LAYOUT) {
    const mw = Math.round(w * fw);
    const mh = Math.max(6, Math.round(h * fh));
    const mx = Math.round(w * fx - mw / 2);
    for (let r = 0; r < mh; r++) {
      const inset = r < mh * 0.3 ? 3 : r < mh * 0.55 ? 2 : r < mh * 0.8 ? 1 : 0;
      const x0 = mx + inset;
      const ww = mw - inset * 2;
      const y = hz - mh + r;
      ctx.fillStyle = m.face;
      ctx.fillRect(x0, y, ww, 1);
      ctx.fillStyle = m.shade;
      ctx.fillRect(x0 + Math.round(ww * 0.68), y, ww - Math.round(ww * 0.68), 1);
      if (r > 1 && r % 3 === 0) {
        ctx.fillStyle = m.line;
        ctx.fillRect(x0 + 1, y, Math.round(ww * 0.66), 1);
      }
    }
    if (m.rim) {
      ctx.fillStyle = m.rim;
      ctx.fillRect(mx + 3, hz - mh, mw - 6, 1);
    }
  }
}

// ---- 地面と道 ----
function roadCx(w, hz, y) {
  const d = y - hz;
  return Math.round(w * 0.5 + Math.sin(d * 0.07) * d * 0.1);
}
function roadHalf(hz, y) {
  return Math.max(1, Math.round((2 + (y - hz) * 0.22) / 2));
}

const BUSHES = [[0.06, 0.12], [0.88, 0.08], [0.3, 0.07], [0.78, 0.12], [0.12, 0.45], [0.93, 0.52], [0.05, 0.8], [0.9, 0.85], [0.22, 0.95], [0.97, 0.3]];
const STONES = [[0.2, 0.2], [0.82, 0.27], [0.15, 0.62], [0.85, 0.7], [0.35, 0.9], [0.7, 0.93], [0.58, 0.15], [0.42, 0.05], [0.03, 0.3]];

function drawGround(ctx, w, h, hz, band) {
  const S = SCENE[band];
  bands(ctx, S.ground, hz, h, w, [0, 0.22, 0.55]);
  // 道：手前ほど太く、蛇行しながら地平線へ
  ctx.fillStyle = S.road;
  for (let y = hz; y < h; y++) {
    const c = roadCx(w, hz, y);
    const hf = roadHalf(hz, y);
    ctx.fillRect(c - hf, y, hf * 2, 1);
  }
  // 低木と石（手前ほど大きい）
  const gh = h - hz - 4;
  const place = (fx, t, f) => {
    const y = hz + 2 + Math.round(t * gh);
    const x = Math.round(w * fx);
    if (y > h * 0.5 && y < h * 0.78 && x > w * 0.28 && x < w * 0.82) return;
    if (Math.abs(x - roadCx(w, hz, y)) < roadHalf(hz, y) + 3) return;
    f(x, y, 1 + Math.floor(t * 3));
  };
  for (const [fx, t] of BUSHES) {
    place(fx, t, (x, y, s) => {
      const bw = 2 + s * 2;
      const bh = 1 + s;
      ctx.fillStyle = S.bush[0];
      ctx.fillRect(x, y - bh + 1, bw, bh);
      ctx.fillRect(x + 1, y - bh, Math.max(1, bw - 2), 1);
      ctx.fillStyle = S.bush[1];
      ctx.fillRect(x, y, bw, 1);
    });
  }
  for (const [fx, t] of STONES) {
    place(fx, t, (x, y, s) => {
      ctx.fillStyle = S.stone[0];
      ctx.fillRect(x, y - Math.ceil(s / 2), 2 + s, 1 + Math.ceil(s / 2));
      ctx.fillStyle = S.stone[1];
      ctx.fillRect(x, y - Math.ceil(s / 2), 1 + s, 1);
    });
  }
}

// ---- 朝・昼：歩いて遠ざかる旅人 ----
const T_BODY = [
  '...HHHHH...',
  '...HHHHH...',
  '.hHHHHHHHh.',
  '....SSS....',
  '.RRRRRRRRR.',
  '.rrrrrrrrr.',
  '..EKKKKKc..',
  '..EKKKKKc..',
  '..EKkkkKc..',
  '..EKKKKKc..',
  '..EkkkkkCc.',
  '..ECCCCCc..',
  '..ECCcCCc..',
  '..ECCcCCc..',
];
const T_LEGS = {
  A: ['...PP.PP...', '...PP.PP...', '...PP.PP...', '...PP.BB...', '...BB......'],
  B: ['...PP.PP...', '...PP.PP...', '...PP.PP...', '...BB.PP...', '.....BB....'],
  M: ['...PP.PP...', '...PP.PP...', '...PP.PP...', '...PP.PP...', '...BB.BB...'],
};
const WALK = [['A', 0], ['M', 1], ['B', 0], ['M', 1]];

function drawTraveler(ctx, w, h, hz, band, frame) {
  const S = SCENE[band];
  const top = Math.round(h * 0.6) - 9;
  const feet = top + 18; // 足元の次の行
  const cx = roadCx(w, hz, feet - 1);
  const x = cx - 5;
  const [leg, bob] = WALK[Math.floor(frame / 3) % 4];
  // 影
  ctx.fillStyle = S.shadow;
  if (band === 'morning') {
    for (let i = 0; i < 9; i++) ctx.fillRect(x + 3 + i * 2, feet - 1 - i, 4, 2);
  } else {
    ctx.fillRect(x + 2, feet - 1, 9, 2);
  }
  sprite(ctx, T_LEGS[leg], x, top + 13);
  sprite(ctx, T_BODY, x, top - bob);
  // 土ぼこり：12フレームごとに4フレームだけ
  const k = frame % 12;
  if (k < 4) {
    ctx.fillStyle = '#D8BE90';
    const dx = Math.floor(frame / 12) % 2 ? 2 : 7;
    if (k < 2) ctx.fillRect(x + dx, feet, 2, 1);
    ctx.fillRect(x + dx + (k < 2 ? 0 : 1), feet - 1 - Math.floor(k / 2), 1, 1);
    if (k < 2) ctx.fillRect(x + dx + 2, feet - 1, 1, 1);
  }
}

// ---- 夕・夜：焚き火 ----
function fireGlow(ctx, fx, fy, rings, wob) {
  for (const [r, a] of rings) {
    const rr = r + wob;
    ellipseRows(ctx, fx, fy - 3, rr, Math.round(rr * 0.7), `rgba(255,160,70,${a})`);
  }
}

function drawFireBase(ctx, fx, fy, tripod) {
  const rock = '#6A6058';
  const rockHi = '#847A70';
  // 三脚（枝3本）
  if (tripod) {
    ctx.fillStyle = '#4A3420';
    for (let i = 0; i <= 12; i++) {
      const o = Math.floor(i / 3);
      ctx.fillRect(fx - 5 + o, fy - i, 1, 1);
      ctx.fillRect(fx + 5 - o, fy - i, 1, 1);
    }
    ctx.fillRect(fx, fy - 13, 1, 12);
    ctx.fillRect(fx - 1, fy - 13, 3, 1);
  }
  // 薪（交差）
  ctx.fillStyle = '#5A3A22';
  ctx.fillRect(fx - 4, fy - 1, 9, 2);
  ctx.fillRect(fx - 3, fy - 2, 3, 1);
  ctx.fillRect(fx + 1, fy - 2, 3, 1);
  ctx.fillStyle = '#3E2814';
  ctx.fillRect(fx - 4, fy, 9, 1);
  // 石の輪
  for (const [dx, dy] of [[-7, -1], [-6, 1], [-3, 2], [0, 2], [3, 2], [6, 1], [7, -1]]) {
    ctx.fillStyle = rock;
    ctx.fillRect(fx + dx, fy + dy, 2, 2);
    ctx.fillStyle = rockHi;
    ctx.fillRect(fx + dx, fy + dy, 2, 1);
  }
}

const CAMP_FLAME_ROWS = [1, 2, 3, 4, 5, 6, 6, 5];
function drawCampFlame(ctx, fx, fy, frame) {
  const v = frame % 3;
  const lean = [0, 1, -1][v];
  const n = CAMP_FLAME_ROWS.length;
  for (let r = 0; r < n; r++) {
    let wd = CAMP_FLAME_ROWS[r];
    if (v === 2 && r > 3) wd = Math.max(1, wd - 1);
    const off = r < 3 ? lean : 0;
    const x = fx - Math.floor(wd / 2) + off;
    const y = fy - n + r;
    ctx.fillStyle = '#C8641E';
    ctx.fillRect(x, y, wd, 1);
    if (wd >= 3) {
      ctx.fillStyle = '#E8782A';
      ctx.fillRect(x + 1, y, wd - 2, 1);
    }
    if (wd >= 4 && r >= 3) {
      ctx.fillStyle = '#FFC24A';
      ctx.fillRect(x + 1, y, wd - 2, 1);
    }
    if (r >= 5) {
      ctx.fillStyle = '#FFF3B0';
      ctx.fillRect(fx - 1 + (r === 5 ? lean : 0), y, 2, 1);
    }
  }
}

function drawPot(ctx, fx, fy) {
  const top = fy - 10;
  ctx.fillStyle = '#3A3A3A';
  ctx.fillRect(fx - 3, top, 7, 4);
  ctx.fillRect(fx - 2, top + 4, 5, 1);
  ctx.fillStyle = '#6A6A6A';
  ctx.fillRect(fx - 3, top, 7, 1);
  ctx.fillRect(fx - 3, top + 1, 1, 2);
}

function drawSteamSmoke(ctx, fx, fy, frame, band) {
  // 湯気
  for (let i = 0; i < 3; i++) {
    const p = (Math.floor(frame / 2) + i * 3) % 9;
    if (p > 6) continue;
    ctx.fillStyle = p < 4 ? '#F0EAE0' : '#C8BEB8';
    ctx.fillRect(fx - 2 + i * 2 + (p % 4 < 2 ? 0 : 1), fy - 11 - p, 1, 1);
  }
  // 煙：灰色の点が上へ流れて消える
  const col = band === 'night' ? '#3A4054' : '#9A8C90';
  const col2 = band === 'night' ? '#2A3044' : '#7A6E7C';
  for (let i = 0; i < 6; i++) {
    const life = 36;
    const p = (frame + i * 6) % life;
    if (p > 30) continue;
    ctx.fillStyle = p < 16 ? col : col2;
    ctx.fillRect(fx + 6 + Math.round(Math.sin((p + i * 5) / 5) * 2) + Math.floor(p / 8), fy - 14 - Math.floor(p * 0.8), 1, 1);
  }
}

// しゃがんで鍋をかき混ぜる人（左向き）
const SIT = [
  '...HHHH...',
  '...HHHH...',
  '.HHHHHHHh.',
  '..SSShh...',
  '...ECCCc..',
  '..ECCCCCc.',
  '..ECCCCCCc',
  '..ECCCCCCc',
  'PPPPPCCCCc',
  'PP..ECCCc.',
  'PP..cCCCc.',
  'BBB.......',
];

function drawCook(ctx, fx, fy, frame, hot) {
  const px = fx + 9;
  const y0 = fy - 10;
  // 石の腰かけ
  ctx.fillStyle = '#6A6058';
  ctx.fillRect(px + 4, y0 + 10, 7, 2);
  ctx.fillStyle = '#847A70';
  ctx.fillRect(px + 4, y0 + 10, 7, 1);
  // 影
  ctx.fillStyle = 'rgba(30,15,10,0.35)';
  ctx.fillRect(px + 8, fy + 2, 9, 1);
  sprite(ctx, SIT, px, y0, '#2A1810');
  // 腕と棒（2コマで動く）
  const s = Math.floor(frame / 4) % 2;
  ctx.fillStyle = P.C;
  ctx.fillRect(px + 1, y0 + 5, 4, 2);
  ctx.fillStyle = P.E;
  ctx.fillRect(px + 1, y0 + 5, 4, 1);
  const hx = px - 1;
  const hy = y0 + 5 + s;
  ctx.fillStyle = P.S;
  ctx.fillRect(hx, hy, 2, 2);
  const tipX = fx + 1 + s;
  const tipY = fy - 9;
  const len = hx - tipX;
  ctx.fillStyle = '#7A5A38';
  for (let i = 0; i <= len; i++) ctx.fillRect(hx - i, hy - Math.round(((hy - tipY) * i) / len), 1, 1);
  // 火側の暖色のハイライト
  ctx.fillStyle = hot;
  ctx.fillRect(px + 2, y0 + 3, 1, 1);
  ctx.fillRect(px + 2, y0 + 5, 1, 3);
  ctx.fillRect(px, y0 + 8, 5, 1);
  ctx.fillRect(px, y0 + 9, 1, 2);
  ctx.fillRect(px + 3, y0, 1, 2);
}

// 地面に置いた背負い袋と寝袋
function drawPackOnGround(ctx, bx, gy) {
  ctx.fillStyle = P.K;
  ctx.fillRect(bx, gy - 4, 6, 5);
  ctx.fillStyle = P.k;
  ctx.fillRect(bx, gy, 6, 1);
  ctx.fillRect(bx + 1, gy - 2, 4, 1);
  ctx.fillStyle = P.R;
  ctx.fillRect(bx - 1, gy - 7, 8, 3);
  ctx.fillStyle = P.r;
  ctx.fillRect(bx - 1, gy - 5, 8, 1);
  ctx.fillRect(bx + 2, gy - 7, 1, 3);
}

function drawEvening(ctx, w, h, hz, frame) {
  const fx = Math.round(w * 0.4);
  const fy = Math.round(h * 0.68);
  fireGlow(ctx, fx, fy, [[28, 0.06], [23, 0.08], [18, 0.1], [13, 0.14]], frame % 3 === 1 ? 1 : 0);
  drawFireBase(ctx, fx, fy, true);
  drawCampFlame(ctx, fx, fy - 1, frame);
  drawPot(ctx, fx, fy);
  drawPackOnGround(ctx, fx + 24, fy + 1);
  drawCook(ctx, fx, fy, frame, 'rgba(255,170,80,0.5)');
  drawSteamSmoke(ctx, fx, fy, frame, 'evening');
}

// ---- 夜：眠る人 ----
function drawNight(ctx, w, h, hz, frame) {
  const fx = Math.round(w * 0.4);
  const fy = Math.round(h * 0.68);
  fireGlow(ctx, fx, fy, [[16, 0.06], [12, 0.1]], 0);
  drawFireBase(ctx, fx, fy, false);
  // 熾火：ゆっくり明滅
  const t = Math.floor(frame / 7);
  [[-3, 0], [-1, 1], [1, 2], [3, 3]].forEach(([dx, i], k) => {
    ctx.fillStyle = (t + k) % 3 === 0 ? '#8A2A1A' : '#C8641E';
    ctx.fillRect(fx + dx, fy - 1, 2, 1);
  });
  // 小さな炎
  const v = Math.floor(frame / 3) % 3;
  ctx.fillStyle = '#C8641E';
  ctx.fillRect(fx - 1 + (v === 1 ? 1 : 0), fy - 3, 2 + (v === 2 ? 1 : 0), 2);
  ctx.fillStyle = '#FFC24A';
  ctx.fillRect(fx - (v === 2 ? 1 : 0), fy - 3, 1, 1);
  if (v === 0) {
    ctx.fillStyle = '#E8782A';
    ctx.fillRect(fx, fy - 4, 1, 1);
  }
  // 火の粉
  const p = frame % 47;
  if (p < 14) {
    ctx.fillStyle = p < 9 ? '#FFC24A' : '#E8782A';
    ctx.fillRect(fx + 1 + Math.round(Math.sin(p / 2.5)), fy - 4 - p, 1, 1);
  }
  // 寝袋で眠る人（足が火のほう、頭は背負い袋の枕）
  const x0 = fx + 10;
  const gy = fy + 2;
  const breath = Math.sin((frame * Math.PI * 2) / 25) > 0.2 ? 1 : 0;
  ctx.fillStyle = 'rgba(20,10,10,0.35)';
  ctx.fillRect(x0 + 1, gy + 1, 20, 1);
  // 枕（背負い袋）
  ctx.fillStyle = P.K;
  ctx.fillRect(x0 + 14, gy - 3, 6, 4);
  ctx.fillStyle = P.k;
  ctx.fillRect(x0 + 14, gy, 6, 1);
  ctx.fillRect(x0 + 15, gy - 2, 4, 1);
  // 寝袋
  ctx.fillStyle = P.R;
  ctx.fillRect(x0 + 1, gy - 4, 13, 5);
  ctx.fillRect(x0, gy - 3, 1, 3);
  if (breath) ctx.fillRect(x0 + 4, gy - 5, 7, 1);
  ctx.fillStyle = P.r;
  ctx.fillRect(x0 + 1, gy, 13, 1);
  ctx.fillRect(x0 + 4, gy - 4 - breath, 1, 4 + breath);
  ctx.fillRect(x0 + 9, gy - 4 - breath, 1, 4 + breath);
  // 頭と帽子（顔の上にのせる）
  ctx.fillStyle = P.S;
  ctx.fillRect(x0 + 13, gy - 4, 3, 1);
  ctx.fillStyle = P.H;
  ctx.fillRect(x0 + 14, gy - 5, 4, 1);
  ctx.fillStyle = P.h;
  ctx.fillRect(x0 + 12, gy - 4, 7, 1);
  // 火側のわずかな暖色
  ctx.fillStyle = 'rgba(255,170,80,0.4)';
  ctx.fillRect(x0, gy - 3, 1, 3);
  ctx.fillRect(x0 + 1, gy - 4, 4, 1);
  ctx.fillRect(x0 + 1, gy, 3, 1);
}

/**
 * 遠景。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {{band: 'morning'|'day'|'evening'|'night', frame: number}} opts
 */
export function drawScene(ctx, w, h, opts) {
  const band = SCENE[opts.band] ? opts.band : 'day';
  const frame = Math.max(0, Math.floor(opts.frame || 0));
  const hz = Math.round(h * 0.48);
  drawSky(ctx, w, hz, band, frame, h);
  drawMesas(ctx, w, hz, h, band);
  drawGround(ctx, w, h, hz, band);
  if (band === 'morning' || band === 'day') drawTraveler(ctx, w, h, hz, band, frame);
  else if (band === 'evening') drawEvening(ctx, w, h, hz, frame);
  else drawNight(ctx, w, h, hz, frame);
}
