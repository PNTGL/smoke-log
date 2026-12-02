// 起動演出の手元画面（T14b）。なめらかな2Dのベクター描画。
// DOM・localStorage・Date.now() には触らず、canvas の 2D コンテキストにだけ描く。
// 座標は「基準座標」（画面 390 幅を 1 とする）で組み、k 倍して画面に置く。
// 原点は画面中央の横、縦は画面の高さの約 60%。shadowBlur と ctx.filter は使わない。

const TAU = Math.PI * 2;
const HINT_H = 48; // 下端のヒント用の空き（CSS px）

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const smooth = (u) => { const x = clamp(u, 0, 1); return x * x * (3 - 2 * x); };
const lerp = (a, b, u) => a + (b - a) * u;
const frac = (v) => v - Math.floor(v);
const hash = (i) => frac(Math.sin(i * 12.9898 + 4.1) * 43758.5453);

function lin(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}
function rad(ctx, x, y, r, stops, x0 = x, y0 = y, r0 = 0) {
  const g = ctx.createRadialGradient(x0, y0, r0, x, y, r);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

// 角を丸めた多角形（辺の中点を結ぶので、r は辺の半分以下）
function roundPoly(ctx, p, r) {
  const n = p.length;
  ctx.beginPath();
  ctx.moveTo((p[n - 1][0] + p[0][0]) / 2, (p[n - 1][1] + p[0][1]) / 2);
  for (let i = 0; i < n; i++) {
    const a = p[i];
    const b = p[(i + 1) % n];
    ctx.arcTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, r);
  }
  ctx.closePath();
}
function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}

// ---- 背景（画面座標） ----
const STARS = [[0.07, 0.07], [0.19, 0.17], [0.31, 0.05], [0.43, 0.13], [0.55, 0.08], [0.66, 0.19], [0.78, 0.06], [0.9, 0.14], [0.26, 0.24], [0.72, 0.26], [0.95, 0.24], [0.5, 0.22]];
const MESAS = [[0.13, 0.24, 0.05], [0.64, 0.3, 0.068], [0.93, 0.16, 0.04]];

