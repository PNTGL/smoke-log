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
