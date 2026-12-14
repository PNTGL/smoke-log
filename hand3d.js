// 起動演出の手元画面（3D 刷新版）。three.js（r160、vendor/three/）で組む箱とオイルライター。
// 外部のモデル・画像は使わず、形はコード、模様は canvas テクスチャで生成する。単位はメートル。
// WebGL が作れなければ createHand3D は例外を投げる。
// 座標：y が上、+z がカメラ側（手前）、+x が右。板の上面が y=0。

import * as THREE from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';

// 一服の時間割（タップからのミリ秒）。app.js の効果音・画面遷移と同期する
export const TIMELINE = {
  total: 5800,
  skipTo: 4400,
  shortStart: 4300,
  at: { open: 0, strike: 300, pull: 780, burnLight: 2200, close: 3450, inhale: 3600, exhale: 4400 },
};

const HINT_H = 48; // 下端ヒント用の空き（CSS px）
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const easeOutBack = (u, s = 1.05) => {
  const x = clamp(u, 0, 1) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
};
const easeIO = (u) => {
  const x = clamp(u, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const smooth = (u) => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};
const bell = (t, c, w) => Math.exp(-(((t - c) / w) ** 2));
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

function makeTex(canvas, srgb, repeat, aniso = 4) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = aniso;
  return t;
}

// 燃焼ライン用の周期波形（左右の継ぎ目がつながる）
function burnWave(u) {
  const a = u * TAU;
  return (
    Math.sin(a * 3 + 0.4) * 0.42 +
    Math.sin(a * 7 + 1.9) * 0.30 +
    Math.sin(a * 13 + 3.1) * 0.18 +
    Math.sin(a * 21 + 0.8) * 0.10
  );
}

// ---- 寸法（メートル） ----
const BW = 0.055;
const BH = 0.088;  // 背面側の高さ
const BD = 0.022;
const BHF = 0.064; // 正面側の高さ
const PT = 0.0007; // 紙の厚み

const LW = 0.038;
const LH = 0.040;
const LD = 0.013;
const LID_H = 0.017;
const LID_T = 0.0012; // 蓋の金属壁の厚み
const LID_WAIT = (80 * Math.PI) / 180;
const LID_BACK = (160 * Math.PI) / 180;
const LID_OPEN = (165 * Math.PI) / 180;

const BOX_X = -0.04;
const LIGHTER_X = 0.013;
const LIGHTER_Z = 0.006;
const CHIM_X = -0.0042;
const CHIM_W = 0.0195;
const CHIM_H = 0.0162;
const CHIM_D = 0.0092;
const FLAME_BASE_Y = 0.0525;
const FLAME_H = 0.028;

const FIT_W = 0.1355;
const TARGET = new THREE.Vector3(-0.004, 0.043, 0.0);
const ELEV = (23 * Math.PI) / 180;
const FOV = 32;

const CIG_L = 0.083;
const CIG_R = 0.0039;
const CIG_FILTER = 0.025;
const CIG_SCALE = 0.8;
const SMOKE_N = 64; // 吐く煙
const THIN_N = 22;  // 細い副流煙
const NSP = 28;     // 火花ストリーク本数

// ---- テクスチャ生成 ----
// 木板：色・高さ（bump）・粗さ（rough）を木目と隙間に連動させて作る
function makeWoodSet() {
  const S = 512;
  const [cCol, gc] = canvasOf(S, S);
  const [cBmp, gb] = canvasOf(S, S);
  const [cRgh, gr] = canvasOf(S, S);
  const r = rng(11);
  const rows = 5;
  const ph = S / rows;
  gb.fillStyle = '#888888';
  gb.fillRect(0, 0, S, S);
  gr.fillStyle = '#c2c2c2'; // 基準粗さ 約 0.76
  gr.fillRect(0, 0, S, S);
  for (let i = 0; i < rows; i++) {
    const y0 = i * ph;
    const k = r();
    const baseR = 48 + k * 28;
    const baseG = 33 + k * 20;
    const baseB = 23 + k * 14;
    gc.fillStyle = `rgb(${baseR | 0},${baseG | 0},${baseB | 0})`;
    gc.fillRect(0, y0, S, ph);
    const plankRgh = 158 + Math.floor(r() * 44);
    gr.fillStyle = `rgb(${plankRgh},${plankRgh},${plankRgh})`;
    gr.fillRect(0, y0, S, ph);
    // 板ごとの横継ぎ目と色むら
    let x = 0;
    let firstDelta = null;
    while (x < S) {
      let w = 130 + r() * 260;
      let d = (r() - 0.5) * 24;
      if (firstDelta === null) firstDelta = d;
      if (x + w > S - 90) { w = S - x; d = firstDelta; }
      gc.fillStyle = d > 0 ? `rgba(148,106,66,${d / 160})` : `rgba(8,5,3,${-d / 68})`;
      gc.fillRect(x, y0, w, ph);
      const rv = clamp(plankRgh - Math.round(d * 0.9), 132, 224);
      gr.fillStyle = `rgba(${rv},${rv},${rv},0.55)`;
      gr.fillRect(x, y0, w, ph);
      if (x > 0) {
        gc.fillStyle = 'rgba(7,4,2,0.85)'; gc.fillRect(x, y0, 2, ph);
        gb.fillStyle = '#121212'; gb.fillRect(x, y0, 2, ph);
        gr.fillStyle = '#f8f8f8'; gr.fillRect(x, y0, 2, ph);
      }
      x += w;
    }
    // 周期を合わせたシームレスな木目
    for (let j = 0; j < 52; j++) {
      const yy = y0 + 3 + r() * (ph - 6);
      const a1 = 0.8 + r() * 2.4;
      const k1 = 1 + Math.floor(r() * 3);
      const p1 = r() * TAU;
      const dark = r() < 0.72;
      const lw = 0.5 + r() * 1.2;
      const trace = (ctx) => {
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let xx = 0; xx <= S; xx += 16) {
          const y = yy + a1 * Math.sin((TAU * k1 * xx) / S + p1) + 0.6 * Math.sin((TAU * 7 * xx) / S + j);
          if (xx === 0) ctx.moveTo(xx, y); else ctx.lineTo(xx, y);
        }
        ctx.stroke();
      };
      gc.strokeStyle = dark ? `rgba(14,8,4,${0.08 + r() * 0.22})` : `rgba(136,98,62,${0.05 + r() * 0.11})`;
      trace(gc);
      gb.strokeStyle = dark ? `rgba(38,38,38,${0.18 + r() * 0.26})` : `rgba(192,192,192,${0.08 + r() * 0.12})`;
      trace(gb);
      gr.strokeStyle = dark ? `rgba(232,232,232,${0.22 + r() * 0.25})` : `rgba(132,132,132,${0.18 + r() * 0.22})`;
      trace(gr);
    }
    // 板同士の溝
    gc.fillStyle = '#070503'; gc.fillRect(0, y0 - 1.5, S, 3.5);
    gc.fillStyle = 'rgba(150,112,74,0.12)'; gc.fillRect(0, y0 + 2, S, 1.5);
    gb.fillStyle = '#050505'; gb.fillRect(0, y0 - 1.5, S, 3.5);
    gr.fillStyle = '#ffffff'; gr.fillRect(0, y0 - 1.5, S, 3.5);
  }
  // 使い込んだ擦れと艶むら
  for (let i = 0; i < 28; i++) {
    const bx = r() * S; const by = r() * S; const br = 55 + r() * 130;
    const worn = r() < 0.45;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      const cx = bx + ox; const cy = by + oy;
      const g1 = gc.createRadialGradient(cx, cy, 0, cx, cy, br);
      g1.addColorStop(0, worn ? 'rgba(138,104,68,0.09)' : 'rgba(8,5,3,0.13)');
      g1.addColorStop(1, 'rgba(0,0,0,0)');
      gc.fillStyle = g1; gc.fillRect(cx - br, cy - br, br * 2, br * 2);
      const g2 = gr.createRadialGradient(cx, cy, 0, cx, cy, br);
      g2.addColorStop(0, worn ? 'rgba(118,118,118,0.34)' : 'rgba(242,242,242,0.22)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      gr.fillStyle = g2; gr.fillRect(cx - br, cy - br, br * 2, br * 2);
    }
  }
  return { cCol, cBmp, cRgh };
}

