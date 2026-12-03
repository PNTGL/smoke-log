// 起動演出の手元画面（T14c）。three.js（r160、vendor/three/）で組む3Dの箱とライター。
// 外部のモデル・画像は使わず、形はコードで、模様は canvas のテクスチャで作る。単位はメートル。
// WebGL が作れなければ createHand3D は例外を投げる（app.js が対応外の案内を出して演出なしのホームにする）。
// 座標：y が上、+z がカメラ側（手前）、+x が右。板の上面が y=0。

import * as THREE from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';

// 一服の時間割（タップからのミリ秒）。app.js が遠景へ移るタイミングに使う
// at：効果音を鳴らす各段階の時刻（open 蓋が開く／strike ホイールが回る／pull たばこが抜け始める／burnLight 吸いながら火をつける場面の始まり／
// close 蓋が閉じる／inhale 一息吸う場面の始まり／exhale 吐く場面の始まり）
export const TIMELINE = {
  total: 5800,
  skipTo: 4400,
  shortStart: 4300,
  at: { open: 0, strike: 300, pull: 780, burnLight: 2200, close: 3450, inhale: 3600, exhale: 4400 },
};

const HINT_H = 48; // 下端のヒント用の空き（CSS px）
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const frac = (v) => v - Math.floor(v);
const hash = (i) => frac(Math.sin(i * 12.9898 + 4.1) * 43758.5453);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function tex(canvas, srgb, repeat) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = 4;
  return t;
}

// ---- テクスチャ ----
function makeWood() {
  const S = 1024;
  const [c, g] = canvasOf(S, S);
  const r = rng(11);
  const n = 6;
  const ph = S / n;
  for (let i = 0; i < n; i++) {
    const y0 = i * ph;
    const k = r();
    const col = [58 + k * 32, 42 + k * 24, 30 + k * 18];
    g.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
    g.fillRect(0, y0, S, ph);
    // 継ぎ目ごとの色むら
    let x = 0;
    let d0 = null;
    while (x < S) {
      let w = 220 + r() * 520;
      let d = (r() - 0.5) * 26;
      if (d0 === null) d0 = d;
      if (x + w > S - 160) { w = S - x; d = d0; } // 端の色をそろえてタイルの継ぎ目を消す
      g.fillStyle = d > 0 ? `rgba(150,110,70,${d / 160})` : `rgba(10,6,3,${-d / 70})`;
      g.fillRect(x, y0, w, ph);
      if (x > 0) {
        g.fillStyle = 'rgba(8,5,3,0.75)';
        g.fillRect(x, y0, 2.5, ph);
      }
      x += w;
    }
    // 木目（周期をそろえて継ぎ目なくつなぐ）
    for (let j = 0; j < 70; j++) {
      const yy = y0 + 4 + r() * (ph - 8);
      const a1 = 1 + r() * 3;
      const k1 = 1 + Math.floor(r() * 3);
      const p1 = r() * TAU;
      const dark = r() < 0.7;
      g.strokeStyle = dark ? `rgba(18,10,5,${0.05 + r() * 0.2})` : `rgba(130,98,64,${0.04 + r() * 0.1})`;
      g.lineWidth = 0.5 + r() * 1.4;
      g.beginPath();
      for (let xx = 0; xx <= S; xx += 16) {
        const y = yy + a1 * Math.sin((TAU * k1 * xx) / S + p1) + 0.8 * Math.sin((TAU * 7 * xx) / S + j);
        if (xx === 0) g.moveTo(xx, y); else g.lineTo(xx, y);
      }
      g.stroke();
    }
    // すき間
    g.fillStyle = '#0A0705';
    g.fillRect(0, y0 - 2.5, S, 5);
    g.fillStyle = 'rgba(160,120,80,0.10)';
    g.fillRect(0, y0 + 3, S, 2);
  }
  // 使い込んだ色むら
  for (let i = 0; i < 46; i++) {
    const bx = r() * S;
    const by = r() * S;
    const br = 120 + r() * 260;
    const dark = r() < 0.6;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) { // 端でも途切れないよう、周期的に描く
        const cx = bx + ox;
        const cy = by + oy;
        const gr = g.createRadialGradient(cx, cy, 0, cx, cy, br);
        gr.addColorStop(0, dark ? 'rgba(10,6,3,0.10)' : 'rgba(150,112,74,0.08)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(cx - br, cy - br, br * 2, br * 2);
      }
    }
  }
  return c;
}

function makeHairline() {
  const [c, g] = canvasOf(256, 256);
  g.fillStyle = '#505050';
  g.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let i = 0; i < 260; i++) {
    const v = 70 + Math.floor(r() * 50);
    g.fillStyle = `rgba(${v},${v},${v},${0.35 + r() * 0.5})`;
    g.fillRect(r() * 256, 0, 0.6 + r() * 1.2, 256);
  }
  return c;
}

function makeChimneyAlpha() {
  const [c, g] = canvasOf(256, 128);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#000';
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const x = 28 + col * 50 + (row % 2) * 12;
      const y = 28 + row * 36;
      g.beginPath();
      g.arc(x, y, 9, 0, TAU);
      g.fill();
    }
  }
  return c;
}

function makeKnurl() {
  const [c, g] = canvasOf(256, 16);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 16);
  g.fillStyle = '#fff';
  for (let i = 0; i < 40; i++) g.fillRect(i * 6.4, 0, 3.2, 16);
  return c;
}

function makePaperGrain() {
  const [c, g] = canvasOf(128, 128);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 128, 128);
  const r = rng(3);
  for (let i = 0; i < 1800; i++) {
    const v = 90 + Math.floor(r() * 80);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(r() * 128, r() * 128, 1.5, 1.5);
  }
  return c;
}

// 吸い口（フィルター）の断面：中心は白っぽいアセテート、外周にコルク色の巻紙の細い輪
function makeFilterEnd() {
  const [c, g] = canvasOf(128, 128);
  g.fillStyle = '#d9a060';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#f3efe4';
  g.beginPath();
  g.arc(64, 64, 55, 0, TAU);
  g.fill();
  g.strokeStyle = 'rgba(190,176,150,0.7)'; // 巻紙とアセテートの境目
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(64, 64, 55, 0, TAU);
  g.stroke();
  const r = rng(21);
  for (let i = 0; i < 260; i++) { // アセテート繊維のつぶ
    const a = r() * TAU;
    const d = Math.sqrt(r()) * 52;
    g.fillStyle = r() < 0.6 ? 'rgba(200,192,172,0.55)' : 'rgba(255,255,250,0.7)';
    g.beginPath();
    g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 0.8 + r() * 1.6, 0, TAU);
    g.fill();
  }
  return c;
}

// 箱の中のたばこの側面：上の吸い口側はコルク色の巻紙、下は白い巻紙（v=1 が上）
function makeBoxCigSide(corkFrac) {
  const [c, g] = canvasOf(64, 256);
  g.fillStyle = '#f4f1ea';
  g.fillRect(0, 0, 64, 256);
  const h = Math.round(256 * corkFrac);
  g.fillStyle = '#dca765';
  g.fillRect(0, 0, 64, h);
  g.fillStyle = 'rgba(120,80,40,0.35)'; // 巻紙との境目
  g.fillRect(0, h, 64, 2);
  return c;
}