function drawBackground(ctx, w, h, time) {
  ctx.fillStyle = lin(ctx, 0, 0, 0, h, [[0, '#0B1514'], [1, '#1A1310']]);
  ctx.fillRect(0, 0, w, h);
  const hor = h * 0.32;
  // 星
  for (let i = 0; i < STARS.length; i++) {
    const [fx, fy] = STARS[i];
    const tw = 0.5 + 0.5 * Math.sin(time / 1700 + i * 1.9);
    ctx.fillStyle = `rgba(214,226,230,${0.16 + 0.2 * tw})`;
    ctx.beginPath();
    ctx.arc(w * fx, hor * fy * 2.6, 0.7 + (i % 3) * 0.3, 0, TAU);
    ctx.fill();
  }
  // 地平線とメサのシルエット
  ctx.fillStyle = '#121D1C';
  for (const [fx, fw, fh] of MESAS) {
    const mw = w * fw;
    const mh = h * fh;
    const cx = w * fx;
    ctx.beginPath();
    ctx.moveTo(cx - mw * 0.56, hor);
    ctx.lineTo(cx - mw * 0.44, hor - mh);
    ctx.lineTo(cx + mw * 0.44, hor - mh);
    ctx.lineTo(cx + mw * 0.56, hor);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#101A19';
  ctx.fillRect(0, hor - 1, w, 2.5);
  ctx.fillStyle = 'rgba(8,13,12,0.4)';
  ctx.fillRect(0, hor, w, h - hor);
  // 周辺を暗くする
  ctx.fillStyle = rad(ctx, w / 2, h * 0.55, Math.max(w, h) * 0.85,
    [[0, 'rgba(0,0,0,0)'], [0.45, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.55)']], w / 2, h * 0.55, h * 0.1);
  ctx.fillRect(0, 0, w, h);
}

// ---- 箱（基準画面 390x844 の絶対座標） ----
const BX0 = 40;   // 正面の左
const BX1 = 200;  // 正面の右
const BY0 = 382;  // 正面の上
const BY1 = 610;  // 正面の下

function drawCig(ctx, cx, cy, rx, ry, full, seed) {
  if (full) {
    ctx.fillStyle = 'rgba(30,20,12,0.4)';
    ctx.beginPath();
    ctx.ellipse(cx + 1, cy + 1.5, rx + 1, ry + 1, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = lin(ctx, cx - rx, cy - ry, cx + rx, cy + ry, [[0, '#FFFFFF'], [1, '#D9D3C6']]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rad(ctx, cx, cy, rx * 0.95, [[0, '#EBC08A'], [0.6, '#D49C62'], [1, '#B98048']], cx - rx * 0.2, cy - ry * 0.25, 0);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 1.7, ry - 1.4, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(120,70,30,0.45)';
    for (let k = 0; k < 4; k++) {
      const a = hash(seed * 7 + k) * TAU;
      const d = hash(seed * 3 + k + 9) * 0.62;
      ctx.beginPath();
      ctx.ellipse(cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, 0.9, 0.7, 0, 0, TAU);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = '#2B2119';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#120D0A';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 1.4, ry - 1.1, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rad(ctx, cx, cy - ry * 0.4, rx, [[0, 'rgba(0,0,0,0.85)'], [1, 'rgba(0,0,0,0)']]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx - 1.4, ry - 1.1, 0, 0, TAU);
    ctx.fill();
  }
}

function drawBox(ctx, left, size, f) {
  const cols = Math.max(1, Math.ceil(size / 2));
  const slots = cols * 2;
  const lv = Math.max(0, Math.min(Math.round(left), slots));
  const empty = slots - lv;

  // ふた（奥に倒れて開いている）
  ctx.fillStyle = lin(ctx, 0, 300, 0, 346, [[0, '#116A66'], [1, '#1C8782']]);
  roundPoly(ctx, [[64, 300], [180, 300], [198, 346], [44, 346]], 6);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(46, 338, 150, 6);

  // 右側面：正面の裏に6px 潜らせて、すき間なく接する
  ctx.fillStyle = lin(ctx, BX1 - 6, 0, BX1 + 12, 0, [[0, '#1B7B77'], [1, '#146662']]);
  roundPoly(ctx, [[BX1 - 6, BY0 - 2], [BX1 + 12, BY0 - 10], [BX1 + 12, BY1 - 10], [BX1 - 6, BY1]], 3);
  ctx.fill();

  // 口の内側：生成りの内枠 → たばこ → 手前の銀紙
  const mx0 = BX0 + 6;
  const mx1 = BX1 - 6;
  ctx.fillStyle = lin(ctx, 0, 342, 0, 384, [[0, '#F3EDDD'], [1, '#D6CCB4']]);
  rrect(ctx, mx0, 342, mx1 - mx0, 42, 5);
  ctx.fill();
  const colW = (mx1 - mx0 - 8) / cols;
  const rx = Math.min(10, colW / 2 - 0.6);
  const ry = rx * 0.7;
  for (let row = 0; row < 2; row++) {
    const cy = row === 0 ? 358 : 371;
    for (let c = 0; c < cols; c++) {
      const rank = row === 1 ? c : cols + c;
      drawCig(ctx, mx0 + 4 + colW * (c + 0.5), cy, rx, ry, rank >= empty, row * 31 + c);
    }
  }
  ctx.fillStyle = lin(ctx, 0, 376, 0, 386, [[0, '#E3E7EA'], [0.5, '#BFC5C9'], [1, '#9EA6AB']]);
  roundPoly(ctx, [[mx0, 377], [mx1, 377], [mx1 + 2, 386], [mx0 - 2, 386]], 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(mx0 + 4, 377.5, mx1 - mx0 - 8, 1.1);

  // 正面
  const front = [[BX0, BY0], [BX1, BY0], [BX1, BY1], [BX0, BY1]];
  ctx.fillStyle = lin(ctx, BX0, BY0, BX1, BY1, [[0, '#3CC7C2'], [0.5, '#2AB3AE'], [1, '#239F9B']]);
  roundPoly(ctx, front, 8);
  ctx.fill();
  ctx.save();
  roundPoly(ctx, front, 8);
  ctx.clip();
  ctx.fillStyle = lin(ctx, BX1 - 60, 0, BX1, 0, [[0, 'rgba(30,138,134,0)'], [1, 'rgba(24,110,108,0.9)']]);
  ctx.fillRect(BX1 - 60, BY0, 62, BY1 - BY0);
  ctx.fillStyle = lin(ctx, BX0 + 12, 0, BX0 + 38, 0, [[0, 'rgba(255,255,255,0)'], [0.4, 'rgba(255,255,255,0.28)'], [1, 'rgba(255,255,255,0)']]);
  ctx.fillRect(BX0 + 12, BY0, 26, BY1 - BY0);
  ctx.fillStyle = lin(ctx, 0, BY1 - 44, 0, BY1, [[0, 'rgba(10,60,60,0)'], [1, 'rgba(10,60,60,0.35)']]);
  ctx.fillRect(BX0, BY1 - 44, BX1 - BX0, 44);
  ctx.fillStyle = lin(ctx, 0, BY0, 0, BY0 + 16, [[0, 'rgba(8,50,50,0.5)'], [1, 'rgba(8,50,50,0)']]);
  ctx.fillRect(BX0, BY0, BX1 - BX0, 16);
  ctx.restore();
  ctx.strokeStyle = 'rgba(160,240,236,0.5)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(BX0 + 7, BY0 + 0.7);
  ctx.lineTo(BX1 - 2, BY0 + 0.7);
  ctx.stroke();

  if (f > 0) {
    ctx.strokeStyle = `rgba(255,190,115,${0.75 * f})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(BX1 - 44, BY0 + 0.7);
    ctx.lineTo(BX1 - 2, BY0 + 0.7);
    ctx.lineTo(BX1 + 12, BY0 - 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(BX1 + 11.5, BY0 + 2);
    ctx.lineTo(BX1 + 11.5, BY1 - 24);
    ctx.stroke();
  }
}

// ---- ライター ----
const LX0 = 246;  // 胴の左
const LX1 = 326;  // 胴の右
const LY0 = 420;  // 胴の上
const LY1 = 560;  // 胴の下
const LID_H = 40;
const HINGE = [LX1, LY0];
const CHROME = [[0, '#F1F4F6'], [0.2, '#B9C0C5'], [0.55, '#7D858B'], [0.82, '#C9CFD3'], [1, '#DDE2E5']];

function chrome(ctx, x0, x1) {
  return lin(ctx, x0, 0, x1, 0, CHROME);
}
function hairlines(ctx, x0, y0, x1, y1, alpha) {
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (let x = x0 + 2; x < x1; x += 3.2) {
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
  }
  ctx.stroke();
}

function lidAngle(t) {
  if (t < 0) return 0;
  const OPEN = 108;
  if (t <= 170) return 132 * easeOut(t / 170);
  if (t <= 230) return lerp(132, OPEN, smooth((t - 170) / 60));
  return OPEN;
}

function drawLid(ctx, theta, shine) {
  ctx.save();
  ctx.translate(HINGE[0], HINGE[1]);
  ctx.rotate((theta * Math.PI) / 180);
  const x0 = LX0 - HINGE[0];
  ctx.fillStyle = chrome(ctx, x0, 0);
  roundPoly(ctx, [[x0, -LID_H], [0, -LID_H], [0, 0], [x0, 0]], 9);
  ctx.fill();
  ctx.save();
  roundPoly(ctx, [[x0, -LID_H], [0, -LID_H], [0, 0], [x0, 0]], 9);
  ctx.clip();
  hairlines(ctx, x0, -LID_H, 0, 0, 0.1);
  // ゆっくり移るハイライト
  const hx = x0 + (LX1 - LX0) * (0.2 + 0.6 * shine);
  ctx.fillStyle = lin(ctx, hx - 9, 0, hx + 9, 0, [[0, 'rgba(255,255,255,0)'], [0.5, 'rgba(255,255,255,0.3)'], [1, 'rgba(255,255,255,0)']]);
  ctx.fillRect(hx - 9, -LID_H, 18, LID_H);
  ctx.fillStyle = lin(ctx, 0, -LID_H, 0, 0, [[0, 'rgba(255,255,255,0.22)'], [0.25, 'rgba(255,255,255,0)'], [1, 'rgba(0,0,0,0.16)']]);
  ctx.fillRect(x0, -LID_H, -x0, LID_H);
  if (theta > 20) {
    ctx.fillStyle = `rgba(20,26,30,${0.14 * smooth((theta - 20) / 100)})`;
    ctx.fillRect(x0, -LID_H, -x0, LID_H);
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(40,48,54,0.55)';
  ctx.lineWidth = 1;
  roundPoly(ctx, [[x0, -LID_H], [0, -LID_H], [0, 0], [x0, 0]], 9);
  ctx.stroke();
  ctx.restore();
}

function drawBody(ctx, shine, open) {
  const body = [[LX0, LY0], [LX1, LY0], [LX1, LY1], [LX0, LY1]];
  ctx.fillStyle = chrome(ctx, LX0, LX1);
  roundPoly(ctx, body, 11);
  ctx.fill();
  ctx.save();
  roundPoly(ctx, body, 11);
  ctx.clip();
  hairlines(ctx, LX0, LY0, LX1, LY1, 0.1);
  const hx = LX0 + (LX1 - LX0) * (0.2 + 0.6 * shine);
  ctx.fillStyle = lin(ctx, hx - 10, 0, hx + 10, 0, [[0, 'rgba(255,255,255,0)'], [0.5, 'rgba(255,255,255,0.28)'], [1, 'rgba(255,255,255,0)']]);
  ctx.fillRect(hx - 10, LY0, 20, LY1 - LY0);
  ctx.fillStyle = lin(ctx, 0, LY1 - 30, 0, LY1, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.22)']]);
  ctx.fillRect(LX0, LY1 - 30, LX1 - LX0, 30);
  ctx.restore();
  ctx.strokeStyle = 'rgba(40,48,54,0.55)';
  ctx.lineWidth = 1;
  roundPoly(ctx, body, 11);
  ctx.stroke();
  // 蓋との合わせ目
  if (!open) {
    ctx.strokeStyle = 'rgba(30,36,40,0.7)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(LX0 + 1, LY0);
    ctx.lineTo(LX1 - 1, LY0);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(LX0 + 2, LY0 + 1.6);
    ctx.lineTo(LX1 - 2, LY0 + 1.6);
    ctx.stroke();
  }
}

function drawHinge(ctx) {
  const x = LX1 - 7;
  ctx.fillStyle = lin(ctx, x, 0, x + 13, 0, [[0, '#8E979C'], [0.45, '#E4E8EA'], [1, '#6E777C']]);
  rrect(ctx, x, LY0 - 12, 13, 26, 3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,36,40,0.7)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.fillStyle = '#4B5358';
  ctx.beginPath();
  ctx.arc(x + 6.5, LY0, 2.3, 0, TAU);
  ctx.fill();
}

const CH_X0 = LX0 + 7;
const CH_X1 = LX0 + 51;
const CH_Y0 = LY0 - 48;
const WICK = [LX0 + 29, LY0 - 54];
const WHEEL = [LX0 + 62, LY0 - 10];
const WHEEL_R = 9.5;

function drawChimney(ctx) {
  // 口の暗がり
  ctx.fillStyle = 'rgba(15,18,20,0.55)';
  ctx.beginPath();
  ctx.ellipse(WICK[0], LY0 + 0.5, 34, 4, 0, 0, TAU);
  ctx.fill();
  // 芯
  ctx.fillStyle = '#2A2420';
  rrect(ctx, WICK[0] - 3.2, WICK[1], 6.4, 12, 2);
  ctx.fill();
  ctx.fillStyle = '#E6DCC0';
  ctx.fillRect(WICK[0] - 1.6, WICK[1] + 8, 3.2, 3);
  // 風防
  ctx.fillStyle = chrome(ctx, CH_X0, CH_X1);
  roundPoly(ctx, [[CH_X0, CH_Y0], [CH_X1, CH_Y0], [CH_X1, LY0 + 1], [CH_X0, LY0 + 1]], 7);
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,48,54,0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();
  hairlines(ctx, CH_X0, CH_Y0, CH_X1, LY0, 0.08);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const hx = LX0 + 17 + c * 12;
      const hy = LY0 - 36 + r * 12 + (c % 2) * 4;
      ctx.fillStyle = '#1B2024';
      ctx.beginPath();
      ctx.ellipse(hx, hy, 2.9, 3.3, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(hx - 2, hy + 2.4, 4, 0.8);
    }
  }
  // 風防の上の穴（炎の出口）
  ctx.fillStyle = '#1B2024';
  ctx.beginPath();
  ctx.ellipse(WICK[0], CH_Y0 + 3.2, 11, 2.8, 0, 0, TAU);
  ctx.fill();
}

function drawWheel(ctx, phi) {
  const [cx, cy] = WHEEL;
  ctx.fillStyle = '#2A2F33';
  ctx.beginPath();
  ctx.arc(cx, cy, WHEEL_R + 1.8, 0, TAU);
  ctx.fill();
  ctx.fillStyle = rad(ctx, cx, cy, WHEEL_R, [[0, '#6A7075'], [0.7, '#3C4247'], [1, '#22272B']], cx - 2, cy - 3, 1);
  ctx.beginPath();
  ctx.arc(cx, cy, WHEEL_R, 0, TAU);
  ctx.fill();
  // 刻み
  ctx.strokeStyle = 'rgba(12,14,16,0.9)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let i = 0; i < 14; i++) {
    const a = phi + (i / 14) * TAU;
    ctx.moveTo(cx + Math.cos(a) * (WHEEL_R - 3), cy + Math.sin(a) * (WHEEL_R - 3));
    ctx.lineTo(cx + Math.cos(a) * WHEEL_R, cy + Math.sin(a) * WHEEL_R);
  }
  ctx.stroke();
  ctx.fillStyle = '#8D9499';
  ctx.beginPath();
  ctx.arc(cx, cy, 2.2, 0, TAU);
  ctx.fill();
}

// ---- 炎と火花 ----
function flameShape(ctx, x, y, hgt, wid, tipX) {
  ctx.beginPath();
  ctx.moveTo(x, y + 6);
  ctx.bezierCurveTo(x - wid * 0.85, y + 6, x - wid * 1.05, y - hgt * 0.2, x - wid * 0.62, y - hgt * 0.5);
  ctx.bezierCurveTo(x - wid * 0.32, y - hgt * 0.74, tipX - 1, y - hgt * 0.84, tipX, y - hgt);
  ctx.bezierCurveTo(tipX + 1, y - hgt * 0.84, x + wid * 0.32, y - hgt * 0.74, x + wid * 0.62, y - hgt * 0.5);
  ctx.bezierCurveTo(x + wid * 1.05, y - hgt * 0.2, x + wid * 0.85, y + 6, x, y + 6);
  ctx.closePath();
}

function flameState(t) {
  const u = easeOut((t - 380) / 120);
  const sway = Math.sin(t / 83) * 2.6 + Math.sin(t / 47 + 1.3) * 1.8 + Math.sin(t / 29 + 2.1) * 1;
  const hv = 1 + 0.06 * (Math.sin(t / 61) * 0.5 + Math.sin(t / 37 + 0.8) * 0.3 + Math.sin(t / 23 + 2) * 0.2);
  return { u, sway, hv };
}

function drawFlame(ctx, t) {
  const { u, sway, hv } = flameState(t);
  if (u <= 0) return;
  const x = WICK[0];
  const y = WICK[1];
  const H = 92 * u * hv;
  const W = 24 * (0.35 + 0.65 * u);
  const tipX = x + sway * u;
  // 外側の光
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = rad(ctx, x, y - H * 0.4, H * 0.95, [[0, 'rgba(255,150,60,0.4)'], [0.5, 'rgba(255,120,40,0.15)'], [1, 'rgba(255,100,30,0)']]);
  ctx.beginPath();
  ctx.arc(x, y - H * 0.4, H * 0.95, 0, TAU);
  ctx.fill();
  ctx.restore();
  // 本体
  ctx.fillStyle = rad(ctx, x, y - H * 0.28, H * 0.78,
    [[0, '#FFF7D1'], [0.28, '#FFC24A'], [0.62, '#F07A2A'], [1, 'rgba(240,122,42,0)']], x, y - H * 0.22, 2);
  flameShape(ctx, x, y, H, W, tipX);
  ctx.fill();
  // 内側の明るい芯
  ctx.fillStyle = rad(ctx, x, y - H * 0.2, H * 0.4, [[0, 'rgba(255,252,230,0.95)'], [1, 'rgba(255,230,150,0)']]);
  flameShape(ctx, x, y, H * 0.6, W * 0.55, x + sway * u * 0.5);
  ctx.fill();
  // 根元の青
  ctx.fillStyle = rad(ctx, x, y - 1, 12, [[0, 'rgba(62,111,216,0.75)'], [0.6, 'rgba(62,111,216,0.35)'], [1, 'rgba(62,111,216,0)']]);
  ctx.beginPath();
  ctx.ellipse(x, y - 1, 10 * (0.4 + 0.6 * u), 11 * u + 1, 0, 0, TAU);
  ctx.fill();
}

function drawSparks(ctx, t) {
  if (t < 300 || t > 900) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const [ox, oy] = [WHEEL[0] - 3, WHEEL[1] - 2];
  const N = 11;
  for (let i = 0; i < N; i++) {
    const delay = hash(i + 1) * 70;
    const life = 260 + hash(i + 20) * 280;
    const age = t - 300 - delay;
    if (age < 0 || age > life) continue;
    const ang = (-170 + hash(i + 40) * 150) * Math.PI / 180;
    const sp = 130 + hash(i + 60) * 250;
    const vx = Math.cos(ang) * sp;
    const vy = Math.sin(ang) * sp;
    const g = 1300;
    const at = (a) => [ox + vx * a / 1000, oy + vy * a / 1000 + 0.5 * g * (a / 1000) * (a / 1000)];
    const [x, y] = at(age);
    const [px, py] = at(Math.max(0, age - 38));
    const k = 1 - age / life;
    ctx.strokeStyle = `rgba(255,214,110,${0.55 * k})`;
    ctx.lineWidth = 4 * k + 0.8;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,250,225,${0.95 * k})`;
    ctx.lineWidth = 1.8 * k + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.restore();
}

/**
 * 手元画面。
 * @param {CanvasRenderingContext2D} ctx ここに devicePixelRatio の setTransform を済ませておく
 * @param {number} w CSS ピクセルの幅
 * @param {number} h CSS ピクセルの高さ
 * @param {{t: number|null, phase: 'idle'|'igniting', left: number, size: number, time: number}} opts
 */
export function drawHand(ctx, w, h, opts) {
  const igniting = opts.phase === 'igniting' && typeof opts.t === 'number';
  const t = igniting ? Math.max(0, opts.t) : -1;
  const time = opts.time || 0;
  const left = Number.isFinite(opts.left) ? opts.left : 0;
  const size = Number.isFinite(opts.size) && opts.size > 0 ? opts.size : 14;

  ctx.save();
  drawBackground(ctx, w, h, time);

  const k = Math.max(0.3, Math.min(w / 390, (h - HINT_H) / 760));
  const cx = w / 2;
  const cy = h * 0.55;
  const fl = t >= 380 ? flameState(t).u : 0;
  const open = t > 0;

  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.translate(-195, -455);

  const phase = (time / 3500) * TAU;
  const bobL = Math.sin(phase) * 1.4;
  const bobR = Math.sin(phase + 2.1) * 1.4;
  const shine = 0.5 + 0.5 * Math.sin(time / 2300);

  ctx.save();
  ctx.translate(0, bobL);
  drawBox(ctx, left, size, fl);
  ctx.restore();

  ctx.save();
  ctx.translate(0, bobR);
  if (open) {
    drawBody(ctx, shine, true);
    drawChimney(ctx);
    drawWheel(ctx, smooth((t - 300) / 80) * 1.7);
    drawHinge(ctx);
    drawLid(ctx, lidAngle(t), shine);
  } else {
    drawBody(ctx, shine, false);
    drawLid(ctx, 0, shine);
    drawHinge(ctx);
  }
  if (fl > 0) {
    ctx.strokeStyle = `rgba(255,190,115,${0.7 * fl})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LX0 + 1, LY1 - 12);
    ctx.lineTo(LX0 + 1, LY0 + 10);
    ctx.quadraticCurveTo(LX0 + 1, LY0 + 1, LX0 + 11, LY0 + 1);
    ctx.stroke();
  }
  ctx.restore();

  if (fl > 0) {
    // 炎の暖色の光（画面全体に重ねる）
    const gx = WICK[0];
    const gy = WICK[1] - 40 + bobR;
    const R = (w * 0.7) / k;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = rad(ctx, gx, gy, R, [[0, `rgba(255,170,90,${0.35 * fl})`], [0.4, `rgba(255,150,70,${0.16 * fl})`], [1, 'rgba(255,140,60,0)']]);
    ctx.fillRect(-3000, -3000, 7000, 7000);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(0, bobR);
  drawSparks(ctx, t);
  if (fl > 0) drawFlame(ctx, t);
  ctx.restore();

  ctx.restore();

  // 下端のヒント用の空き：暗くして文字を読みやすくする
  ctx.fillStyle = lin(ctx, 0, h - HINT_H - 30, 0, h, [[0, 'rgba(14,10,8,0)'], [0.45, 'rgba(14,10,8,0.7)'], [1, 'rgba(14,10,8,0.88)']]);
  ctx.fillRect(0, h - HINT_H - 30, w, HINT_H + 30);
}