// 接地コンタクトシャドウ（木板の浮きを抑える柔らかい影）
function makeContactShadow() {
  const [c, g] = canvasOf(128, 128);
  const gr = g.createRadialGradient(64, 64, 14, 64, 64, 62);
  gr.addColorStop(0, 'rgba(0,0,0,0.72)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0.34)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return c;
}

// サテンブラッシュド金属のヘアライン（roughness / bump 兼用）
function makeHairline() {
  const [c, g] = canvasOf(256, 256);
  g.fillStyle = '#5a5a5a'; g.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let i = 0; i < 480; i++) {
    const v = 54 + Math.floor(r() * 72);
    g.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.45})`;
    g.fillRect(r() * 256, 0, 0.5 + r() * 1.1, 256);
  }
  // わずかな使い傷
  for (let i = 0; i < 18; i++) {
    const x = r() * 256; const y = r() * 256;
    const ang = (r() - 0.5) * 1.2; const len = 14 + r() * 44;
    g.strokeStyle = `rgba(148,148,148,${0.12 + r() * 0.16})`;
    g.lineWidth = 0.6; g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); g.stroke();
  }
  return c;
}

// 蓋の内側底面用 AO テクスチャ
function makeLidInnerAO() {
  const [c, g] = canvasOf(128, 64);
  const gr = g.createRadialGradient(64, 32, 6, 64, 32, 68);
  gr.addColorStop(0, '#3e4146'); gr.addColorStop(0.65, '#1c1e22'); gr.addColorStop(1, '#090a0c');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 64);
  return c;
}

// 風防（チムニー）：前後・側面で比率を合わせた真円穴と焼け色
function makeChimneyMaps(w, h, holes, radius) {
  const [cAlp, ga] = canvasOf(w, h);
  const [cCol, gc] = canvasOf(w, h);
  const metalGrad = gc.createLinearGradient(0, 0, 0, h);
  metalGrad.addColorStop(0, '#7c6a5a');    // 上端の熱焼け・煤
  metalGrad.addColorStop(0.24, '#b8b0a6');
  metalGrad.addColorStop(0.62, '#cfd4d8');
  metalGrad.addColorStop(1, '#9ca2a8');
  gc.fillStyle = metalGrad; gc.fillRect(0, 0, w, h);
  const r = rng(w * 7 + h);
  for (let i = 0; i < 140; i++) {
    const v = 160 + Math.floor(r() * 65);
    gc.fillStyle = `rgba(${v},${v},${v},0.12)`; gc.fillRect(r() * w, 0, 1, h);
  }
  gc.strokeStyle = 'rgba(20,22,26,0.45)'; gc.lineWidth = 4; gc.strokeRect(2, 2, w - 4, h - 4);
  ga.fillStyle = '#ffffff'; ga.fillRect(0, 0, w, h);
  for (const [hx, hy] of holes) {
    const x = hx * w; const y = hy * h;
    gc.strokeStyle = 'rgba(18,16,16,0.72)'; gc.lineWidth = 4;
    gc.beginPath(); gc.arc(x, y, radius + 1.4, 0, TAU); gc.stroke();
    gc.strokeStyle = 'rgba(255,255,255,0.28)'; gc.lineWidth = 1.5;
    gc.beginPath(); gc.arc(x + 0.8, y + 1.0, radius + 2.4, 0.2, Math.PI - 0.2); gc.stroke();
    ga.fillStyle = '#000000'; ga.beginPath(); ga.arc(x, y, radius, 0, TAU); ga.fill();
  }
  return { cCol, cAlp };
}

function makeWickTex() {
  const [c, g] = canvasOf(32, 128);
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#141210'); gr.addColorStop(0.28, '#2b2520');
  gr.addColorStop(0.55, '#8f8474'); gr.addColorStop(1, '#e6dfd0');
  g.fillStyle = gr; g.fillRect(0, 0, 32, 128);
  g.strokeStyle = 'rgba(180,140,80,0.35)'; g.lineWidth = 2;
  for (let y = 16; y < 128; y += 20) { g.beginPath(); g.moveTo(0, y); g.lineTo(32, y + 10); g.stroke(); }
  return c;
}

function makeKnurl() {
  const [c, g] = canvasOf(256, 32);
  g.fillStyle = '#181818'; g.fillRect(0, 0, 256, 32);
  g.strokeStyle = '#f2f2f2'; g.lineWidth = 2.6;
  for (let i = -4; i < 46; i++) {
    const x = i * 6.0; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 10, 32); g.stroke();
  }
  return c;
}

function makePaperGrain() {
  const [c, g] = canvasOf(256, 256);
  g.fillStyle = '#808080'; g.fillRect(0, 0, 256, 256);
  const r = rng(3);
  for (let i = 0; i < 4200; i++) {
    const v = 96 + Math.floor(r() * 64);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 1.5, 1 + r() * 1.5);
  }
  return c;
}

// 箱内側のエンボス銀紙テクスチャ（下ほど暗く落とす）
function makeFoilTex() {
  const [c, g] = canvasOf(128, 128);
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#dde1e4'); gr.addColorStop(0.35, '#a8aeb4'); gr.addColorStop(1, '#32363a');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  for (let y = 2; y < 128; y += 4) {
    for (let x = 2 + (y % 8 === 0 ? 2 : 0); x < 128; x += 4) {
      g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x, y, 1, 1);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + 1, y + 1, 1, 1);
    }
  }
  return c;
}

// 箱内側の白い紙壁（下側を暗くして空きスロットの奥行きを出す）
function makeInnerPaperTex() {
  const [c, g] = canvasOf(64, 128);
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#f2eee6'); gr.addColorStop(0.28, '#d4cfc5');
  gr.addColorStop(0.68, '#7d7a74'); gr.addColorStop(1, '#383634');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 128);
  return c;
}

// ターコイズ紙面の共通ベース（二重陰影を避けるため紙目と縁の極細摩耗のみ）
function fillTurquoisePaper(g, W, H, seed) {
  g.fillStyle = '#08A2D3'; g.fillRect(0, 0, W, H);
  const r = rng(seed);
  const count = Math.round((W * H) / 480);
  for (let i = 0; i < count; i++) {
    const light = r() < 0.5;
    g.fillStyle = light ? 'rgba(255,255,255,0.035)' : 'rgba(0,28,44,0.045)';
    g.fillRect(r() * W, r() * H, 1 + r() * 2.5, 1 + r() * 2.5);
  }
  const ew = Math.max(2, Math.round(Math.min(W, H) * 0.008));
  g.strokeStyle = 'rgba(218,244,252,0.22)'; g.lineWidth = ew;
  g.strokeRect(ew * 0.5, ew * 0.5, W - ew, H - ew);
}

// アーチ状の文字描画
function drawArcText(g, text, cx, cy, radius, font, tracking, scaleX = 1) {
  g.save(); g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  const widths = [...text].map((ch) => g.measureText(ch).width * scaleX);
  const total = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, text.length - 1);
  let cursor = -total / 2;
  for (let i = 0; i < text.length; i++) {
    const w = widths[i];
    const angle = (cursor + w / 2) / radius;
    g.save(); g.translate(cx, cy + radius); g.rotate(angle); g.translate(0, -radius);
    g.scale(scaleX, 1); g.fillText(text[i], 0, 0); g.restore();
    cursor += w + tracking;
  }
  g.restore();
}

// 階段状の翼を持つサンダーバード模様（左右対称・原点中心）
function drawThunderbird(g, cx, cy, scale, color, cutColor) {
  g.save(); g.translate(cx, cy); g.scale(scale, scale); g.fillStyle = color;
  for (const sx of [-1, 1]) {
    g.save(); g.scale(sx, 1); g.beginPath();
    g.moveTo(8, -10); g.lineTo(86, -24); g.lineTo(100, -14); g.lineTo(82, -10);
    g.lineTo(82, -3); g.lineTo(66, -3); g.lineTo(66, 5); g.lineTo(50, 5);
    g.lineTo(50, 13); g.lineTo(34, 13); g.lineTo(34, 19); g.lineTo(18, 19); g.lineTo(8, 11);
    g.closePath(); g.fill();
    g.fillStyle = cutColor; g.fillRect(24, -7, 46, 3.2); g.fillStyle = color; g.restore();
  }
  g.beginPath();
  g.moveTo(-11, -13); g.lineTo(11, -13); g.lineTo(14, 15); g.lineTo(25, 32);
  g.lineTo(-25, 32); g.lineTo(-14, 15); g.closePath(); g.fill();
  g.beginPath();
  g.moveTo(-6, -13); g.lineTo(-6, -27); g.lineTo(-19, -23); g.lineTo(-7, -19);
  g.lineTo(-6, -29); g.lineTo(7, -29); g.lineTo(7, -13); g.closePath(); g.fill();
  g.fillStyle = cutColor; g.beginPath();
  g.moveTo(0, -5); g.lineTo(7, 5); g.lineTo(0, 12); g.lineTo(-7, 5); g.closePath(); g.fill();
  for (const tx of [-12, -4, 4, 12]) g.fillRect(tx - 1.2, 20, 2.4, 13);
  g.restore();
}

// 1枚の羽根（原点＝根元、+x 方向へ伸びる）
function drawEagleFeather(g, len, wid, curve, ink, light) {
  const tipStart = len * 0.66;
  const shape = () => {
    g.beginPath(); g.moveTo(0, -wid * 0.28);
    g.quadraticCurveTo(len * 0.48, -wid * 0.58 + curve * 0.5, len, curve);
    g.quadraticCurveTo(len * 0.48, wid * 0.58 + curve * 0.5, 0, wid * 0.28);
    g.closePath();
  };
  g.save(); shape(); g.fillStyle = light; g.fill();
  g.save(); g.clip(); g.fillStyle = ink; g.fillRect(-2, -wid, len * 0.16, wid * 2);
  g.beginPath(); g.moveTo(0, wid * 0.04);
  g.quadraticCurveTo(len * 0.5, wid * 0.22 + curve * 0.5, len, curve);
  g.lineTo(len, wid + Math.abs(curve)); g.lineTo(0, wid + Math.abs(curve)); g.closePath();
  g.fillStyle = ink; g.fill();
  g.beginPath(); g.moveTo(tipStart, -wid);
  g.quadraticCurveTo(tipStart + 4, curve, tipStart - 3, wid + Math.abs(curve));
  g.lineTo(len + 4, wid + Math.abs(curve)); g.lineTo(len + 4, -wid); g.closePath(); g.fill();
  g.strokeStyle = ink; g.lineWidth = Math.max(0.9, wid * 0.11);
  g.beginPath(); g.moveTo(0, 0);
  g.quadraticCurveTo(len * 0.5, curve * 0.45, len * 0.92, curve); g.stroke();
  g.restore();
  shape(); g.strokeStyle = ink; g.lineWidth = Math.max(1.2, wid * 0.15);
  g.lineJoin = 'round'; g.stroke(); g.restore();
}

// 箱の正面アート（アメリカンスピリット ターコイズ調・全面構成）
function makeFrontTexture() {
  const W = 1024;
  const H = Math.round((W * BHF) / BW);
  const [c, g] = canvasOf(W, H);
  const INK = '#121518';
  const CREAM = '#F3ECDC';
  const TURQ = '#08A2D3';
  const RED_TOP = '#E24127';
  const RED_BOT = '#C72B1B';
  fillTurquoisePaper(g, W, H, 101);
  const pad = 32;
  g.strokeStyle = INK; g.lineWidth = 4;
  g.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
  g.strokeStyle = 'rgba(243,236,220,0.52)'; g.lineWidth = 2;
  g.strokeRect(pad + 9, pad + 9, W - (pad + 9) * 2, H - (pad + 9) * 2);
  g.fillStyle = INK;
  for (const [kx, ky] of [[pad + 9, pad + 9], [W - pad - 9, pad + 9], [pad + 9, H - pad - 9], [W - pad - 9, H - pad - 9]]) {
    g.beginPath(); g.moveTo(kx, ky - 7); g.lineTo(kx + 7, ky);
    g.lineTo(kx, ky + 7); g.lineTo(kx - 7, ky); g.closePath(); g.fill();
  }
  const fontBase = '"Arial Black", "Helvetica Neue", "Noto Sans JP", sans-serif';
  g.fillStyle = 'rgba(130,224,248,0.45)';
  drawArcText(g, 'NATURAL', W * 0.5, 84, W * 1.45, `900 46px ${fontBase}`, 11, 1.0);
  g.fillStyle = INK;
  drawArcText(g, 'NATURAL', W * 0.5, 81, W * 1.45, `900 46px ${fontBase}`, 11, 1.0);
  g.fillStyle = 'rgba(130,224,248,0.45)';
  drawArcText(g, 'AMERICAN SPIRIT', W * 0.5, 155, W * 1.38, `900 78px ${fontBase}`, 3, 0.80);
  g.fillStyle = INK;
  drawArcText(g, 'AMERICAN SPIRIT', W * 0.5, 151, W * 1.38, `900 78px ${fontBase}`, 3, 0.80);
  g.fillStyle = INK;
  g.fillRect(W * 0.14, 200, W * 0.31, 3);
  g.fillRect(W * 0.55, 200, W * 0.31, 3);
  g.fillStyle = RED_TOP; g.beginPath();
  g.moveTo(W * 0.5, 192); g.lineTo(W * 0.5 + 11, 201.5);
  g.lineTo(W * 0.5, 211); g.lineTo(W * 0.5 - 11, 201.5); g.closePath(); g.fill();
  g.strokeStyle = INK; g.lineWidth = 2; g.stroke();
  const cx = W * 0.50;
  const cy = H * 0.458;
  const sr = W * 0.282;
  const u = sr / 100;
  g.beginPath(); g.arc(cx, cy, sr + 10, 0, TAU);
  g.strokeStyle = CREAM; g.lineWidth = 2.5; g.stroke();
  g.beginPath(); g.arc(cx, cy, sr + 14, 0, TAU);
  g.strokeStyle = INK; g.lineWidth = 3.5; g.stroke();
  const sunGrad = g.createRadialGradient(cx - sr * 0.18, cy - sr * 0.22, sr * 0.08, cx, cy, sr);
  sunGrad.addColorStop(0, '#EA4C2F'); sunGrad.addColorStop(0.62, RED_TOP); sunGrad.addColorStop(1, RED_BOT);
  g.beginPath(); g.arc(cx, cy, sr, 0, TAU); g.fillStyle = sunGrad; g.fill();
  g.save(); g.translate(cx, cy); g.scale(u, u);
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const ang = lerp(-126, 16, t) * (Math.PI / 180);
    const bx = 5 + Math.cos(ang) * 35;
    const by = -5 + Math.sin(ang) * 32;
    const len = 56 + Math.sin(t * Math.PI) * 16;
    g.save(); g.translate(bx, by); g.rotate(ang);
    drawEagleFeather(g, len, 10.5, 4.0, INK, '#D7CDB8'); g.restore();
  }
  g.restore();
  g.save(); g.beginPath(); g.arc(cx, cy, sr - 1, 0, TAU); g.clip();
  g.translate(cx, cy); g.scale(u, u);
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const bx = lerp(24, 42, t); const by = lerp(10, 82, t);
    const ang = lerp(20, 44, t) * (Math.PI / 180);
    const len = lerp(60, 46, t);
    g.save(); g.translate(bx, by); g.rotate(ang);
    drawEagleFeather(g, len, 12.0, 5.2, INK, CREAM); g.restore();
  }
  for (let i = 10; i < 15; i++) {
    const t = i / 14;
    const ang = lerp(-132, 22, t) * (Math.PI / 180);
    const bx = 2 + Math.cos(ang) * 32; const by = -2 + Math.sin(ang) * 29;
    const len = 54 + Math.sin(t * Math.PI) * 18;
    g.save(); g.translate(bx, by); g.rotate(ang);
    drawEagleFeather(g, len, 12.2, 4.6, INK, CREAM); g.restore();
  }
  g.fillStyle = INK; g.beginPath();
  g.moveTo(-24, -27); g.lineTo(-32, -16);
  g.quadraticCurveTo(-38, -11, -36, -8); g.lineTo(-31, -3); g.lineTo(-46.5, 13.5);
  g.quadraticCurveTo(-48, 17, -43.5, 18.2); g.lineTo(-34.5, 19.2); g.lineTo(-35.2, 21.8);
  g.quadraticCurveTo(-39.5, 23.6, -37.5, 25.5); g.lineTo(-30.5, 26.8);
  g.quadraticCurveTo(-38, 28.4, -36.5, 30.8); g.lineTo(-32, 33.8);
  g.quadraticCurveTo(-37.5, 38.5, -34.5, 42.8);
  g.quadraticCurveTo(-28, 46.5, -13, 45.2);
  g.quadraticCurveTo(-15, 62, -13, 76);
  g.lineTo(-36, 92); g.lineTo(-36, 108); g.lineTo(54, 108);
  g.lineTo(44, 72); g.lineTo(32, 12);
  g.quadraticCurveTo(26, -16, 10, -28); g.closePath(); g.fill();
  g.fillStyle = CREAM; g.beginPath();
  g.moveTo(-31.5, -6.5); g.lineTo(-20.5, -5.8); g.lineTo(-22.5, -3.5); g.lineTo(-29.5, -3.8);
  g.closePath(); g.fill();
  g.fillStyle = INK; g.fillRect(-28.5, -5.4, 3.6, 2.0);
  g.fillStyle = RED_TOP; g.beginPath();
  g.moveTo(-31, 9); g.lineTo(-14, 14); g.lineTo(-18, 19.5); g.lineTo(-28, 13.5);
  g.closePath(); g.fill();
  g.strokeStyle = RED_TOP; g.lineWidth = 2.0; g.lineCap = 'round'; g.beginPath();
  g.moveTo(-29, 21.5); g.quadraticCurveTo(-22, 26, -24, 34);
  g.moveTo(-28, 40.5); g.quadraticCurveTo(-18, 41.5, -10, 38);
  g.moveTo(-7, 50); g.quadraticCurveTo(-8, 66, -1, 84); g.stroke();
  g.fillStyle = CREAM;
  for (let i = 0; i < 3; i++) {
    const ox = -1 + i * 7.2; g.beginPath(); g.moveTo(ox, -6);
    g.quadraticCurveTo(ox + 6, 26, ox + 1.5, 62); g.lineTo(ox - 1.2, 62);
    g.quadraticCurveTo(ox + 3.2, 26, ox - 2.6, -6); g.closePath(); g.fill();
  }
  g.fillStyle = RED_TOP; g.fillRect(-6, 48, 22, 4.2); g.fillRect(-6, 56, 21, 3.6);
  g.restore();
  g.beginPath(); g.arc(cx, cy, sr, 0, TAU);
  g.strokeStyle = INK; g.lineWidth = 7; g.stroke();
  g.save(); g.translate(cx, cy); g.scale(u, u);
  for (let i = 0; i < 11; i++) {
    const t = i / 14;
    const ang = lerp(-132, 22, t) * (Math.PI / 180);
    const bx = 2 + Math.cos(ang) * 32; const by = -2 + Math.sin(ang) * 29;
    const len = 54 + Math.sin(t * Math.PI) * 20;
    g.save(); g.translate(bx, by); g.rotate(ang);
    drawEagleFeather(g, len, 12.2, 4.4, INK, CREAM); g.restore();
  }
  g.save(); g.translate(-7, -21); g.rotate(0.24);
  g.fillStyle = INK; g.fillRect(-26, -6.5, 52, 13);
  g.fillStyle = CREAM; g.fillRect(-24, -4.4, 48, 8.8);
  g.fillStyle = INK;
  for (let i = -2; i <= 2; i++) {
    const dx = i * 9.6; g.beginPath(); g.moveTo(dx, -4.2);
    g.lineTo(dx + 4.4, 0); g.lineTo(dx, 4.2); g.lineTo(dx - 4.4, 0); g.closePath(); g.fill();
  }
  g.restore();
  g.save(); g.translate(14, -14); g.fillStyle = INK; g.beginPath();
  g.moveTo(-4, 6); g.lineTo(4, 6); g.lineTo(9, 46); g.lineTo(2, 41); g.lineTo(-2, 48);
  g.closePath(); g.fill();
  g.strokeStyle = CREAM; g.lineWidth = 1.6; g.beginPath();
  g.moveTo(0, 10); g.lineTo(2, 40); g.stroke();
  g.fillStyle = INK; g.beginPath(); g.arc(0, 0, 10.5, 0, TAU); g.fill();
  g.fillStyle = CREAM; g.beginPath(); g.arc(0, 0, 7.2, 0, TAU); g.fill();
  g.fillStyle = RED_TOP; g.beginPath(); g.arc(0, 0, 4.2, 0, TAU); g.fill();
  g.restore();
  g.save();
  g.strokeStyle = INK; g.lineWidth = 5.4; g.lineCap = 'round'; g.beginPath();
  g.moveTo(-32, 26.8); g.lineTo(-101, 61); g.stroke();
  g.strokeStyle = CREAM; g.lineWidth = 1.4; g.beginPath();
  g.moveTo(-35, 26.8); g.lineTo(-96, 57); g.stroke();
  g.save(); g.translate(-91, 56); g.rotate(-0.1); g.fillStyle = INK; g.beginPath();
  g.moveTo(-6, 1); g.lineTo(-7.5, -17); g.lineTo(7.5, -17); g.lineTo(5.5, 1);
  g.closePath(); g.fill();
  g.fillStyle = CREAM; g.fillRect(-5.2, -14.2, 10.4, 2.4); g.restore();
  g.strokeStyle = CREAM; g.lineWidth = 2.0; g.beginPath();
  g.moveTo(-88, 36); g.bezierCurveTo(-96, 20, -76, 10, -87, -8); g.stroke();
  g.strokeStyle = INK; g.lineWidth = 1.1; g.beginPath();
  g.moveTo(-85.5, 35); g.bezierCurveTo(-92, 20, -74, 10, -84, -8); g.stroke();
  for (const [fx, fy, fl, ang] of [[-60, 41, 28, 1.72], [-73, 47.5, 24, 1.84]]) {
    g.save(); g.translate(fx, fy); g.rotate(ang);
    drawEagleFeather(g, fl, 7.6, 2.2, INK, CREAM); g.restore();
  }
  g.restore(); g.restore();
  drawThunderbird(g, W * 0.5, 908, 1.85, INK, TURQ);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = INK;
  g.save(); g.translate(W * 0.5, 998); g.scale(0.92, 1);
  g.font = `900 54px ${fontBase}`; g.fillText('ORGANIC LEAF', 0, 0); g.restore();
  g.fillStyle = INK;
  g.fillRect(W * 0.14, 1036, W * 0.32, 2.8);
  g.fillRect(W * 0.54, 1036, W * 0.32, 2.8);
  g.fillStyle = RED_TOP; g.beginPath();
  g.moveTo(W * 0.5, 1029); g.lineTo(W * 0.5 + 8, 1037.4);
  g.lineTo(W * 0.5, 1045.8); g.lineTo(W * 0.5 - 8, 1037.4); g.closePath(); g.fill();
  drawArcText(g, 'TURQUOISE', W * 0.5, 1084, W * 99, `800 44px ${fontBase}`, 10, 0.94);
  g.fillStyle = 'rgba(18,21,24,0.88)';
  drawArcText(g, '100% ORGANIC TOBACCO  •  14', W * 0.5, 1134, W * 99, `700 20px ${fontBase}`, 3, 0.95);
  g.fillStyle = 'rgba(235,248,255,0.28)'; g.fillRect(0, 0, W, 5);
  return c;
}

// 蓋正面のターコイズテクスチャ
function makeLidFrontTexture() {
  const W = 512;
  const H = Math.round((W * (BH - BHF)) / BW);
  const [c, g] = canvasOf(W, H);
  fillTurquoisePaper(g, W, H, 107);
  g.strokeStyle = '#121518'; g.lineWidth = 3; g.strokeRect(18, 18, W - 36, H - 36);
  drawThunderbird(g, W * 0.5, H * 0.5, 1.05, '#121518', '#08A2D3');
  return c;
}

// 箱側面のテクスチャ（斜めカット下の矩形域に縦組みで収める）
function makeSideTexture(seed) {
  const W = 256; const H = 1024;
  const [c, g] = canvasOf(W, H);
  fillTurquoisePaper(g, W, H, seed);
  const yTop = Math.round(H * (1 - BHF / BH)) + 44;
  const yBot = H - 34; const pad = 28;
  g.strokeStyle = '#121518'; g.lineWidth = 3;
  g.strokeRect(pad, yTop, W - pad * 2, yBot - yTop);
  g.strokeStyle = 'rgba(243,236,220,0.45)'; g.lineWidth = 1.5;
  g.strokeRect(pad + 8, yTop + 8, W - (pad + 8) * 2, yBot - yTop - 16);
  g.save(); g.translate(W * 0.5, (yTop + yBot) * 0.5); g.rotate(-Math.PI / 2);
  g.fillStyle = '#121518'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '800 32px "Arial Black", "Helvetica Neue", sans-serif';
  g.fillText('TURQUOISE', 0, -16);
  g.font = '700 18px "Arial Black", "Helvetica Neue", sans-serif';
  g.fillStyle = 'rgba(18,21,24,0.82)';
  g.fillText('ORGANIC LEAF  •  14', 0, 20);
  g.restore();
  return c;
}

function makeDot() {
  const [c, g] = canvasOf(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.28, 'rgba(255,255,255,0.55)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return c;
}

// フィルター断面（アセテート繊維とコルク巻紙の外輪）
function makeFilterEnd() {
  const [c, g] = canvasOf(128, 128);
  g.fillStyle = '#d9a060'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#f2ede2'; g.beginPath(); g.arc(64, 64, 55, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(176,160,134,0.75)'; g.lineWidth = 2;
  g.beginPath(); g.arc(64, 64, 55, 0, TAU); g.stroke();
  const r = rng(21);
  for (let i = 0; i < 280; i++) {
    const a = r() * TAU; const d = Math.sqrt(r()) * 52;
    g.fillStyle = r() < 0.6 ? 'rgba(198,188,168,0.55)' : 'rgba(255,255,250,0.7)';
    g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 0.8 + r() * 1.5, 0, TAU); g.fill();
  }
  return c;
}

function makeBoxCigSide(corkFrac) {
  const [c, g] = canvasOf(64, 256);
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 64, 256);
  const h = Math.round(256 * corkFrac);
  g.fillStyle = '#dca765'; g.fillRect(0, 0, 64, h);
  const r = rng(29);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(130,78,34,0.22)' : 'rgba(252,216,154,0.22)';
    g.fillRect(r() * 64, r() * h, 1 + r() * 2, 1 + r() * 2);
  }
  g.fillStyle = '#c8a65a'; g.fillRect(0, h - 2, 64, 2);
  g.fillStyle = 'rgba(120,80,40,0.3)'; g.fillRect(0, h, 64, 1.5);
  return c;
}

// 巻紙テクスチャ（1枚生成して色・バンプ両方に使い回す。極薄の横しま入り）
function makeCigPaper() {
  const [c, g] = canvasOf(512, 512);
  g.fillStyle = '#f5f2eb'; g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 5) {
    g.fillStyle = 'rgba(182,176,164,0.24)'; g.fillRect(0, y, 512, 1.4);
    g.fillStyle = 'rgba(255,255,252,0.28)'; g.fillRect(0, y + 1.5, 512, 1);
  }
  const r = rng(31);
  for (let i = 0; i < 4200; i++) {
    const v = 212 + Math.floor(r() * 38);
    g.fillStyle = `rgba(${v},${v - 2},${v - 7},0.32)`;
    g.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 3);
  }
  g.fillStyle = 'rgba(186,180,166,0.55)'; g.fillRect(0, 0, 3, 512);
  return c;
}

function makeCigCorkSide() {
  const [c, g] = canvasOf(512, 256);
  g.fillStyle = '#dca765'; g.fillRect(0, 0, 512, 256);
  const r = rng(41);
  for (let i = 0; i < 1400; i++) {
    const x = r() * 512; const y = r() * 256; const a = 1 + r() * 2.5;
    g.fillStyle = r() < 0.58 ? `rgba(122,70,28,${0.24 + r() * 0.36})` : `rgba(250,214,150,${0.24 + r() * 0.36})`;
    g.beginPath(); g.ellipse(x, y, a * 1.35, a, r() * 3, 0, TAU); g.fill();
  }
  g.fillStyle = '#c8a352'; g.fillRect(0, 248, 512, 5);
  g.fillStyle = 'rgba(255,255,255,0.32)'; g.fillRect(0, 246, 512, 2);
  return c;
}

function makeTobacco() {
  const [c, g] = canvasOf(256, 256);
  g.fillStyle = '#472a13'; g.fillRect(0, 0, 256, 256);
  const r = rng(51);
  for (let i = 0; i < 900; i++) {
    const k = r();
    g.strokeStyle = k < 0.52
      ? `rgba(${112 + r() * 42},${68 + r() * 30},28,0.82)`
      : `rgba(${38 + r() * 18},${20 + r() * 10},9,0.82)`;
    g.lineWidth = 1 + r() * 2;
    const x = r() * 256; const y = r() * 256;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + (r() - 0.5) * 22, y + (r() - 0.5) * 22); g.stroke();
  }
  return c;
}

function makeAshTex() {
  const [c, g] = canvasOf(256, 64);
  g.fillStyle = '#a4a4a0'; g.fillRect(0, 0, 256, 64);
  const r = rng(61);
  for (let y = 0; y < 64; y += 6) {
    g.fillStyle = `rgba(62,60,58,${0.18 + r() * 0.25})`;
    g.fillRect(0, y, 256, 1 + r() * 1.5);
  }
  for (let i = 0; i < 900; i++) {
    const v = 72 + Math.floor(r() * 145);
    g.fillStyle = `rgba(${v},${v},${v - 3},0.65)`;
    g.fillRect(r() * 256, r() * 64, 1 + r() * 3, 1 + r() * 2.5);
  }
  return c;
}

// ギザギザな焦げ茶〜黒炭の燃焼ライン（下端が灰側、上端が白い巻紙側）
function makeCharBandTex() {
  const W = 256; const H = 64;
  const [c, g] = canvasOf(W, H);
  for (let x = 0; x < W; x++) {
    const line = H * 0.52 + burnWave(x / W) * 9.5;
    const gr = g.createLinearGradient(0, line - 18, 0, line + 12);
    gr.addColorStop(0, 'rgba(165,112,56,0)');
    gr.addColorStop(0.38, 'rgba(148,92,40,0.48)');
    gr.addColorStop(0.68, 'rgba(56,28,12,0.92)');
    gr.addColorStop(0.86, 'rgba(18,12,9,1)');
    gr.addColorStop(1, 'rgba(14,10,8,1)');
    g.fillStyle = gr; g.fillRect(x, 0, 1, H);
  }
  return c;
}

// 吸気時に巻紙が赤く透けるギザギザ輪のアルファ
function makeRingAlpha() {
  const W = 256; const H = 64;
  const [c, g] = canvasOf(W, H);
  for (let x = 0; x < W; x++) {
    const line = H * 0.86 + burnWave(x / W) * 5.0;
    const gr = g.createLinearGradient(0, line - 44, 0, H);
    gr.addColorStop(0, '#000000'); gr.addColorStop(0.55, '#424242');
    gr.addColorStop(0.88, '#e8e8e8'); gr.addColorStop(1, '#ffffff');
    g.fillStyle = gr; g.fillRect(x, 0, 1, H);
  }
  return c;
}

// 複数パターンの煙スプライト（単調なスタンプ感を消す）
function makeSmokeVariant(seed) {
  const S = 256;
  const [c, g] = canvasOf(S, S);
  const r = rng(seed);
  const blobs = 40;
  for (let i = 0; i < blobs; i++) {
    const a = r() * TAU;
    const d = Math.pow(r(), 0.62) * S * 0.28;
    const x = S * 0.5 + Math.cos(a) * d * (0.85 + (seed % 3) * 0.14);
    const y = S * 0.5 + Math.sin(a) * d;
    const rad = S * (0.10 + r() * 0.17);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    const k = 0.08 + r() * 0.14;
    gr.addColorStop(0, `rgba(255,255,255,${k})`);
    gr.addColorStop(0.6, `rgba(248,250,252,${k * 0.42})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 5; i++) {
    const a = r() * TAU;
    const d = S * (0.08 + r() * 0.16);
    const x = S * 0.5 + Math.cos(a) * d;
    const y = S * 0.5 + Math.sin(a) * d;
    const rad = S * (0.08 + r() * 0.10);
    const hole = g.createRadialGradient(x, y, 0, x, y, rad);
    hole.addColorStop(0, 'rgba(0,0,0,0.28)');
    hole.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = hole; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.globalCompositeOperation = 'destination-in';
  const m = g.createRadialGradient(S * 0.5, S * 0.5, 0, S * 0.5, S * 0.5, S * 0.5);
  m.addColorStop(0, 'rgba(0,0,0,1)');
  m.addColorStop(0.54, 'rgba(0,0,0,0.78)');
  m.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = m; g.fillRect(0, 0, S, S);
  return c;
}