// 箱の正面の陰影（上→下のなだらかな明暗と、縁の丸みの明暗。図柄の上にも乗せる）
function makeFrontShade(W, H) {
  const [c, g] = canvasOf(W, H);
  const v = g.createLinearGradient(0, 0, 0, H);
  v.addColorStop(0, '#ffffff');
  v.addColorStop(0.5, '#dfe3e5');
  v.addColorStop(1, '#a9afb3');
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);
  const h = g.createLinearGradient(0, 0, W, 0);
  h.addColorStop(0, 'rgba(0,0,0,0.22)');
  h.addColorStop(0.05, 'rgba(255,255,255,0.12)');
  h.addColorStop(0.12, 'rgba(0,0,0,0)');
  h.addColorStop(0.88, 'rgba(0,0,0,0)');
  h.addColorStop(0.95, 'rgba(0,0,0,0.12)');
  h.addColorStop(1, 'rgba(0,0,0,0.3)');
  g.fillStyle = h;
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(0, 0, W, Math.round(H * 3 / 256)); // 上端の縁のハイライト
  return c;
}

// 箱の正面の図柄（地平線に沈む赤い三日月と、飛ぶ鷹。文字・人物なし）
function drawFrontArt(g, W, H) {
  const HY = H * 0.53; // 地平線
  g.fillStyle = '#08a2d3';
  g.fillRect(0, 0, W, H);

  // 三日月（左へ約37度傾け、角が左上と上を向く。腹は右下。高さの下20%が地平線の下）
  const R = W * 0.26;
  const dd = 0.45 * R, ir = 0.88 * R;
  const t = (dd * dd + R * R - ir * ir) / (2 * dd); // 外円と内円の交点（角）
  const hx = Math.sqrt(R * R - t * t);
  const ha = Math.atan2(-t, hx);
  const hb = Math.atan2(-(t - dd), hx);
  const rot = (-37 * Math.PI) / 180;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const topRel = Math.min(-t * cr + hx * sr, -t * cr - hx * sr); // 角の先の高さ（中心から）
  const mh = R - topRel; // 月の高さ
  const cx = W * 0.33;
  const cy = HY - R + 0.2 * mh;
  g.save();
  g.beginPath();
  g.rect(0, 0, W, HY);
  g.clip();
  const glow = g.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.45);
  glow.addColorStop(0, 'rgba(217,68,43,0.10)');
  glow.addColorStop(1, 'rgba(217,68,43,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, HY);
  g.translate(cx, cy);
  g.rotate(rot);
  const moon = new Path2D();
  moon.arc(0, 0, R, ha, Math.PI - ha, false);
  moon.arc(0, -dd, ir, Math.PI - hb, hb, true);
  moon.closePath();
  const mg = g.createRadialGradient(R * 0.1, R * 0.5, R * 0.1, 0, R * 0.3, R * 1.0);
  mg.addColorStop(0, '#E8603F');
  mg.addColorStop(1, '#D9442B');
  g.fillStyle = mg;
  g.fill(moon);
  g.lineWidth = W * 0.006;
  g.lineJoin = 'round';
  g.strokeStyle = '#7E1F14';
  g.stroke(moon);
  g.restore();

  // 鷹（下から見上げた滑空のシルエット。右半分を作って左へ写す）
  const wing = new Path2D();
  wing.moveTo(8, -14);
  wing.bezierCurveTo(50, -34, 100, -42, 150, -36);
  wing.bezierCurveTo(185, -32, 215, -20, 240, 4);
  // 指（初列風切）：先の尖った羽を切れ込みで分け、先端は5本
  const seq = [[222, 8], [231, 26], [206, 20], [217, 43], [192, 33], [199, 58], [180, 44], [172, 70]];
  wing.quadraticCurveTo(244, 6, 222, 8);
  for (let i = 1; i < seq.length; i += 2) {
    const n = seq[i - 1], t = seq[i], nx = seq[i + 1] || [170, 56];
    wing.quadraticCurveTo(n[0] + 12, n[1] + 6, t[0], t[1]);
    wing.quadraticCurveTo(t[0] - 14, t[1] - 8, nx[0], nx[1]);
  }
  wing.lineTo(166, 68);
  wing.bezierCurveTo(140, 62, 100, 66, 70, 62);
  wing.bezierCurveTo(50, 58, 34, 50, 14, 44);
  wing.closePath();
  const trail = new Path2D();
  trail.moveTo(168, 66);
  trail.bezierCurveTo(140, 60, 100, 64, 70, 60);
  trail.bezierCurveTo(50, 56, 34, 48, 14, 42);

  const hawk = new Path2D();
  const bodyShape = (p) => {
    p.ellipse(0, 10, 17, 44, 0, 0, Math.PI * 2);
    p.moveTo(-14, 40);
    p.lineTo(-38, 104);
    p.quadraticCurveTo(0, 124, 38, 104);
    p.lineTo(14, 40);
    p.closePath();
    p.moveTo(9, -26);
    p.ellipse(0, -26, 10, 12, 0, 0, Math.PI * 2);
  };
  bodyShape(hawk);

  g.save();
  g.translate(W * 0.72, HY - H * 0.37);
  g.rotate((-10 * Math.PI) / 180);
  const sc = (W * 0.46) / 2 / 240;
  g.scale(sc, sc);
  g.fillStyle = '#1B1B1F';
  g.strokeStyle = '#1B1B1F';
  g.lineJoin = 'round';
  g.lineWidth = 1.5;
  for (const sx of [1, -1]) {
    g.save();
    g.scale(sx, 1);
    g.fill(wing);
    g.stroke(wing);
    g.save();
    g.clip(wing);
    g.translate(0, -5);
    g.strokeStyle = '#F2EFEA';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.stroke(trail);
    g.restore();
    g.restore();
  }
  g.fill(hawk, 'nonzero');
  // くちばし
  g.beginPath();
  g.moveTo(-4, -34);
  g.lineTo(0, -46);
  g.lineTo(4, -34);
  g.closePath();
  g.fill();
  // 尾の羽の筋
  g.strokeStyle = 'rgba(242,239,234,0.35)';
  g.lineWidth = 1.6;
  for (const k of [-1, 0, 1]) {
    g.beginPath();
    g.moveTo(k * 4, 60);
    g.lineTo(k * 24, 108);
    g.stroke();
  }
  g.restore();

  // 地平線（細い生成りの横線）
  g.fillStyle = '#F2EFEA';
  const lh = Math.max(2, H * 0.006);
  g.fillRect(W * 0.06, HY - lh / 2, W * 0.88, lh);
}

// 正面のテクスチャ：図柄に陰影を掛け合わせる（光の計算は線形空間。以前の「色×陰影」と同じ見え方）
function makeFrontTexture() {
  const W = 1024;
  const H = Math.round((W * BHF) / BW);
  const [c, g] = canvasOf(W, H);
  drawFrontArt(g, W, H);
  const shade = makeFrontShade(W, H).getContext('2d').getImageData(0, 0, W, H);
  const art = g.getImageData(0, 0, W, H);
  const toLin = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const s = i / 255;
    toLin[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }
  const toSrgb = (l) => {
    const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  };
  const a = art.data, b = shade.data;
  for (let i = 0; i < a.length; i += 4) {
    for (let k = 0; k < 3; k++) a[i + k] = toSrgb(toLin[a[i + k]] * toLin[b[i + k]]);
  }
  g.putImageData(art, 0, 0);
  return c;
}

function makeDot() {
  const [c, g] = canvasOf(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.3, 'rgba(255,255,255,0.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return c;
}

// 一服の演出に使う、たばこ・煙のテクスチャ
function makeCigPaper() {
  const [c, g] = canvasOf(512, 512);
  g.fillStyle = '#f6f3ec';
  g.fillRect(0, 0, 512, 512);
  const r = rng(31);
  for (let i = 0; i < 5000; i++) {
    const v = 214 + Math.floor(r() * 36);
    g.fillStyle = `rgba(${v},${v - 2},${v - 8},0.35)`;
    g.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 4);
  }
  g.fillStyle = 'rgba(190,184,170,0.55)'; // 巻紙の継ぎ目
  g.fillRect(0, 0, 3, 512);
  return c;
}

function makeCigCorkSide() {
  const [c, g] = canvasOf(512, 256);
  g.fillStyle = '#dca765';
  g.fillRect(0, 0, 512, 256);
  const r = rng(41);
  for (let i = 0; i < 1400; i++) {
    const x = r() * 512, y = r() * 256, a = 1 + r() * 2.6;
    g.fillStyle = r() < 0.6 ? `rgba(120,70,28,${0.25 + r() * 0.4})` : `rgba(250,214,150,${0.25 + r() * 0.4})`;
    g.beginPath();
    g.ellipse(x, y, a * 1.3, a, r() * 3, 0, TAU);
    g.fill();
  }
  g.fillStyle = 'rgba(255,255,255,0.35)'; // 巻紙との境目の細い線
  g.fillRect(0, 0, 512, 3);
  return c;
}

function makeTobacco() {
  const [c, g] = canvasOf(256, 256);
  g.fillStyle = '#4a2c14';
  g.fillRect(0, 0, 256, 256);
  const r = rng(51);
  for (let i = 0; i < 900; i++) {
    const k = r();
    g.strokeStyle = k < 0.5 ? `rgba(${110 + r() * 40},${66 + r() * 30},28,0.8)` : `rgba(${40 + r() * 20},${22 + r() * 10},10,0.8)`;
    g.lineWidth = 1 + r() * 2;
    g.beginPath();
    const x = r() * 256, y = r() * 256;
    g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 22, y + (r() - 0.5) * 22);
    g.stroke();
  }
  return c;
}

function makeAshTex() {
  const [c, g] = canvasOf(128, 64);
  g.fillStyle = '#9a9a96';
  g.fillRect(0, 0, 128, 64);
  const r = rng(61);
  for (let i = 0; i < 500; i++) {
    const v = 90 + Math.floor(r() * 110);
    g.fillStyle = `rgba(${v},${v},${v - 4},0.6)`;
    g.fillRect(r() * 128, r() * 64, 1 + r() * 3, 1 + r() * 3);
  }
  return c;
}

function makeRingAlpha() {
  const [c, g] = canvasOf(4, 128);
  const gr = g.createLinearGradient(0, 128, 0, 0); // 下（先端側）が不透明
  gr.addColorStop(0, '#fff');
  gr.addColorStop(0.5, '#555');
  gr.addColorStop(1, '#000');
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 128);
  return c;
}

function makeEmberTex() {
  const [c, g] = canvasOf(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, '#ffe9a0');
  gr.addColorStop(0.3, '#ff9a30');
  gr.addColorStop(0.58, '#e03a10');
  gr.addColorStop(0.76, '#2a0a04');
  gr.addColorStop(1, '#0a0806');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const r = rng(71);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,220,120,0.35)' : 'rgba(90,20,6,0.35)';
    g.beginPath();
    g.arc(r() * 128, r() * 128, 1 + r() * 3, 0, TAU);
    g.fill();
  }
  return c;
}