// 月光の青白さと左奥の焚き火の暖色に寄せた夜用環境マップ
function buildNightEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b111b);
  const tmp = [];
  const panel = (colorHex, intensity, pos, scale, look) => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, toneMapped: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(scale[0], scale[1], 1);
    m.lookAt(look[0], look[1], look[2]);
    envScene.add(m); tmp.push(geo, mat);
  };
  panel(0x284068, 1.4, [0, 8, 0], [18, 18], [0, 0, 0]);
  panel(0xa6c6ff, 4.4, [5.5, 7.2, 5.2], [5.5, 7.0], [0, 0, 0]);
  panel(0xddeaff, 6.2, [2.4, 5.0, 8.5], [1.3, 9.5], [0, 0, 0]);
  panel(0xff8438, 3.8, [-6.8, 2.8, -5.2], [5.2, 4.4], [0, 0, 0]);
  panel(0xffa960, 2.4, [-8.0, 2.2, 2.2], [1.6, 7.5], [0, 0, 0]);
  panel(0x140d08, 0.7, [0, -6, 0], [22, 22], [0, 0, 0]);
  const rt = pmrem.fromScene(envScene, 0.035);
  for (const d of tmp) d.dispose();
  pmrem.dispose();
  return rt;
}

// 側面などの輪郭（z, y の多角形）を x 方向に厚み thk で押し出す
function extrudeProfile(pts, thk, uvSpec = null) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thk, bevelEnabled: false });
  g.translate(0, 0, -thk / 2);
  g.rotateY(-Math.PI / 2);
  if (uvSpec) {
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); const y = pos.getY(i);
      const uRaw = (z + uvSpec.d * 0.5) / uvSpec.d;
      uv.setXY(i, uvSpec.flipU ? 1 - uRaw : uRaw, y / uvSpec.h);
    }
    uv.needsUpdate = true;
  }
  return g;
}

export async function createHand3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const disposables = [];
  const keep = (o) => { if (o) disposables.push(o); return o; };
  const addMesh = (parent, geo, mat, x, y, z, cast = true, receive = true) => {
    const m = new THREE.Mesh(keep(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = cast; m.receiveShadow = receive;
    parent.add(m);
    return m;
  };
  const BG = 0x0a0e12;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 0.58, 1.18);
  const camera = new THREE.PerspectiveCamera(FOV, 0.5, 0.005, 2);
  const envRT = keep(buildNightEnv(renderer));
  scene.environment = envRT.texture;

  // ---- 光 ----
  const hemi = new THREE.HemisphereLight(0x6b88b8, 0x24170f, 0.42);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xb2c9ff, 2.35);
  moon.position.set(0.20, 0.34, 0.16);
  moon.target.position.set(0, 0.03, 0);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  const sc = moon.shadow.camera;
  sc.left = -0.14; sc.right = 0.14; sc.top = 0.14; sc.bottom = -0.14;
  sc.near = 0.1; sc.far = 0.8;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.0005;
  scene.add(moon, moon.target);
  const campfire = new THREE.PointLight(0xff8438, 0.08, 0.9, 2);
  campfire.position.set(-0.30, 0.11, -0.26);
  scene.add(campfire);
  const flameLight = new THREE.PointLight(0xffad5c, 0, 0.52, 2);
  scene.add(flameLight);

  // ---- 木板テーブル ----
  const wood = makeWoodSet();
  const boardMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(wood.cCol, true, [2.2, 2.2])),
    bumpMap: keep(makeTex(wood.cBmp, false, [2.2, 2.2])),
    bumpScale: 0.0018,
    roughnessMap: keep(makeTex(wood.cRgh, false, [2.2, 2.2])),
    roughness: 1.0, metalness: 0.0, envMapIntensity: 0.55,
  }));
  const board = addMesh(scene, new THREE.PlaneGeometry(0.95, 0.95), boardMat, 0, 0, -0.1, false, true);
  board.rotation.x = -Math.PI / 2;
  const shadowTex = keep(makeTex(makeContactShadow(), false, null, 1));
  const addContactAO = (parent, w, d) => {
    const mat = keep(new THREE.MeshBasicMaterial({
      map: shadowTex, transparent: true, opacity: 0.65, depthWrite: false,
    }));
    const m = addMesh(parent, new THREE.PlaneGeometry(w, d), mat, 0, 0.00018, 0, false, false);
    m.rotation.x = -Math.PI / 2;
  };

  // ---- たばこの箱（アメリカンスピリット ターコイズ調） ----
  const paperBump = keep(makeTex(makePaperGrain(), false, [2.5, 2.5]));
  const cyan = keep(new THREE.MeshPhysicalMaterial({
    color: 0x08a2d3, roughness: 0.56, metalness: 0, clearcoat: 0.16, clearcoatRoughness: 0.48,
    bumpMap: paperBump, bumpScale: 0.00022, envMapIntensity: 0.72,
  }));
  const innerWhiteTex = keep(makeTex(makeInnerPaperTex(), true));
  const whiteInner = keep(new THREE.MeshStandardMaterial({
    map: innerWhiteTex, roughness: 0.92, metalness: 0, envMapIntensity: 0.45,
  }));
  const whiteFlat = keep(new THREE.MeshStandardMaterial({
    color: 0xf1ede4, roughness: 0.9, metalness: 0, envMapIntensity: 0.55,
  }));
  const foilMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(makeFoilTex(), true)), roughness: 0.34, metalness: 0.88, envMapIntensity: 1.15,
  }));
  const box = new THREE.Group();
  box.position.set(BOX_X, 0, 0);
  box.rotation.y = 0.2;
  scene.add(box);
  addContactAO(box, BW * 1.38, BD * 1.9);
  const sideProfile = [[-BD / 2, 0], [BD / 2, 0], [BD / 2, BHF], [-BD / 2, BH]];
  const sideInnerProfile = [[-BD / 2 + PT, PT], [BD / 2 - PT, PT], [BD / 2 - PT, BHF], [-BD / 2 + PT, BH - 0.0006]];
  const sideMatL = keep(new THREE.MeshPhysicalMaterial({
    map: keep(makeTex(makeSideTexture(113), true)), roughness: 0.55, metalness: 0,
    clearcoat: 0.16, clearcoatRoughness: 0.48, bumpMap: paperBump, bumpScale: 0.00020, envMapIntensity: 0.72,
  }));
  const sideMatR = keep(new THREE.MeshPhysicalMaterial({
    map: keep(makeTex(makeSideTexture(127), true)), roughness: 0.55, metalness: 0,
    clearcoat: 0.16, clearcoatRoughness: 0.48, bumpMap: paperBump, bumpScale: 0.00020, envMapIntensity: 0.72,
  }));
  for (const sx of [-1, 1]) {
    const geo = keep(extrudeProfile(sideProfile, PT, { d: BD, h: BH, flipU: sx > 0 }));
    const m = new THREE.Mesh(geo, [sx > 0 ? sideMatR : sideMatL, cyan]);
    m.position.x = sx * (BW / 2 - PT / 2);
    m.castShadow = m.receiveShadow = true;
    box.add(m);
    const liner = addMesh(box, extrudeProfile(sideInnerProfile, 0.00025, { d: BD, h: BH, flipU: false }), foilMat,
      sx * (BW / 2 - PT - 0.00014), 0, 0, false, true);
    liner.castShadow = false;
  }
  addMesh(box, new THREE.BoxGeometry(BW, BH, PT), cyan, 0, BH / 2, -BD / 2 + PT / 2);
  addMesh(box, new THREE.BoxGeometry(BW - 2 * PT, BH - 0.002, 0.00025), foilMat, 0, BH / 2 - 0.0005, -BD / 2 + PT + 0.00014, false);
  const frontMat = keep(new THREE.MeshPhysicalMaterial({
    map: keep(makeTex(makeFrontTexture(), true, null, 8)),
    bumpMap: paperBump, bumpScale: 0.00018,
    roughness: 0.52, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.45, envMapIntensity: 0.75,
  }));
  addMesh(box, new THREE.BoxGeometry(BW, BHF, PT), [cyan, cyan, whiteFlat, cyan, frontMat, whiteInner], 0, BHF / 2, BD / 2 - PT / 2);
  addMesh(box, new THREE.BoxGeometry(BW, PT, BD), cyan, 0, PT / 2, 0);
  const darkFloorMat = keep(new THREE.MeshStandardMaterial({ color: 0x161514, roughness: 1 }));
  addMesh(box, new THREE.BoxGeometry(BW - 2 * PT, 0.0004, BD - 2 * PT), darkFloorMat, 0, 0.0014, 0, false);

  // 白い内枠（中央になだらかな U 字の切り欠き）
  {
    const w = BW - 2 * PT - 0.0005;
    const y0 = BHF - 0.012;
    const yt = BHF + 0.0072;
    const cw = (w * 0.68) / 2;
    const s = new THREE.Shape();
    s.moveTo(-w / 2, y0); s.lineTo(w / 2, y0); s.lineTo(w / 2, yt); s.lineTo(cw, yt);
    s.bezierCurveTo(cw * 0.74, yt - 0.0108, -cw * 0.74, yt - 0.0108, -cw, yt);
    s.lineTo(-w / 2, yt); s.closePath();
    addMesh(box, new THREE.ExtrudeGeometry(s, { depth: 0.00065, bevelEnabled: false }), whiteFlat, 0, 0, BD / 2 - PT - 0.00075);
  }
  for (const sx of [-1, 1]) {
    addMesh(box, new THREE.BoxGeometry(0.0055, 0.0038, 0.00025), foilMat,
      sx * (BW / 2 - PT - 0.0034), BHF + 0.0072, BD / 2 - PT - 0.0011, false);
  }

  // フリップトップのふた
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, BH, -BD / 2);
  lidPivot.rotation.x = -LID_WAIT;
  box.add(lidPivot);
  {
    const LWd = BW + 0.0014;
    const fh = BH - BHF;
    const dz = BD + PT;
    const lidFrontMat = keep(new THREE.MeshPhysicalMaterial({
      map: keep(makeTex(makeLidFrontTexture(), true)),
      bumpMap: paperBump, bumpScale: 0.00018,
      roughness: 0.54, metalness: 0, clearcoat: 0.16, clearcoatRoughness: 0.46, envMapIntensity: 0.72,
    }));
    addMesh(lidPivot, new THREE.BoxGeometry(LWd, PT, dz), [cyan, cyan, cyan, whiteFlat, cyan, cyan], 0, PT / 2, dz / 2);
    addMesh(lidPivot, new THREE.BoxGeometry(LWd, fh, PT), [cyan, cyan, cyan, whiteFlat, lidFrontMat, whiteFlat], 0, PT - fh / 2, dz - PT / 2);
    const triGeo = keep(extrudeProfile([[0, PT], [dz, PT], [dz, -fh + PT]], PT));
    for (const sx of [-1, 1]) {
      const m = new THREE.Mesh(triGeo, cyan);
      m.position.x = sx * (LWd / 2 - PT / 2);
      m.castShadow = m.receiveShadow = true;
      lidPivot.add(m);
    }
  }

  // 箱の中のたばこ（奥・手前の 2 列。手前左から減る）
  const cigGroup = new THREE.Group();
  box.add(cigGroup);
  const cigTopH = BHF + 0.0035 - 0.003;
  const cigSideMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(makeBoxCigSide(Math.min(1, CIG_FILTER / cigTopH)), true)),
    roughness: 0.86, envMapIntensity: 0.35,
  }));
  const corkEndTex = keep(makeTex(makeFilterEnd(), true));
  const cigTopMat = keep(new THREE.MeshStandardMaterial({ map: corkEndTex, roughness: 0.9, envMapIntensity: 0.28 }));
  const cigTobaccoMat = keep(new THREE.MeshStandardMaterial({ color: 0x472a13, roughness: 1 }));
  const cigs = [];
  let boxCigGeo = null;
  let cigKey = '';
  function buildCigs(size) {
    for (const m of cigs) cigGroup.remove(m);
    cigs.length = 0;
    if (boxCigGeo) boxCigGeo.dispose();
    const cols = Math.max(1, Math.ceil(size / 2));
    const innerW = BW - 2 * PT - 0.0012;
    const pitch = Math.min(0.0077, innerW / cols);
    const r = Math.min(0.00385, pitch / 2 - 0.00008);
    const top = BHF + 0.0035;
    boxCigGeo = new THREE.CylinderGeometry(r, r, top - 0.003, 20, 1);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        const m = new THREE.Mesh(boxCigGeo, [cigSideMat, cigTopMat, cigTobaccoMat]);
        const jitterY = (hash(row * 17 + col + 3) - 0.5) * 0.00055;
        m.position.set(
          (col - (cols - 1) / 2) * pitch,
          0.003 + (top - 0.003) / 2 + jitterY,
          row === 0 ? 0.0041 : -0.0041,
        );
        m.rotation.y = hash(row * 31 + col) * TAU;
        m.receiveShadow = true;
        m.userData.rank = row === 0 ? col : cols + col;
        m.userData.top = top + jitterY;
        cigGroup.add(m); cigs.push(m);
      }
    }
  }
  function setCigs(left, size) {
    const key = String(size);
    if (key !== cigKey) { cigKey = key; buildCigs(size); }
    const lv = clamp(Math.round(left), 0, cigs.length);
    const empty = cigs.length - lv;
    for (const m of cigs) m.visible = m.userData.rank >= empty;
  }

  // ---- オイルライター（空洞の蓋・カム・真円穴の風防） ----
  const lighter = new THREE.Group();
  lighter.position.set(LIGHTER_X, 0, LIGHTER_Z);
  lighter.rotation.y = -0.14;
  scene.add(lighter);
  addContactAO(lighter, LW * 1.48, LD * 2.1);
  const hairCanvas = makeHairline();
  const hairTex = keep(makeTex(hairCanvas, false, [1, 1]));
  const steel = keep(new THREE.MeshPhysicalMaterial({
    color: 0xd4d9df, metalness: 1.0, roughness: 0.92, roughnessMap: hairTex,
    bumpMap: hairTex, bumpScale: 0.00012, clearcoat: 0.08, clearcoatRoughness: 0.32, envMapIntensity: 1.38,
  }));
  const steelInner = keep(new THREE.MeshStandardMaterial({
    color: 0x2a2d33, metalness: 0.88, roughness: 0.62, roughnessMap: hairTex, envMapIntensity: 0.55,
  }));
  const insertSteel = keep(new THREE.MeshStandardMaterial({
    color: 0xc2c7cd, metalness: 0.96, roughness: 0.36, roughnessMap: hairTex, envMapIntensity: 1.05,
  }));
  const brassMat = keep(new THREE.MeshStandardMaterial({
    color: 0xc4a25e, metalness: 0.92, roughness: 0.38, envMapIntensity: 1.0,
  }));
  addMesh(lighter, new RoundedBoxGeometry(LW, LH, LD, 3, 0.0026), steel, 0, LH / 2, 0);
  const seamMat = keep(new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.92, metalness: 0.25 }));
  addMesh(lighter, new THREE.BoxGeometry(LW - 0.0014, 0.0007, LD - 0.0014), seamMat, 0, LH + 0.0001, 0, false);
  addMesh(lighter, new THREE.BoxGeometry(LW - 0.0032, 0.0016, LD - 0.0028), insertSteel, 0, LH + 0.0008, 0, false);

  // 風防（前後：3-2-3 の 8 穴、側面：縦 3 穴。比率を合わせた真円）
  const frontHoles = [
    [0.24, 0.26], [0.50, 0.26], [0.76, 0.26],
    [0.37, 0.52], [0.63, 0.52],
    [0.24, 0.78], [0.50, 0.78], [0.76, 0.78],
  ];
  const sideHoles = [[0.50, 0.27], [0.50, 0.53], [0.50, 0.79]];
  const fm = makeChimneyMaps(240, 200, frontHoles, 16);
  const sm = makeChimneyMaps(114, 200, sideHoles, 13);
  const hiddenMat = keep(new THREE.MeshBasicMaterial({ visible: false }));
  const chimFrontMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(fm.cCol, true)), alphaMap: keep(makeTex(fm.cAlp, false)),
    alphaTest: 0.5, metalness: 0.94, roughness: 0.38, side: THREE.DoubleSide, envMapIntensity: 0.95,
  }));
  const chimSideMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(sm.cCol, true)), alphaMap: keep(makeTex(sm.cAlp, false)),
    alphaTest: 0.5, metalness: 0.94, roughness: 0.38, side: THREE.DoubleSide, envMapIntensity: 0.95,
  }));
  const chimY = LH + 0.0016 + CHIM_H / 2;
  addMesh(lighter, new THREE.BoxGeometry(CHIM_W, CHIM_H, CHIM_D),
    [chimSideMat, chimSideMat, hiddenMat, hiddenMat, chimFrontMat, chimFrontMat], CHIM_X, chimY, 0);
  const rimT = 0.00055;
  addMesh(lighter, new THREE.BoxGeometry(CHIM_W, rimT, rimT), insertSteel, CHIM_X, LH + 0.0016 + CHIM_H, CHIM_D / 2 - rimT / 2, false);
  addMesh(lighter, new THREE.BoxGeometry(CHIM_W, rimT, rimT), insertSteel, CHIM_X, LH + 0.0016 + CHIM_H, -CHIM_D / 2 + rimT / 2, false);
  addMesh(lighter, new THREE.BoxGeometry(rimT, rimT, CHIM_D), insertSteel, CHIM_X - CHIM_W / 2 + rimT / 2, LH + 0.0016 + CHIM_H, 0, false);
  addMesh(lighter, new THREE.BoxGeometry(rimT, rimT, CHIM_D), insertSteel, CHIM_X + CHIM_W / 2 - rimT / 2, LH + 0.0016 + CHIM_H, 0, false);
  addMesh(lighter, new THREE.PlaneGeometry(CHIM_W - 0.001, CHIM_D - 0.001), seamMat, CHIM_X, LH + 0.0017, 0, false)
    .rotation.x = -Math.PI / 2;
  const wickMat = keep(new THREE.MeshStandardMaterial({ map: keep(makeTex(makeWickTex(), true)), roughness: 1 }));
  const wick = addMesh(lighter, new THREE.CylinderGeometry(0.0011, 0.00125, 0.0115, 10), wickMat, CHIM_X, LH + 0.0074, 0, false);
  wick.rotation.z = 0.08;

  // 着火ホイールと軸受け・リベット
  const wheelMat = keep(new THREE.MeshStandardMaterial({
    color: 0x45494f, metalness: 0.92, roughness: 0.46,
    bumpMap: keep(makeTex(makeKnurl(), false, [1, 1])), bumpScale: 0.0008, envMapIntensity: 0.85,
  }));
  const wheelGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.0066, 36, 1);
  wheelGeo.rotateX(Math.PI / 2);
  const WHEEL_X = 0.0098;
  const WHEEL_Y = LH + 0.0052;
  const wheel = addMesh(lighter, wheelGeo, wheelMat, WHEEL_X, WHEEL_Y, 0);
  addMesh(lighter, new THREE.BoxGeometry(0.0038, 0.0054, 0.0012), insertSteel, WHEEL_X, LH + 0.0040, 0.0038, false);
  addMesh(lighter, new THREE.BoxGeometry(0.0038, 0.0054, 0.0012), insertSteel, WHEEL_X, LH + 0.0040, -0.0038, false);
  const rivetGeo = new THREE.CylinderGeometry(0.0010, 0.0010, 0.0092, 12);
  rivetGeo.rotateX(Math.PI / 2);
  addMesh(lighter, rivetGeo, brassMat, WHEEL_X, WHEEL_Y, 0, false);

  // スプリングカム（蓋の開閉に連動）
  const camPivot = new THREE.Group();
  camPivot.position.set(0.0148, LH + 0.0022, 0);
  lighter.add(camPivot);
  addMesh(camPivot, new THREE.BoxGeometry(0.0032, 0.0078, 0.0028), insertSteel, 0, 0.0036, 0, false);
  const camPinGeo = new THREE.CylinderGeometry(0.0007, 0.0007, 0.0052, 10);
  camPinGeo.rotateX(Math.PI / 2);
  addMesh(camPivot, camPinGeo, brassMat, 0, 0.0012, 0, false);

  // 蝶番（5 バレル風の溝付き）
  const hingeCyl = new THREE.CylinderGeometry(0.0020, 0.0020, LD - 0.0024, 14);
  hingeCyl.rotateX(Math.PI / 2);
  addMesh(lighter, hingeCyl, steel, LW / 2 + 0.0003, LH + 0.0003, 0, false);
  for (let i = -2; i <= 2; i++) {
    const ringG = new THREE.CylinderGeometry(0.00205, 0.00205, 0.00022, 12);
    ringG.rotateX(Math.PI / 2);
    addMesh(lighter, ringG, seamMat, LW / 2 + 0.0003, LH + 0.0003, i * 0.0021, false);
  }

  // 蓋（4 面の壁＋丸み天板＋暗い空洞内側＋カムチャネル）
  const hinge = new THREE.Group();
  hinge.position.set(LW / 2, LH, 0);
  lighter.add(hinge);
  {
    const wallH = LID_H - LID_T * 1.4;
    const capH = LID_T * 2.2;
    addMesh(hinge, new RoundedBoxGeometry(LW, capH, LD, 2, 0.0016), steel, -LW / 2, LID_H - capH / 2, 0);
    addMesh(hinge, new THREE.BoxGeometry(LW - 0.0024, wallH, LID_T),
      [steel, steel, steel, steelInner, steel, steelInner], -LW / 2, wallH / 2, LD / 2 - LID_T / 2);
    addMesh(hinge, new THREE.BoxGeometry(LW - 0.0024, wallH, LID_T),
      [steel, steel, steel, steelInner, steelInner, steel], -LW / 2, wallH / 2, -LD / 2 + LID_T / 2);
    addMesh(hinge, new THREE.BoxGeometry(LID_T, wallH, LD - 0.0024),
      [steelInner, steel, steel, steelInner, steel, steel], -LW + LID_T / 2, wallH / 2, 0);
    addMesh(hinge, new THREE.BoxGeometry(LID_T, wallH, LD - 0.0024),
      [steel, steelInner, steel, steelInner, steel, steel], -LID_T / 2, wallH / 2, 0);
    const cornerR = 0.0017;
    const cornerGeo = keep(new THREE.CylinderGeometry(cornerR, cornerR, wallH, 10));
    for (const cx of [-LW + cornerR, -cornerR]) {
      for (const cz of [-LD / 2 + cornerR, LD / 2 - cornerR]) {
        const cm = new THREE.Mesh(cornerGeo, steel);
        cm.position.set(cx, wallH / 2, cz);
        cm.castShadow = cm.receiveShadow = true;
        hinge.add(cm);
      }
    }
    const lidInnerMat = keep(new THREE.MeshStandardMaterial({
      map: keep(makeTex(makeLidInnerAO(), true)), roughness: 0.72, metalness: 0.78, envMapIntensity: 0.35,
    }));
    const floor = addMesh(hinge, new THREE.PlaneGeometry(LW - LID_T * 2, LD - LID_T * 2),
      lidInnerMat, -LW / 2, LID_H - capH - 0.00012, 0, false);
    floor.rotation.x = Math.PI / 2;
    for (const cz of [-0.0022, 0.0022]) {
      addMesh(hinge, new THREE.BoxGeometry(0.0044, 0.0086, 0.0006), insertSteel, -0.0068, LID_H * 0.56, cz, false);
    }
    addMesh(hinge, new THREE.BoxGeometry(0.0006, 0.0086, 0.0050), insertSteel, -0.0090, LID_H * 0.56, 0, false);
  }

  // ---- 炎（fBM ノイズ・暗い内炎・青い還元炎・吸い込み引き込み） ----
  const flameMat = keep(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAmt: { value: 0 },
      uLean: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uTime;
      uniform float uAmt;
      uniform float uLean;
      varying vec2 vUv;

      float h21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = vnoise(p) * 0.65;
        v += vnoise(p * 2.15 + vec2(3.7, 1.2)) * 0.35;
        return v;
      }
      void main() {
        float y = vUv.y;
        float x = (vUv.x - 0.5) * 2.8;
        float n1 = fbm(vec2(1.4 + y * 0.5, y * 2.6 - uTime * 7.2)) - 0.5;
        float n2 = fbm(vec2(x * 1.8 + 4.1, y * 4.4 - uTime * 11.5)) - 0.5;
        float sway = n1 * 0.56 * pow(y, 1.28) + n2 * 0.22 * y;
        x -= sway - uLean * pow(y, 1.55);

        float tipMask = 1.0 - smoothstep(0.68, 0.98 + n2 * 0.14, y);
        float prof = pow(sin(clamp(y, 0.0, 1.0) * 3.14159265), 0.68) * mix(1.05, 0.26, y);
        float r = abs(x) / max(prof * 0.72, 0.001);
        float density = clamp(1.0 - r, 0.0, 1.0);
        float core = pow(density, 0.75) * (1.0 - smoothstep(0.18, 0.86, y) * 0.48);

        vec3 col = mix(vec3(0.92, 0.28, 0.04), vec3(1.0, 0.64, 0.14), smoothstep(0.08, 0.44, core));
        col = mix(col, vec3(1.0, 0.96, 0.78), smoothstep(0.46, 0.86, core));

        float darkCore = exp(-pow(x / 0.19, 2.0)) * smoothstep(0.01, 0.13, y) * (1.0 - smoothstep(0.20, 0.44, y));
        col *= 1.0 - darkCore * 0.76;

        float blueBand = (1.0 - smoothstep(0.06, 0.30, y)) * smoothstep(0.0, 0.55, density);
        col = mix(col, vec3(0.18, 0.48, 1.0), blueBand * 0.85);

        float a = smoothstep(0.0, 0.46, density) * smoothstep(0.0, 0.08, y) * tipMask * uAmt;
        gl_FragColor = vec4(col * a * 1.15, a);
      }
    `,
  }));
  const flameGeo = new THREE.PlaneGeometry(0.025, FLAME_H * 1.24);
  flameGeo.translate(0, FLAME_H * 0.62, 0);
  const flame = addMesh(scene, flameGeo, flameMat, 0, 0, 0, false, false);
  flame.renderOrder = 3;
  flame.visible = false;

  const dotTex = keep(makeTex(makeDot(), true));
  const glowMat = keep(new THREE.SpriteMaterial({
    map: dotTex, color: 0xff9a3c, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const glow = new THREE.Sprite(glowMat);
  glow.renderOrder = 4;
  scene.add(glow);

  // ---- 火花（速度方向へ伸びる細長いリボン 28 本、床面バウンド付き） ----
  const spPos = new Float32Array(NSP * 4 * 3);
  const spCol = new Float32Array(NSP * 4 * 3);
  const spIdx = [];
  for (let i = 0; i < NSP; i++) {
    const b = i * 4;
    spIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const spGeo = keep(new THREE.BufferGeometry());
  spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
  spGeo.setAttribute('color', new THREE.BufferAttribute(spCol, 3));
  spGeo.setIndex(spIdx);
  const spMat = keep(new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  }));
  const sparks = new THREE.Mesh(spGeo, spMat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 5;
  sparks.visible = false;
  scene.add(sparks);

  // ---- 一服用のたばこ（口側が原点、先端が -y 方向） ----
  const hero = new THREE.Group();
  hero.visible = false;
  scene.add(hero);
  const cigPaperCanvas = makeCigPaper();
  const heroPaper = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(cigPaperCanvas, true)),
    bumpMap: keep(makeTex(cigPaperCanvas, false)),
    bumpScale: 0.00018, roughness: 0.9, envMapIntensity: 0.45,
  }));
  const heroCorkSide = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(makeCigCorkSide(), true)), roughness: 0.85, envMapIntensity: 0.35,
  }));
  const heroTobacco = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(makeTobacco(), true)), roughness: 1, envMapIntensity: 0.18,
  }));
  const heroCapMouth = keep(new THREE.MeshStandardMaterial({ map: corkEndTex, roughness: 0.9, envMapIntensity: 0.25 }));
  addMesh(hero, new THREE.CylinderGeometry(CIG_R * 0.998, CIG_R * 0.998, CIG_FILTER, 40, 1),
    [heroCorkSide, heroCapMouth, heroCorkSide], 0, -CIG_FILTER / 2, 0, false);
  const pl = CIG_L - CIG_FILTER;
  addMesh(hero, new THREE.CylinderGeometry(CIG_R, CIG_R, pl, 40, 1),
    [heroPaper, heroPaper, heroTobacco], 0, -CIG_FILTER - pl / 2, 0, false);

  const ashCanvas = makeAshTex();
  const ashMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(ashCanvas, true)),
    bumpMap: keep(makeTex(ashCanvas, false)),
    bumpScale: 0.00042, roughness: 1, envMapIntensity: 0.22,
  }));
  const ash = addMesh(hero, new THREE.CylinderGeometry(CIG_R * 0.996, CIG_R * 0.935, 1, 32, 1, true), ashMat, 0, 0, 0, false);
  ash.visible = false;

  const charMat = keep(new THREE.MeshStandardMaterial({
    map: keep(makeTex(makeCharBandTex(), true)),
    transparent: true, opacity: 0, roughness: 0.96, depthWrite: false,
  }));
  const charBand = addMesh(hero, new THREE.CylinderGeometry(CIG_R * 1.012, CIG_R * 1.012, 0.0056, 36, 1, true), charMat, 0, 0, 0, false);
  charBand.visible = false;

  const ringMat = keep(new THREE.MeshBasicMaterial({
    color: 0xff360a, alphaMap: keep(makeTex(makeRingAlpha(), false)),
    transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  const ring = addMesh(hero, new THREE.CylinderGeometry(CIG_R * 1.019, CIG_R * 1.019, 0.0115, 36, 1, true), ringMat, 0, 0, 0, false);
  ring.visible = false;

  const emberGeo = new THREE.ConeGeometry(CIG_R * 0.95, 0.0019, 36, 1, true);
  emberGeo.rotateX(Math.PI);
  emberGeo.translate(0, -0.00095, 0);
  const emberMat = keep(new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uHeat: { value: 0 },
      uAmt: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: 'varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform float uHeat;
      uniform float uAmt;
      uniform float uTime;
      varying vec3 vPos;

      float h21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      void main() {
        vec2 q = vPos.xz / 0.0037;
        float r = clamp(length(q), 0.0, 1.0);
        float n = vnoise(q * 6.5) * 0.6 + vnoise(q * 14.0 + 2.3) * 0.4;
        float pulse = 0.96 + 0.04 * sin(uTime * 10.0 + n * 6.0);
        float g = (uHeat * 1.24 * pulse) * (1.0 - r * r * 0.72) + (n - 0.45) * 0.44;
        vec3 ash = mix(vec3(0.08, 0.07, 0.06), vec3(0.26, 0.24, 0.23), n);
        vec3 col = mix(ash, vec3(0.62, 0.09, 0.02), smoothstep(0.16, 0.42, g));
        col = mix(col, vec3(1.0, 0.42, 0.08), smoothstep(0.42, 0.78, g));
        col = mix(col, vec3(1.0, 0.92, 0.62), smoothstep(0.80, 1.22, g));
        gl_FragColor = vec4(col, uAmt * (1.0 - smoothstep(0.95, 1.0, r)));
      }
    `,
  }));
  const ember = addMesh(hero, emberGeo, emberMat, 0, 0, 0, false, false);
  ember.visible = false;

  const emberLight = new THREE.PointLight(0xff6220, 0, 0.34, 2);
  scene.add(emberLight);
  const emberGlowMat = keep(new THREE.SpriteMaterial({
    map: dotTex, color: 0xff5a18, transparent: true, opacity: 0,
    depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  const emberGlow = new THREE.Sprite(emberGlowMat);
  emberGlow.renderOrder = 6;
  emberGlow.visible = false;
  scene.add(emberGlow);

  // ---- 煙（4 種のテクスチャを使い分け） ----
  const smokeTextures = [81, 137, 211, 307].map((s) => keep(makeTex(makeSmokeVariant(s), true)));
  const makeSmokePool = (n, depthTest, order) => {
    const arr = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.SpriteMaterial({
        map: smokeTextures[i % smokeTextures.length],
        color: 0xdce4ec, transparent: true, opacity: 0,
        depthWrite: false, depthTest, fog: false,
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
  const thin = makeSmokePool(THIN_N, true, 7);
  const COL_THIN_START = new THREE.Color(0x9fbcd8);
  const COL_THIN_END = new THREE.Color(0xdde4ec);
  const COL_PUFF_DARK = new THREE.Color(0x9fb0c0);
  const COL_PUFF_LIT = new THREE.Color(0xe4ecf4);

  const LIGHTER_REST = new THREE.Vector3(LIGHTER_X, 0, LIGHTER_Z);
  const LIGHTER_REST_Q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.14, 0));
  const wheelWorld = new THREE.Vector3();
  const flameWorld = new THREE.Vector3();
  lighter.updateMatrixWorld(true);
  wheelWorld.set(WHEEL_X, WHEEL_Y + 0.003, 0.002).applyMatrix4(lighter.matrixWorld);

  // ---- カメラ・リサイズ ----
  let cssW = 390;
  let cssH = 844;
  const camBase = { d: 0.66 };
  function layout() {
    const aspect = cssW / cssH;
    camera.aspect = aspect;
    camera.fov = FOV;
    const tanV = Math.tan((FOV * Math.PI) / 360);
    const dW = FIT_W / 0.8 / (2 * tanV * aspect);
    const usable = Math.max(0.3, (cssH - HINT_H) / cssH);
    const dH = 0.15 / (2 * tanV * 0.7 * usable);
    camBase.d = Math.max(dW, dH);
    camera.setViewOffset(cssW, cssH, 0, 0, cssW, cssH);
    camera.updateProjectionMatrix();
  }
  function resize(w, h) {
    cssW = Math.max(1, w | 0);
    cssH = Math.max(1, h | 0);
    renderer.setSize(cssW, cssH, true);
    layout();
  }
  resize(container?.clientWidth || 390, container?.clientHeight || 844);

  // ---- アニメーション補助 ----
  const lidAngle = (t) => {
    if (t < 0) return 0;
    const open = LID_OPEN * easeOutBack(t / 220, 1.15);
    if (t < 3430) return open;
    const w = clamp((t - 3430) / 88, 0, 1);
    return open * (1 - w * w * w);
  };

  const TIP_POS = new THREE.Vector3(0.004, -0.004, -0.135);
  const TIPDIR = new THREE.Vector3(0.42, 0.86, 0.29).normalize();
  const FLAME_BASE = new THREE.Vector3(0.0142, -0.0206, -0.19);
  const DOWN = new THREE.Vector3(0, -1, 0);

  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const qCam = new THREE.Quaternion();
  const qRecoil = new THREE.Quaternion();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const vMouth = new THREE.Vector3();
  const vTip = new THREE.Vector3();
  const vAxis = new THREE.Vector3();
  const heroTipWorld = new THREE.Vector3();
  const heroDirWorld = new THREE.Vector3();
  const slotTop = new THREE.Vector3();
  const pHead = new THREE.Vector3();
  const pTail = new THREE.Vector3();
  const vVel = new THREE.Vector3();
  const vView = new THREE.Vector3();
  const vSide = new THREE.Vector3();
  const eul = new THREE.Euler();
  const camLocal = (x, y, z, out) => out.set(x, y, z).applyMatrix4(camera.matrixWorld);

  function render(opts) {
    const o = opts || {};
    const igniting = o.phase === 'igniting' && typeof o.t === 'number';
    const t = igniting ? Math.max(0, o.t) : -1;
    const time = o.time || 0;
    const ts = time / 1000;
    const size = Number.isFinite(o.size) && o.size > 0 ? o.size : 14;
    const left = Number.isFinite(o.left) ? o.left : 0;
    setCigs(left, size);

    const pull = Math.min(1, bell(t, 2340, 82) + bell(t, 2580, 82) + bell(t, 2820, 82));
    const ign = smooth((t - 2560) / 130);
    const inhale = smooth((t - 3600) / 560) * (1 - smooth((t - 4400) / 680));
    const push = smooth((t - 3600) / 780) + 0.14 * pull;
    const rise = Math.pow(easeIO((t - 780) / 600), 1.18);
    const fly = easeIO((t - 1380) / 820);
    const lfly = easeIO((t - 1440) / 780) * (1 - easeIO((t - 2980) / 480));
    const heatPre = 0.58 * pull + 0.12 * smooth((t - 2240) / 280);
    const heatIgn = 0.42 + 0.14 * smooth((t - 2700) / 280) + 0.72 * inhale + 0.42 * pull;
    const heat = t < 2200 ? 0 : clamp(lerp(heatPre, heatIgn, ign), 0, 1.38);
    const ashLen = t < 2560 ? 0 : 0.00045 * ign + 0.00265 * smooth((t - 3580) / 740);

    const br = Math.sin((time / 4200) * TAU);
    const br2 = Math.sin((time / 4200) * TAU + 1.3);
    const d = camBase.d - 0.012 * inhale;
    camera.position.set(
      TARGET.x + 0.0024 * br2,
      TARGET.y + Math.sin(ELEV) * d + 0.0018 * br + 0.0012 * inhale,
      TARGET.z + Math.cos(ELEV) * d,
    );
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
    qCam.copy(camera.quaternion);

    const swayX = (Math.sin(ts * 2.3) * 0.6 + Math.sin(ts * 5.1 + 1.1) * 0.4) * 0.00055 * fly;
    const swayY = (Math.cos(ts * 1.9 + 0.5) * 0.6 + Math.sin(ts * 4.3) * 0.4) * 0.00045 * fly;

    let pulled = null;
    if (igniting && cigs.length) {
      const empty = cigs.length - clamp(Math.round(left), 0, cigs.length);
      const rank = clamp(empty - 1, 0, cigs.length - 1);
      pulled = cigs.find((m) => m.userData.rank === rank) || cigs[0];
      pulled.visible = t < 500;
    }

    const lAng = lidAngle(t);
    hinge.rotation.z = -lAng;
    camPivot.rotation.z = -clamp(lAng / LID_OPEN, 0, 1) * 0.28;
    lidPivot.rotation.x = -(LID_WAIT + (LID_BACK - LID_WAIT) * easeOutBack((t - 500) / 280, 0.55));
    wheel.rotation.z = -0.4 + (t < 300 ? 0 : easeOut((t - 300) / 85) * 1.75 * Math.PI);

    const closeAge = (t - 3515) / 1000;
    const recoil = closeAge > 0 && closeAge < 0.22
      ? Math.sin(closeAge * TAU * 10.5) * Math.exp(-closeAge * 18) * 0.042
      : 0;
    qRecoil.setFromAxisAngle(vAxis.set(0, 0, 1), recoil);

    vA.copy(FLAME_BASE);
    vA.x += swayX * 1.25;
    vA.y += swayY * 1.25;
    eul.set(0.03, -0.22, 0.03 + recoil * 0.5);
    qA.setFromEuler(eul);
    qB.copy(qCam).multiply(qA);
    vB.set(CHIM_X, FLAME_BASE_Y, 0).applyQuaternion(qB);
    camLocal(vA.x, vA.y, vA.z, vC);
    vC.sub(vB);

    if (lfly > 0.0001) {
      lighter.position.lerpVectors(LIGHTER_REST, vC, lfly);
      lighter.position.y += Math.sin(Math.PI * clamp(lfly, 0, 1)) * 0.022;
      lighter.quaternion.slerpQuaternions(LIGHTER_REST_Q, qB, lfly);
    } else {
      lighter.position.copy(LIGHTER_REST);
      lighter.quaternion.copy(LIGHTER_REST_Q).multiply(qRecoil);
    }
    lighter.updateMatrixWorld(true);
    flameWorld.set(CHIM_X, FLAME_BASE_Y, 0).applyMatrix4(lighter.matrixWorld);

    const uFlame = t < 380 ? 0 : t >= 3500 ? 1 - clamp((t - 3500) / 38, 0, 1) : easeOut((t - 380) / 115);
    const hv = 1 + 0.07 * (Math.sin(time / 59) * 0.5 + Math.sin(time / 33 + 0.8) * 0.3 + Math.sin(time / 19 + 2) * 0.2);
    flame.visible = uFlame > 0.001;
    if (flame.visible) {
      flame.position.copy(flameWorld);
      flame.quaternion.copy(qCam);
      const ns = 1 - 0.24 * lfly;
      const stretch = 1 + 0.28 * pull * lfly;
      flame.scale.set((0.42 + 0.58 * uFlame) * ns, uFlame * hv * stretch * ns, 1);
      flameMat.uniforms.uTime.value = ts;
      flameMat.uniforms.uAmt.value = uFlame;
      flameMat.uniforms.uLean.value = (0.34 + 0.72 * pull) * lfly;
    }

    const flick = 0.88 + 0.12 * (Math.sin(time / 51) * 0.5 + Math.sin(time / 29 + 1.1) * 0.3 + Math.sin(time / 17 + 2.3) * 0.2);
    flameLight.position.set(flameWorld.x, flameWorld.y + 0.013, flameWorld.z + 0.007);
    flameLight.position.addScaledVector(vAxis.set(0, 1, 0).applyQuaternion(qCam), 0.004 * lfly);
    flameLight.intensity = uFlame * 0.032 * flick * (1 + 1.45 * lfly + 0.65 * pull * lfly);
    glow.position.set(flameWorld.x, flameWorld.y + 0.013, flameWorld.z + 0.004);
    glow.scale.setScalar(0.078 - 0.044 * lfly + 0.012 * pull * lfly);
    glowMat.opacity = uFlame * (0.28 - 0.16 * lfly) * flick;
    glow.visible = uFlame > 0.001;
    campfire.intensity = 0.08 * (0.9 + 0.1 * Math.sin(time / 860) + 0.05 * Math.sin(time / 290 + 1));

    sparks.visible = t >= 300 && t < 1020;
    if (sparks.visible) {
      const gAcc = 1.9;
      const yFloor = 0.0012;
      for (let i = 0; i < NSP; i++) {
        const delay = hash(i + 1) * 65;
        const life = 240 + hash(i + 30) * 320;
        const age = t - 300 - delay;
        const vb = i * 12;
        if (age < 0 || age > life) {
          spPos.fill(0, vb, vb + 12);
          spCol.fill(0, vb, vb + 12);
          continue;
        }
        const ang = ((-14 + hash(i + 60) * 158) * Math.PI) / 180;
        const spd = 0.14 + hash(i + 90) * 0.34;
        const vx0 = -Math.cos(ang) * spd * 0.92;
        const vy0 = Math.sin(ang) * spd * 0.84 + 0.06;
        const vz0 = (hash(i + 120) - 0.32) * 0.15;
        const a = age / 1000;
        const tHit = (vy0 + Math.sqrt(vy0 * vy0 + 2 * gAcc * Math.max(0, wheelWorld.y - yFloor))) / gAcc;
        if (a <= tHit) {
          pHead.set(wheelWorld.x + vx0 * a, wheelWorld.y + vy0 * a - 0.5 * gAcc * a * a, wheelWorld.z + vz0 * a);
          vVel.set(vx0, vy0 - gAcc * a, vz0);
        } else {
          const dt = a - tHit;
          const vyHit = Math.abs(vy0 - gAcc * tHit) * 0.36;
          pHead.set(
            wheelWorld.x + vx0 * tHit + vx0 * 0.62 * dt,
            Math.max(yFloor, yFloor + vyHit * dt - 0.5 * gAcc * dt * dt),
            wheelWorld.z + vz0 * tHit + vz0 * 0.62 * dt,
          );
          vVel.set(vx0 * 0.62, vyHit - gAcc * dt, vz0 * 0.62);
        }
        const k = 1 - age / life;
        const tailSec = 0.020 + 0.016 * k;
        pTail.copy(pHead).addScaledVector(vVel, -tailSec);
        vView.subVectors(camera.position, pHead);
        vSide.crossVectors(vVel, vView);
        if (vSide.lengthSq() < 1e-10) vSide.set(1, 0, 0);
        vSide.normalize().multiplyScalar(0.00048 * (0.35 + 0.65 * k));
        spPos[vb + 0] = pHead.x - vSide.x; spPos[vb + 1] = pHead.y - vSide.y; spPos[vb + 2] = pHead.z - vSide.z;
        spPos[vb + 3] = pHead.x + vSide.x; spPos[vb + 4] = pHead.y + vSide.y; spPos[vb + 5] = pHead.z + vSide.z;
        spPos[vb + 6] = pTail.x + vSide.x * 0.35; spPos[vb + 7] = pTail.y + vSide.y * 0.35; spPos[vb + 8] = pTail.z + vSide.z * 0.35;
        spPos[vb + 9] = pTail.x - vSide.x * 0.35; spPos[vb + 10] = pTail.y - vSide.y * 0.35; spPos[vb + 11] = pTail.z - vSide.z * 0.35;
        const hr = k * 1.15;
        const hg = k * (0.76 + 0.22 * k);
        const hb = k * k * 0.72;
        const tr = k * 0.26;
        const tg = k * 0.08;
        const tb = 0.01;
        spCol[vb + 0] = hr; spCol[vb + 1] = hg; spCol[vb + 2] = hb;
        spCol[vb + 3] = hr; spCol[vb + 4] = hg; spCol[vb + 5] = hb;
        spCol[vb + 6] = tr; spCol[vb + 7] = tg; spCol[vb + 8] = tb;
        spCol[vb + 9] = tr; spCol[vb + 10] = tg; spCol[vb + 11] = tb;
      }
      spGeo.attributes.position.needsUpdate = true;
      spGeo.attributes.color.needsUpdate = true;
    }

    hero.visible = t >= 500 && Boolean(pulled);
    if (hero.visible) {
      box.updateMatrixWorld(true);
      slotTop.set(pulled.position.x, pulled.userData.top, pulled.position.z);
      box.localToWorld(slotTop);
      vA.copy(slotTop);
      vA.y += 0.11 * rise;
      pulled.getWorldQuaternion(qA);
      vTip.copy(TIP_POS);
      vTip.x += swayX;
      vTip.y += swayY - 0.0012 * (pull * 0.6 + inhale);
      vTip.z += 0.0085 * push;
      vMouth.copy(vTip).addScaledVector(TIPDIR, -(CIG_L + ashLen));
      camLocal(vMouth.x, vMouth.y, vMouth.z, vB);
      vAxis.copy(TIPDIR).transformDirection(camera.matrixWorld).normalize();
      qB.setFromUnitVectors(DOWN, vAxis);
      if (fly > 0) {
        const fh = smooth((fly - 0.28) / 0.72);
        hero.position.lerpVectors(vA, vB, fh);
        hero.position.y = lerp(vA.y, vB.y, fly) + Math.sin(Math.PI * fly) * 0.036;
        hero.quaternion.slerpQuaternions(qA, qB, fh);
      } else {
        hero.position.copy(vA);
        hero.quaternion.copy(qA);
      }
      const radScale = lerp(1, CIG_SCALE, fly);
      hero.scale.set(radScale, 1, radScale);
      hero.updateMatrixWorld(true);
      ash.visible = ashLen > 0.00018;
      if (ash.visible) {
        ash.scale.set(1, ashLen, 1);
        ash.position.y = -CIG_L - ashLen / 2;
      }
      const charAmt = clamp(smooth((t - 2260) / 360), 0, 1);
      charBand.visible = charAmt > 0.01;
      if (charBand.visible) {
        charBand.position.y = -CIG_L + 0.0021;
        charMat.opacity = charAmt;
      }
      ring.visible = heat > 0.01;
      if (ring.visible) {
        ring.position.y = -CIG_L + 0.0049;
        ringMat.opacity = clamp(heat * 0.48, 0, 0.72);
      }
      ember.visible = heat > 0.01;
      if (ember.visible) {
        ember.position.y = -CIG_L - ashLen + 0.0001;
        emberMat.uniforms.uHeat.value = heat;
        emberMat.uniforms.uAmt.value = clamp(heat * 3.2, 0, 1);
        emberMat.uniforms.uTime.value = ts;
      }
      heroTipWorld.set(0, -CIG_L - ashLen, 0).applyMatrix4(hero.matrixWorld);
      heroDirWorld.set(0, -1, 0).transformDirection(hero.matrixWorld).normalize();
    }

    if (hero.visible && heat > 0.01) {
      emberLight.position.copy(heroTipWorld).addScaledVector(heroDirWorld, 0.006);
      emberLight.intensity = heat * 0.0018;
      emberGlow.visible = true;
      emberGlow.position.copy(heroTipWorld).addScaledVector(heroDirWorld, 0.0015);
      emberGlow.scale.setScalar(0.014 + 0.025 * heat);
      emberGlowMat.opacity = clamp(heat * 0.28, 0, 0.44);
    } else {
      emberLight.intensity = 0;
      emberGlow.visible = false;
    }

    const fadeThinAll = 1 - smooth((t - 5000) / 700);
    for (let i = 0; i < THIN_N; i++) {
      const sp = thin[i];
      const age = (t - 2620 - i * 135) / 2900;
      if (!hero.visible || age < 0 || fadeThinAll <= 0.01) {
        sp.visible = false;
        continue;
      }
      const k = frac(age);
      const a = k * 2.9;
      sp.visible = true;
      const curl = Math.sin(a * 2.7 + i * 1.9) * (0.0015 + 0.0065 * k * k);
      const driftX = (hash(i + 5) - 0.44) * 0.007 * k;
      vB.set(curl + driftX, 0, 0).applyQuaternion(qCam);
      sp.position.set(heroTipWorld.x + vB.x, heroTipWorld.y + 0.036 * a + vB.y, heroTipWorld.z + vB.z);
      sp.scale.setScalar(0.0038 + 0.024 * Math.pow(k, 1.15));
      sp.material.rotation = i * 1.1 + a * (i % 2 ? 0.55 : -0.55);
      sp.material.color.lerpColors(COL_THIN_START, COL_THIN_END, smooth(k * 1.2));
      sp.material.opacity = 0.22 * Math.sin(Math.PI * Math.min(1, k * 1.12)) * Math.min(1, heat * 1.8) * fadeThinAll;
    }

    for (let i = 0; i < SMOKE_N; i++) {
      const sp = puffs[i];
      const s0 = 4400 + hash(i + 100) * 620;
      const age = (t - s0) / 1000;
      if (!igniting || age < 0) {
        sp.visible = false;
        continue;
      }
      sp.visible = true;
      const h1 = hash(i + 200);
      const h2 = hash(i + 300);
      const h3 = hash(i + 400);
      const drag = 1 - Math.exp(-age * 2.15);
      const x = (h2 - 0.5) * 0.007 + (h3 - 0.5) * 0.068 * drag + Math.sin(age * 1.6 + i) * 0.008 * age;
      const y = -0.034 + 0.044 * drag * (0.55 + h1 * 0.9) + (h2 - 0.5) * 0.005 + 0.015 * age * age;
      const z = -0.038 - (0.065 + 0.095 * h1) * drag - 0.024 * h3;
      camLocal(x, y, z, sp.position);
      sp.scale.setScalar(0.018 + drag * (0.165 + 0.115 * h1) + age * 0.048 + 0.025 * h3);
      sp.material.rotation = h2 * TAU + age * (h1 - 0.5) * 1.5;
      sp.material.color.lerpColors(COL_PUFF_DARK, COL_PUFF_LIT, clamp(0.25 + h1 * 0.55 + drag * 0.2, 0, 1));
      sp.material.opacity = 0.135 * smooth(age / 0.24) * (1 - 0.28 * smooth((age - 2.0) / 1.2));
    }

    renderer.render(scene, camera);
  }

  function dispose() {
    if (boxCigGeo) boxCigGeo.dispose();
    for (const d of disposables) d.dispose?.();
    renderer.renderLists?.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss?.();
    canvas.remove();
  }

  return { canvas, resize, render, dispose };
}