// ぼかしたノイズ入りの丸（煙のスプライト。1枚を使い回す）
function makeSmoke() {
  const S = 256;
  const [c, g] = canvasOf(S, S);
  const r = rng(81);
  for (let i = 0; i < 46; i++) {
    const a = r() * TAU;
    const d = Math.sqrt(r()) * S * 0.28;
    const x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d;
    const rad = S * (0.12 + r() * 0.16);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    const k = 0.1 + r() * 0.16;
    gr.addColorStop(0, `rgba(255,255,255,${k})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
  }
  g.globalCompositeOperation = 'destination-in'; // 縁をなめらかに消す
  const m = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  m.addColorStop(0, 'rgba(0,0,0,1)');
  m.addColorStop(0.55, 'rgba(0,0,0,0.8)');
  m.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = m;
  g.fillRect(0, 0, S, S);
  return c;
}

// ---- 形 ----
// 側面などの輪郭（z, y の多角形）を x 方向に厚み thk で押し出す（x を中心に -thk/2〜thk/2）
function extrudeProfile(pts, thk) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thk, bevelEnabled: false });
  g.translate(0, 0, -thk / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

// ---- 寸法 ----
const BW = 0.055;
const BH = 0.088; // 背面側の高さ
const BD = 0.022;
const BHF = 0.064; // 正面側の高さ（側面の上端は斜め）
const PT = 0.0006; // 紙の厚み

const LW = 0.038;
const LH = 0.040;
const LD = 0.013;
const LID_H = 0.017;
const LID_WAIT = (80 * Math.PI) / 180; // 箱のふたの待機角度
const LID_BACK = (160 * Math.PI) / 180; // たばこを出すとき、後ろへ倒しきった角度
const LID_OPEN = (165 * Math.PI) / 180;

const BOX_X = -0.04;
const LIGHTER_X = 0.013;
const LIGHTER_Z = 0.006;
const CHIM_X = -0.004;
const FLAME_BASE_Y = 0.052;
const FLAME_H = 0.026;
const FIT_W = 0.1355; // 箱からライターの蓋までの幅
const TARGET = new THREE.Vector3(-0.004, 0.043, 0.0);
const ELEV = (23 * Math.PI) / 180;
const FOV = 32;

// たばこ（一服用）
const CIG_L = 0.083;
const CIG_R = 0.0039;
const CIG_FILTER = 0.025;
const SMOKE_N = 52;  // 吐く煙
const THIN_N = 14;   // 細い煙
const easeIO = (u) => { const x = clamp(u, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const smooth = (u) => { const x = clamp(u, 0, 1); return x * x * (3 - 2 * x); };
const bell = (t, c, w) => Math.exp(-(((t - c) / w) ** 2));

export async function createHand3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const disposables = [];
  const keep = (o) => { disposables.push(o); return o; };

  const BG = 0x0b0f10;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 0.62, 1.2);

  const camera = new THREE.PerspectiveCamera(FOV, 0.5, 0.005, 2);

  // 環境マップ（金属の映り込み用。控えめ）
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  keep(envRT);
  pmrem.dispose();
  roomEnv.traverse?.((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });

  // ---- 光 ----
  const moon = new THREE.DirectionalLight(0xa9c0ff, 2.1);
  moon.position.set(0.2, 0.32, 0.14);
  moon.target.position.set(0, 0.03, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  const sc = moon.shadow.camera;
  sc.left = -0.14; sc.right = 0.14; sc.top = 0.14; sc.bottom = -0.14; sc.near = 0.1; sc.far = 0.8;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.0006;
  scene.add(moon, moon.target);

  const campfire = new THREE.PointLight(0xff8a3d, 0.05, 0, 2); // 画面の外（左奥）の焚き火
  campfire.position.set(-0.34, 0.12, -0.3);
  scene.add(campfire);

  const flameLight = new THREE.PointLight(0xffb46b, 0, 0.5, 2);
  scene.add(flameLight);

  // ---- 板 ----
  const woodCanvas = makeWood();
  const woodMap = keep(tex(woodCanvas, true, [2, 2]));
  const woodBump = keep(tex(woodCanvas, false, [2, 2]));
  const boardMat = keep(new THREE.MeshStandardMaterial({
    map: woodMap, bumpMap: woodBump, bumpScale: 0.6, roughness: 0.8, metalness: 0, envMapIntensity: 0.5,
  }));
  const boardGeo = keep(new THREE.PlaneGeometry(0.9, 0.9));
  const board = new THREE.Mesh(boardGeo, boardMat);
  board.rotation.x = -Math.PI / 2;
  board.position.z = -0.1;
  board.receiveShadow = true;
  scene.add(board);

  // ---- たばこの箱 ----
  const cyan = keep(new THREE.MeshPhysicalMaterial({
    color: 0x08a2d3, roughness: 0.4, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.35,
    bumpMap: keep(tex(makePaperGrain(), false, [3, 3])), bumpScale: 0.15, envMapIntensity: 0.9,
  }));
  const white = keep(new THREE.MeshStandardMaterial({ color: 0xf2efea, roughness: 0.9, metalness: 0, envMapIntensity: 0.8 }));

  const box = new THREE.Group();
  box.position.set(BOX_X, 0, 0);
  box.rotation.y = 0.2;
  scene.add(box);
  const addMesh = (parent, geo, mat, x, y, z, shadow = true) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const sideProfile = [[-BD / 2, 0], [BD / 2, 0], [BD / 2, BHF], [-BD / 2, BH]];
  const sideGeo = extrudeProfile(sideProfile, PT);
  for (const sx of [-1, 1]) {
    const m = new THREE.Mesh(sideGeo, cyan);
    m.position.x = sx * (BW / 2 - PT / 2);
    m.castShadow = m.receiveShadow = true;
    box.add(m);
    const liner = new THREE.Mesh(keep(extrudeProfile(
      [[-BD / 2 + PT, PT], [BD / 2 - PT, PT], [BD / 2 - PT, BHF], [-BD / 2 + PT, BH - 0.0006]], 0.0003)), white);
    liner.position.x = sx * (BW / 2 - PT - 0.00015);
    liner.receiveShadow = true;
    box.add(liner);
  }
  addMesh(box, new THREE.BoxGeometry(BW, BH, PT), cyan, 0, BH / 2, -BD / 2 + PT / 2);                     // 背面
  addMesh(box, new THREE.BoxGeometry(BW - 2 * PT, BH - 0.0006, 0.0003), white, 0, BH / 2, -BD / 2 + PT + 0.00015, false); // 背面の内張り
  const frontMat = cyan.clone();
  frontMat.color.set(0xffffff); // 色は図柄のテクスチャに焼き込む
  frontMat.map = keep(tex(makeFrontTexture(), true));
  frontMat.bumpMap = null;
  addMesh(box, new THREE.BoxGeometry(BW, BHF, PT), frontMat, 0, BHF / 2, BD / 2 - PT / 2);                // 正面（図柄入り。上から下へ光の当たり方の差、縁の明暗が図柄の上にも乗る）
  addMesh(box, new THREE.BoxGeometry(BW, PT, BD), cyan, 0, PT / 2, 0);                                     // 底
  addMesh(box, new THREE.BoxGeometry(BW - 2 * PT, 0.0004, BD - 2 * PT), white, 0, 0.0014, 0, false);       // 内側の底

  // 内枠（白いボール紙。正面の中央に浅いU字の切り欠き）
  {
    const w = BW - 2 * PT - 0.0004;
    const y0 = BHF - 0.012;
    const yt = BHF + 0.007;
    const cw = (w * 0.7) / 2;
    const s = new THREE.Shape();
    s.moveTo(-w / 2, y0);
    s.lineTo(w / 2, y0);
    s.lineTo(w / 2, yt);
    s.lineTo(cw, yt);
    s.bezierCurveTo(cw * 0.75, yt - 0.0105, -cw * 0.75, yt - 0.0105, -cw, yt); // なだらかなU字（底は yt - 0.0079 ≒ hf - 0.001）
    s.lineTo(-w / 2, yt);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.0007, bevelEnabled: false });
    addMesh(box, g, white, 0, 0, BD / 2 - PT - 0.0007 - 0.0001);
  }

  // フリップトップのふた（背面の上端が軸。上面・正面・左右の三角の側面）
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, BH, -BD / 2);
  lidPivot.rotation.x = -LID_WAIT;
  box.add(lidPivot);
  {
    const LWd = BW + 0.0016;
    const fh = BH - BHF;
    const dz = BD + PT; // 軸から正面までの奥行き
    const cy = cyan;
    const inner = white;
    // BoxGeometry の面の順：+x, -x, +y, -y, +z, -z
    addMesh(lidPivot, new THREE.BoxGeometry(LWd, PT, dz), [cy, cy, cy, inner, cy, cy], 0, PT / 2, dz / 2);
    addMesh(lidPivot, new THREE.BoxGeometry(LWd, fh, PT), [cy, cy, cy, cy, cy, inner], 0, PT - fh / 2, dz - PT / 2);
    const tri = keep(extrudeProfile([[0, PT], [dz, PT], [dz, -fh + PT]], PT));
    for (const sx of [-1, 1]) {
      const m = new THREE.Mesh(tri, cyan);
      m.position.x = sx * (LWd / 2 - PT / 2);
      m.castShadow = m.receiveShadow = true;
      lidPivot.add(m);
    }
  }

  // たばこ（奥・手前の2列。手前の列の左から減る）
  const cigGroup = new THREE.Group();
  box.add(cigGroup);
  // 箱のたばこは吸い口（フィルター）を上にして収める。口からのぞくのは吸い口の断面と、コルク色の巻紙
  const cigTopH = BHF + 0.0035 - 0.003;
  const cigSideMat = keep(new THREE.MeshStandardMaterial({
    map: keep(tex(makeBoxCigSide(Math.min(1, CIG_FILTER / cigTopH)), true)), roughness: 0.85, envMapIntensity: 0.4,
  }));
  const corkTex = keep(tex(makeFilterEnd(), true));
  const cigTopMat = keep(new THREE.MeshStandardMaterial({ map: corkTex, roughness: 0.9, envMapIntensity: 0.3 }));
  const cigTobaccoMat = keep(new THREE.MeshStandardMaterial({ color: 0x4a2c14, roughness: 1 })); // 底側（見えない）
  const cigs = [];
  let cigKey = '';
  function buildCigs(size) {
    for (const c of cigs) cigGroup.remove(c);
    cigs.length = 0;
    const cols = Math.max(1, Math.ceil(size / 2));
    const innerW = BW - 2 * PT;
    const pitch = Math.min(0.0078, innerW / cols);
    const r = Math.min(0.0039, pitch / 2);
    const top = BHF + 0.0035;
    const geo = keep(new THREE.CylinderGeometry(r, r, top - 0.003, 20, 1));
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < cols; c++) {
        const m = new THREE.Mesh(geo, [cigSideMat, cigTopMat, cigTobaccoMat]);
        m.position.set((c - (cols - 1) / 2) * pitch, 0.003 + (top - 0.003) / 2, row === 0 ? 0.0042 : -0.0042);
        m.castShadow = false;
        m.receiveShadow = true;
        m.userData.rank = row === 0 ? c : cols + c; // 手前の列の左から先に減る
        m.userData.top = top;
        cigGroup.add(m);
        cigs.push(m);
      }
    }
  }
  function setCigs(left, size) {
    const key = `${size}`;
    if (key !== cigKey) {
      cigKey = key;
      buildCigs(size);
    }
    const slots = cigs.length;
    const lv = clamp(Math.round(left), 0, slots);
    const empty = slots - lv;
    for (const m of cigs) m.visible = m.userData.rank >= empty;
  }

  // ---- ライター ----
  const lighter = new THREE.Group();
  lighter.position.set(LIGHTER_X, 0, LIGHTER_Z);
  lighter.rotation.y = -0.14;
  scene.add(lighter);
  const hair = keep(tex(makeHairline(), false, [1, 1]));
  const steel = keep(new THREE.MeshPhysicalMaterial({
    color: 0xd9dde0, metalness: 1, roughness: 1, roughnessMap: hair, envMapIntensity: 1.8,
  }));
  const bodyGeo = new RoundedBoxGeometry(LW, LH, LD, 3, 0.003);
  addMesh(lighter, bodyGeo, steel, 0, LH / 2, 0);
  // 胴と蓋の合わせ目の溝
  const seam = keep(new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9, metalness: 0.3 }));
  addMesh(lighter, new THREE.BoxGeometry(LW - 0.0012, 0.0006, LD - 0.0012), seam, 0, LH, 0, false);

  // 中身：風防（穴の並んだ薄い金属の筒）、芯、着火ホイール
  const alpha = keep(tex(makeChimneyAlpha(), false));
  const hidden = keep(new THREE.MeshBasicMaterial({ visible: false }));
  const chimMat = keep(new THREE.MeshStandardMaterial({
    color: 0xcfd3d6, metalness: 1, roughness: 0.35, alphaMap: alpha, alphaTest: 0.5, side: THREE.DoubleSide, envMapIntensity: 0.9,
  }));
  addMesh(lighter, new THREE.BoxGeometry(0.02, 0.016, 0.009), [chimMat, chimMat, hidden, hidden, chimMat, chimMat], CHIM_X, LH + 0.008, 0);
  const wickMat = keep(new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 1 }));
  addMesh(lighter, new THREE.CylinderGeometry(0.0012, 0.0012, 0.012, 10), wickMat, CHIM_X, LH + 0.006 + 0.0022, 0, false);
  const knurl = keep(tex(makeKnurl(), false));
  const wheelMat = keep(new THREE.MeshStandardMaterial({
    color: 0x3c3f43, metalness: 0.9, roughness: 0.5, bumpMap: knurl, bumpScale: 1.5, envMapIntensity: 0.7,
  }));
  const wheelGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.007, 36, 1);
  wheelGeo.rotateX(Math.PI / 2);
  const WHEEL_X = 0.0105;
  const WHEEL_Y = LH + 0.0034;
  const wheel = addMesh(lighter, wheelGeo, wheelMat, WHEEL_X, WHEEL_Y, 0);
  // ホイールの軸受け
  addMesh(lighter, new THREE.BoxGeometry(0.0036, 0.0046, 0.0104), steel, WHEEL_X, LH + 0.0023, 0, false);

  // 蝶番
  {
    const hg = new THREE.CylinderGeometry(0.0022, 0.0022, LD - 0.002, 14);
    hg.rotateX(Math.PI / 2);
    addMesh(lighter, hg, steel, LW / 2 + 0.0004, LH + 0.0004, 0, false);
  }
  // 蓋（右側の蝶番が軸）
  const hinge = new THREE.Group();
  hinge.position.set(LW / 2, LH, 0);
  lighter.add(hinge);
  addMesh(hinge, new RoundedBoxGeometry(LW, LID_H, LD, 3, 0.003), steel, -LW / 2, LID_H / 2, 0);

  // ---- 炎 ----
  const flameMat = keep(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uAmt: { value: 0 } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `
      uniform float uTime; uniform float uAmt; varying vec2 vUv;
      void main(){
        float y=vUv.y;
        float x=(vUv.x-0.5)*2.0;
        float sway=(sin(uTime*9.0)*0.10+sin(uTime*17.0+1.3)*0.06+sin(uTime*29.0+2.0)*0.03)*y*y;
        float wob=sin(uTime*13.0+y*6.0)*0.03*y;
        x-=sway+wob;
        float s=pow(y,0.55);
        float hw=0.6*sin(3.14159*s)+0.1*pow(1.0-y,3.0);
        float d=clamp(1.0-abs(x)/max(hw,0.001),0.0,1.0);
        float c=pow(d,0.8)*(1.0-smoothstep(0.1,0.85,y)*0.55);
        vec3 col=mix(vec3(0.94,0.48,0.16),vec3(1.0,0.76,0.29),smoothstep(0.15,0.5,c));
        col=mix(col,vec3(1.0,0.97,0.82),smoothstep(0.5,0.9,c));
        float b=(1.0-smoothstep(0.0,0.2,y))*smoothstep(0.0,0.35,d);
        col=mix(col,vec3(0.25,0.45,1.0),b*0.75);
        float a=smoothstep(0.0,0.5,d)*(1.0-smoothstep(0.8,1.0,y))*uAmt;
        gl_FragColor=vec4(col,a);
      }`,
  }));
  const flameGeo = new THREE.PlaneGeometry(0.018, FLAME_H);
  flameGeo.translate(0, FLAME_H / 2, 0);
  keep(flameGeo);
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.renderOrder = 3;
  flame.visible = false;
  scene.add(flame);
  const glowMat = keep(new THREE.SpriteMaterial({
    map: keep(tex(makeDot(), true)), color: 0xffa24a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const glow = new THREE.Sprite(glowMat);
  glow.scale.set(0.07, 0.07, 1);
  glow.renderOrder = 4;
  scene.add(glow);

  // ---- 火花 ----
  const NSP = 16;
  const spPos = new Float32Array(NSP * 3);
  const spCol = new Float32Array(NSP * 3);
  const spGeo = keep(new THREE.BufferGeometry());
  spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
  spGeo.setAttribute('color', new THREE.BufferAttribute(spCol, 3));
  const spMat = keep(new THREE.PointsMaterial({
    size: 0.0048, map: glowMat.map, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, sizeAttenuation: true,
  }));
  const sparks = new THREE.Points(spGeo, spMat);
  sparks.frustumCulled = false;
  sparks.visible = false;
  scene.add(sparks);


  // ---- 一服：浮き上がるたばこ（口側が原点、先端は -y 方向） ----
  const hero = new THREE.Group();
  hero.visible = false;
  scene.add(hero);
  const heroPaper = keep(new THREE.MeshStandardMaterial({
    map: keep(tex(makeCigPaper(), true, [1, 1])), bumpMap: keep(tex(makeCigPaper(), false)), bumpScale: 0.4,
    roughness: 0.9, envMapIntensity: 0.6,
  }));
  const heroCorkSide = keep(new THREE.MeshStandardMaterial({
    map: keep(tex(makeCigCorkSide(), true)), roughness: 0.85, envMapIntensity: 0.4,
  }));
  const heroTobacco = keep(new THREE.MeshStandardMaterial({ map: keep(tex(makeTobacco(), true)), roughness: 1, envMapIntensity: 0.2 }));
  const heroCapMouth = new THREE.MeshStandardMaterial({ map: corkTex, roughness: 0.9, envMapIntensity: 0.3 });
  keep(heroCapMouth);
  {
    const fg = keep(new THREE.CylinderGeometry(CIG_R * 0.998, CIG_R * 0.998, CIG_FILTER, 40, 1));
    const f = new THREE.Mesh(fg, [heroCorkSide, heroCapMouth, heroCorkSide]);
    f.position.y = -CIG_FILTER / 2;
    hero.add(f);
    const pl = CIG_L - CIG_FILTER;
    const pg = keep(new THREE.CylinderGeometry(CIG_R, CIG_R, pl, 40, 1));
    const p = new THREE.Mesh(pg, [heroPaper, heroPaper, heroTobacco]);
    p.position.y = -CIG_FILTER - pl / 2;
    hero.add(p);
  }
  const ashMat = keep(new THREE.MeshStandardMaterial({ map: keep(tex(makeAshTex(), true)), roughness: 1, envMapIntensity: 0.3 }));
  const ashGeo = keep(new THREE.CylinderGeometry(CIG_R * 1.0, CIG_R * 0.97, 1, 28, 1, true));
  const ash = new THREE.Mesh(ashGeo, ashMat);
  ash.visible = false;
  hero.add(ash);
  const emberTex = keep(tex(makeEmberTex(), true));
  const emberMat = keep(new THREE.MeshStandardMaterial({
    color: 0x0c0604, map: emberTex, emissive: 0xffffff, emissiveMap: emberTex, emissiveIntensity: 0,
    roughness: 1, transparent: true, opacity: 0, depthWrite: false,
  }));
  const emberGeo = new THREE.CircleGeometry(CIG_R * 0.99, 36); // 平らな切り口（外周は黒く焦げ、中が熾火）
  emberGeo.rotateX(Math.PI / 2);
  keep(emberGeo);
  const ember = new THREE.Mesh(emberGeo, emberMat);
  ember.visible = false;
  hero.add(ember);
  // 吸ったとき、先端近くの巻紙が赤く透ける輪（後ろから見ても熾火が分かる）
  const ringMat = keep(new THREE.MeshBasicMaterial({
    color: 0xff2a08, alphaMap: keep(tex(makeRingAlpha(), false)), transparent: true, opacity: 0,
    depthWrite: false, toneMapped: false,
  }));
  const ring = new THREE.Mesh(keep(new THREE.CylinderGeometry(CIG_R * 1.015, CIG_R * 1.015, 0.014, 28, 1, true)), ringMat);
  ring.visible = false;
  hero.add(ring);
  const emberLight = new THREE.PointLight(0xff6a2a, 0, 0.3, 2);
  scene.add(emberLight);
  const emberGlowMat = keep(new THREE.SpriteMaterial({
    map: glowMat.map, color: 0xff5a1a, transparent: true, opacity: 0, depthWrite: false,
  }));
  const emberGlow = new THREE.Sprite(emberGlowMat);
  emberGlowMat.depthTest = false;
  emberGlow.renderOrder = 5;
  emberGlow.visible = false;
  scene.add(emberGlow);

  // ---- 煙（スプライトは同じテクスチャを使い回す） ----
  const smokeTex = keep(tex(makeSmoke(), true));
  const makeSmokePool = (n, depthTest, order) => {
    const arr = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.SpriteMaterial({
        map: smokeTex, color: 0xe6eaee, transparent: true, opacity: 0, depthWrite: false, depthTest, fog: false,
      });
      keep(m);
      const sp = new THREE.Sprite(m);
      sp.renderOrder = order;
      sp.visible = false;
      scene.add(sp);
      arr.push(sp);
    }
    return arr;
  };
  const puffs = makeSmokePool(SMOKE_N, false, 20);
  const thin = makeSmokePool(THIN_N, true, 6);

  // ライター上の座標をワールドへ
  const wheelWorld = new THREE.Vector3();
  const flameWorld = new THREE.Vector3();
  lighter.updateMatrixWorld(true);
  flameWorld.set(CHIM_X, FLAME_BASE_Y, 0).applyMatrix4(lighter.matrixWorld);
  flame.position.copy(flameWorld);
  glow.position.set(flameWorld.x, flameWorld.y + 0.012, flameWorld.z + 0.004);
  flameLight.position.set(flameWorld.x, flameWorld.y + 0.012, flameWorld.z + 0.006);
  wheelWorld.set(WHEEL_X, WHEEL_Y + 0.003, 0.002).applyMatrix4(lighter.matrixWorld);

  // ---- 大きさ・カメラ ----
  let cssW = 390;
  let cssH = 844;
  function layout() {
    const aspect = cssW / cssH;
    camera.aspect = aspect;
    camera.fov = FOV;
    const tanV = Math.tan((FOV * Math.PI) / 360);
    const dW = FIT_W / 0.8 / (2 * tanV * aspect); // まとまりが画面幅の約80%
    const usable = Math.max(0.3, (cssH - HINT_H) / cssH);
    const dH = 0.15 / (2 * tanV * 0.7 * usable);
    camBase.d = Math.max(dW, dH);
    // 縦の中心を高さの約50%に置く
    camera.setViewOffset(cssW, cssH, 0, 0, cssW, cssH);
    camera.updateProjectionMatrix();
  }
  const camBase = { d: 0.66 };

  function resize(w, h) {
    cssW = Math.max(1, w | 0);
    cssH = Math.max(1, h | 0);
    renderer.setSize(cssW, cssH, true);
    layout();
  }
  resize(container?.clientWidth || 390, container?.clientHeight || 844);

  // ---- 描画 ----
  const lidAngle = (t) => {
    if (t < 0) return 0;
    const u = clamp(t / 220, 0, 1);
    const c1 = 1.1;
    const c3 = c1 + 1;
    const e = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); // 最後に小さく跳ねる ease-out
    const open = LID_OPEN * e;
    if (t < 3430) return open;
    const w = clamp((t - 3430) / 90, 0, 1); // 3500 前後でパチンと閉じる
    return open * (1 - w * w * w);
  };

  // 一服の姿勢（カメラ前の座標で決める。x 右、y 上、-z 前）
  // 左下の口もとから右上へ斜めに伸び、先端の切り口がカメラに少し向く（切り口の楕円は軸の +z 成分で決まる）
  const TIP_POS = new THREE.Vector3(0.004, -0.004, -0.135); // 先端（灰の先）
  const TIPDIR = new THREE.Vector3(0.42, 0.86, 0.29).normalize();
  const CIG_SCALE = 0.8; // 口もとでは少し細く見せる（画面幅に対する太さを抑える）
  // ライターは直立。炎の根元は先端の右下（たばこの軸の右側）で、立ち上がった炎の上端が先端の下に触れる
  const FLAME_BASE = new THREE.Vector3(0.0142, -0.0206, -0.19);
  const qTmp = new THREE.Quaternion();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const qCam = new THREE.Quaternion();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const vMouth = new THREE.Vector3();
  const vTip = new THREE.Vector3();
  const vAxis = new THREE.Vector3();
  const vFlame = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const DOWN = new THREE.Vector3(0, -1, 0);
  const eul = new THREE.Euler();
  const LIGHTER_REST = new THREE.Vector3(LIGHTER_X, 0, LIGHTER_Z);
  const LIGHTER_REST_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.14, 0));
  const slotTop = new THREE.Vector3();
  const camLocal = (x, y, z, out) => out.set(x, y, z).applyMatrix4(camera.matrixWorld);

  function render(opts) {
    const o = opts || {};
    const igniting = o.phase === 'igniting' && typeof o.t === 'number';
    const t = igniting ? Math.max(0, o.t) : -1;
    const time = o.time || 0;
    const size = Number.isFinite(o.size) && o.size > 0 ? o.size : 14;
    const left = Number.isFinite(o.left) ? o.left : 0;
    setCigs(left, size);

    // カメラ（待機中はごくわずかに呼吸する）
    const br = Math.sin((time / 4000) * TAU);
    const br2 = Math.sin((time / 4000) * TAU + 1.3);
    const d = camBase.d;
    camera.position.set(TARGET.x + 0.0025 * br2, TARGET.y + Math.sin(ELEV) * d + 0.002 * br, TARGET.z + Math.cos(ELEV) * d);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
    qCam.copy(camera.quaternion);

    // 今の1本（減る前にあった位置 = 次に空く位置）
    let pulled = null;
    if (igniting && cigs.length) {
      const empty = cigs.length - clamp(Math.round(left), 0, cigs.length);
      const rank = clamp(empty - 1, 0, cigs.length - 1);
      pulled = cigs.find((m) => m.userData.rank === rank) || cigs[0];
      pulled.visible = t < 500;
    }

    // ---- 時間の流れの量 ----
    const push = smooth((t - 3600) / 800);                       // 一息吸うとき、わずかに寄る
    // 500〜780 箱のふたが後ろへ倒れる → 780〜1380 たばこが真上に抜ける → 1380〜2200 向きを変えて口もとへ
    const rise = easeIO((t - 780) / 600);                        // 箱から抜ける
    const fly = easeIO((t - 1380) / 820);                        // たばこが口もとへ
    const lfly = fly * (1 - easeIO((t - 3000) / 500));           // ライターが寄って、戻る
    const pull = Math.min(1, bell(t, 2340, 85) + bell(t, 2580, 85) + bell(t, 2820, 85)); // 吸い込み
    const ign = smooth((t - 2560) / 120);                        // 先端に火が移る
    const inhale = smooth((t - 3600) / 600) * (1 - smooth((t - 4400) / 700));
    const heatPre = 0.55 * pull + 0.12 * smooth((t - 2250) / 300);
    const heatIgn = 0.5 + 0.15 * smooth((t - 2700) / 300) + 0.5 * inhale + 0.25 * pull;
    const heat = t < 2200 ? 0 : clamp(heatPre * (1 - ign) + heatIgn * ign, 0, 1.25);
    const ashLen = t < 2560 ? 0 : 0.0004 * ign + 0.0024 * smooth((t - 3600) / 700);

    // ---- カメラ前のたばこの姿勢 ----
    vTip.copy(TIP_POS);
    vTip.z += 0.008 * push;
    vMouth.copy(vTip).addScaledVector(TIPDIR, -(CIG_L + ashLen));

    // ---- ライター ----
    hinge.rotation.z = -lidAngle(t);
    lidPivot.rotation.x = -(LID_WAIT + (LID_BACK - LID_WAIT) * easeOut((t - 500) / 280)); // t<500 は待機の角度
    const spin = t < 300 ? 0 : easeOut((t - 300) / 80);
    wheel.rotation.z = -0.4 + spin * 1.6 * Math.PI;

    // 口もとの姿勢（炎の根元を、先端の真下に合わせる）
    vA.copy(FLAME_BASE); // 炎の根元（カメラ座標）
    eul.set(0.03, -0.22, 0.03);
    qA.setFromEuler(eul);
    qB.copy(qCam).multiply(qA);
    vB.set(CHIM_X, FLAME_BASE_Y, 0).applyQuaternion(qB);
    camLocal(vA.x, vA.y, vA.z, vC);
    vC.sub(vB); // 口もとでのライターの位置
    if (lfly > 0.0001) {
      lighter.position.lerpVectors(LIGHTER_REST, vC, lfly);
      lighter.position.y += Math.sin(Math.PI * clamp(lfly, 0, 1)) * 0.02;
      lighter.quaternion.slerpQuaternions(LIGHTER_REST_Q, qB, lfly);
    } else {
      lighter.position.copy(LIGHTER_REST);
      lighter.quaternion.copy(LIGHTER_REST_Q);
    }
    lighter.updateMatrixWorld(true);
    flameWorld.set(CHIM_X, FLAME_BASE_Y, 0).applyMatrix4(lighter.matrixWorld);

    // 炎
    const u = t < 380 ? 0 : t >= 3500 ? 1 - clamp((t - 3500) / 40, 0, 1) : easeOut((t - 380) / 120);
    const ts = time / 1000;
    const hv = 1 + 0.06 * (Math.sin(time / 61) * 0.5 + Math.sin(time / 37 + 0.8) * 0.3 + Math.sin(time / 23 + 2) * 0.2);
    const near = lfly;
    flame.visible = u > 0.001;
    if (flame.visible) {
      flame.position.copy(flameWorld);
      flame.quaternion.copy(camera.quaternion);
      flame.rotateZ((0.25 + 0.2 * pull) * near); // 先端（左上）へ、吸うたびに最大 20° 傾く
      const stretch = 1 + 0.2 * pull * near;
      const ns = 1 - 0.25 * near; // 寄ったライターに見合う大きさ
      flame.scale.set((0.4 + 0.6 * u) * ns, u * hv * stretch * ns, 1);
      flameMat.uniforms.uTime.value = ts;
      flameMat.uniforms.uAmt.value = u;
    }
    const flick = 0.9 + 0.1 * (Math.sin(time / 53) * 0.5 + Math.sin(time / 31 + 1.1) * 0.3 + Math.sin(time / 17 + 2.3) * 0.2) + 0.04 * Math.sin(time / 130);
    flameLight.position.set(flameWorld.x, flameWorld.y + 0.012, flameWorld.z + 0.006);
    flameLight.position.addScaledVector(vAxis.set(0, 1, 0).applyQuaternion(qCam), 0.004 * near);
    flameLight.intensity = u * 0.022 * flick * (1 + 1.5 * near + 0.5 * pull * near);
    glow.position.set(flameWorld.x, flameWorld.y + 0.012, flameWorld.z + 0.004);
    glow.scale.setScalar(0.07 - 0.04 * near);
    glowMat.opacity = u * (0.3 - 0.2 * near) * flick;
    glow.visible = u > 0.001;
    campfire.intensity = 0.05 * (0.9 + 0.1 * Math.sin(time / 900) + 0.05 * Math.sin(time / 310 + 1));

    // 火花
    sparks.visible = t >= 300 && t < 1000;
    if (sparks.visible) {
      for (let i = 0; i < NSP; i++) {
        const delay = hash(i + 1) * 70;
        const life = 260 + hash(i + 20) * 280;
        const age = t - 300 - delay;
        if (age < 0 || age > life) {
          spCol[i * 3] = spCol[i * 3 + 1] = spCol[i * 3 + 2] = 0;
          continue;
        }
        const ang = ((-10 + hash(i + 40) * 150) * Math.PI) / 180;
        const sp = 0.12 + hash(i + 60) * 0.28;
        const vx = -Math.cos(ang) * sp * 0.9;
        const vy = Math.sin(ang) * sp * 0.8 + 0.05;
        const vz = (hash(i + 80) - 0.3) * 0.12;
        const a = age / 1000;
        spPos[i * 3] = wheelWorld.x + vx * a;
        spPos[i * 3 + 1] = wheelWorld.y + vy * a - 0.5 * 1.8 * a * a;
        spPos[i * 3 + 2] = wheelWorld.z + vz * a;
        const k = 1 - age / life;
        spCol[i * 3] = k;
        spCol[i * 3 + 1] = 0.72 * k;
        spCol[i * 3 + 2] = 0.3 * k * k;
      }
      spGeo.attributes.position.needsUpdate = true;
      spGeo.attributes.color.needsUpdate = true;
    }

    // ---- たばこ本体 ----
    hero.visible = t >= 500 && !!pulled;
    if (hero.visible) {
      // 箱の中の位置（口側の先端）
      box.updateMatrixWorld(true);
      slotTop.set(pulled.position.x, pulled.userData.top, pulled.position.z);
      box.localToWorld(slotTop);
      vA.copy(slotTop);
      vA.y += 0.11 * rise; // すっと浮き上がる
      qA.identity(); // 真上にまっすぐ抜ける（傾けない）
      // 口もとの姿勢
      camLocal(vMouth.x, vMouth.y, vMouth.z, vB);
      vAxis.copy(TIPDIR).transformDirection(camera.matrixWorld).normalize();
      qB.setFromUnitVectors(DOWN, vAxis);
      if (fly > 0) {
        // まず上へ、それから手前へ（横移動と向きの変化は後半に回す）
        const fh = smooth((fly - 0.3) / 0.7);
        hero.position.lerpVectors(vA, vB, fh);
        hero.position.y = vA.y + (vB.y - vA.y) * fly + Math.sin(Math.PI * fly) * 0.035;
        hero.quaternion.slerpQuaternions(qA, qB, fh);
      } else {
        hero.position.copy(vA);
        hero.quaternion.copy(qA);
      }
      hero.scale.set(1 - (1 - CIG_SCALE) * fly, 1, 1 - (1 - CIG_SCALE) * fly);
      hero.updateMatrixWorld(true);
      // 先端：ふだんは葉の断面、火がつくと灰と熾火
      ash.visible = ashLen > 0.0002;
      if (ash.visible) {
        ash.scale.set(1, ashLen, 1);
        ash.position.y = -CIG_L - ashLen / 2;
      }
      ring.visible = heat > 0.01;
      if (ring.visible) {
        ring.position.y = -CIG_L + 0.007 - 0.0005;
        ringMat.opacity = clamp(heat * 0.45, 0, 0.6);
      }
      ember.visible = heat > 0.01;
      if (ember.visible) {
        ember.position.y = -CIG_L - ashLen - 0.0001;
        emberMat.opacity = clamp(heat * 3, 0, 1);
        emberMat.emissiveIntensity = heat * 3.2;

      }
    }

    // 熾火の光と芯のにじみ
    if (hero.visible && heat > 0.01) {
      hero.updateMatrixWorld(true);
      vA.set(0, -CIG_L - ashLen, 0).applyMatrix4(hero.matrixWorld);
      vAxis.set(0, -1, 0).transformDirection(hero.matrixWorld).normalize();
      emberLight.position.copy(vA).addScaledVector(vAxis, 0.006);
      emberLight.intensity = heat * 0.0009;
      emberGlow.visible = true;
      emberGlow.position.copy(vA).addScaledVector(vAxis, 0.001);
      emberGlow.scale.setScalar(0.016 + 0.022 * heat);
      emberGlowMat.opacity = clamp(heat * 0.3, 0, 0.4);
    } else {
      emberLight.intensity = 0;
      emberGlow.visible = false;
    }

    // ---- 細い煙（火が移ってから、先端からゆらゆら立ちのぼる） ----
    for (let i = 0; i < THIN_N; i++) {
      const sp = thin[i];
      const age = (t - 2650 - i * 190) / 2800;
      if (!hero.visible || age < 0) { sp.visible = false; continue; }
      const k = age - Math.floor(age);
      const fadeAll = 1 - smooth((t - 5000) / 700);
      const a = k * 2.8;
      sp.visible = fadeAll > 0.01;
      vA.set(0, -CIG_L - ashLen, 0).applyMatrix4(hero.matrixWorld);
      const sway = Math.sin(a * 2.2 + i * 1.7) * 0.004 * k;
      vB.set(sway + (hash(i + 5) - 0.5) * 0.002, 0, 0).applyQuaternion(qCam);
      sp.position.set(vA.x + vB.x, vA.y + 0.032 * a + vB.y, vA.z + vB.z);
      sp.scale.setScalar(0.005 + 0.02 * k);
      sp.material.rotation = i + a * 0.4;
      sp.material.opacity = 0.2 * Math.sin(Math.PI * Math.min(1, k * 1.15)) * Math.min(1, heat * 2) * fadeAll;
    }

    // ---- 吐く煙（口もとから手前・上へ広がり、画面を覆う） ----
    for (let i = 0; i < SMOKE_N; i++) {
      const sp = puffs[i];
      const s0 = 4400 + hash(i + 100) * 650;
      const age = (t - s0) / 1000;
      if (!igniting || age < 0) { sp.visible = false; continue; }
      sp.visible = true;
      const h1 = hash(i + 200), h2 = hash(i + 300), h3 = hash(i + 400);
      const vz = 0.05 + 0.1 * h1;
      const x = (h2 - 0.5) * 0.008 + (h3 - 0.5) * 0.05 * age + Math.sin(age * 1.3 + i) * 0.006 * age;
      const y = -0.03 + 0.03 * age * (0.5 + h1) + (h2 - 0.5) * 0.004 + 0.012 * age * age;
      const z = -0.04 - vz * age - 0.03 * h3;
      camLocal(x, y, z, sp.position);
      sp.scale.setScalar(0.02 + age * (0.17 + 0.12 * h1) + 0.03 * h3);
      sp.material.rotation = h2 * TAU + age * (h1 - 0.5) * 1.2;
      sp.material.opacity = 0.13 * smooth(age / 0.35) * (1 - 0.3 * smooth((age - 2.2) / 1.2));
    }

    renderer.render(scene, camera);
  }

  function dispose() {
    for (const d of disposables) d.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
  }

  return { canvas, resize, render, dispose };
}
