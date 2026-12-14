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

// 箱正面の実物画像（利用者が用意した日本版パッケージ正面をそのまま貼る）
const PACK_FACE_DATA =
  'UklGRnzRAABXRUJQVlA4IHDRAAAQVwKdASqUAY4CPlEgjUQjoiMWys7cOAUEtjVNhtwMgcD6PMLn0gYcNATgbXZgkIZ/levLi/0p' +
  '+B/vf9+/1f+O/dL5i+L+v70L9y/xH+x/wP/r/2n24fwu7fr76M/eV87/Y/+d/i/9Z/4P8r////h9z/8n/4f8d/pvgn/RP8P/5/9N' +
  '++n0Bfq1/0v8T/qv/R/pPpJ/v/2s9yv90/5X5o/AL+rf6X/0f7396vlZ/13/x/2Puf/r/+2/bn/U/IL/Tv77/1fzu+b7/v//P3If' +
  '8v/0v/r/0PgM/on+b/8H+9/e343v/r/yP+P///pP/tH/R//H/N/3/yP/tD/5P9J+//yAf/320v4B//Olv9O8rH0X7deGv5P9F/e/' +
  '77/mv89/b/2v+Vf/Z/yPm06x/6X+Z9R/5R9mPwv91/x//F/un73feT+v/1/+k/dP/M+yPyj/sv8V+5f+p+Qv8k/mn96/vH7df2n9' +
  '9PtC/I7ojhv99+1nsF+5f2f/uf4305PtP2S9ff1T/Kf+f/JfAP/Pf7d/4f8Z7j+EP7N7A/kzf5H/m/1n/B/ab4Y/Vn/Z/1H5N/Yx' +
  '/RP7j/tv8l/mv2LQ6QygN8sY3jG28wM+ziMZrJkRxyCvNJiQxCqNU9cUvVP4pmfAHGChHDUedB0W8VrKj/PzvsdvaabGgui0EOS2' +
  'yt9VY8wuWABKwGBV/KcYm84yyEaOS9J415498/fTK6eXRWmMqMdSrD2fIeW8LXGLeTYh4TjUtJP2kqIMJ9yboyKlLxFdtZylJI8w' +
  '3Tv/PBTEQ1miXPjPbbgDMQrn4lZlI1GQx/9oy9ntxQq8cxvJBclcV45ENMagMrZq9xBLNRdaxLsQbApd3SUgwqoBWyBIzjouNcQU' +
  '8TyBFFpynKFUwy13+rkcgyDFxDhtxuNmrEIimoIfDcQY1A5P/MveDbqEJ9NwIHhet7RGwfmKJam6OC3AY5X56xBZvCXJ43xuP0Xo' +
  'nITXjIKsooLj3v76zTGXlPwd2GOlGBy9eOYz5ADau3zpe6+1VBJ/VvZm2hxqmiydY4ysq/+y7ENURNxBIoqh59ZcClhv/k2B3vAd' +
  'B3Ii2/gtI/sUdg3fy0DPcpVvooAHmyfTg39n6+x2HEg4jI5KnEGihvcjONLx+lZHDTKtfwnln7LUV9xrHT2TElFcD9XclXfgABIE' +
  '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' +
  'fikjVVHefCNgAAA=' ;
let packFaceImage = null;
async function loadPackFaceImage() {
  if (packFaceImage) return;
  const img = new Image();
  img.src = 'data:image/webp;base64,' + PACK_FACE_DATA;
  await img.decode();
  packFaceImage = img;
}
let packFacePhotoCanvas = null;
function makePackFaceCanvas() {
  if (!packFaceImage) return makePackFaceCanvasDrawn();
  if (packFacePhotoCanvas) return packFacePhotoCanvas;
  const W = 1024;
  const H = Math.round((W * BH) / BW);
  const [c, g] = canvasOf(W, H);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(packFaceImage, 0, 0, W, H);
  packFacePhotoCanvas = c;
  return c;
}

// 箱の正面アート（日本版アメリカンスピリット ターコイズの実物配置）
// フリップトップの蓋と正面で1枚の絵がつながるよう、全面を描いてから上下に切り分ける
let packFaceCanvas = null;
function makePackFaceCanvasDrawn() {
  if (packFaceCanvas) return packFaceCanvas;
  const W = 1024;
  const H = Math.round((W * BH) / BW); // 箱全体（蓋＋正面）の高さ
  const [c, g] = canvasOf(W, H);
  const INK = '#101214';
  const CREAM = '#F3ECDC';
  const RED = '#D93A22';
  const fontBase = '"Arial Narrow", "Helvetica Neue Condensed", "Arial Black", "Noto Sans JP", sans-serif';
  const jpBase = '"Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif';

  fillTurquoisePaper(g, W, H, 101);

  // 上部ロゴ（NATURAL は赤、AMERICAN / SPIRIT は黒の縦長文字）
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const logo = (text, y, size, color, scaleX) => {
    g.save();
    g.translate(W * 0.5, y);
    g.scale(scaleX, 1);
    g.font = `900 ${size}px ${fontBase}`;
    g.fillStyle = color;
    g.fillText(text, 0, 0);
    g.restore();
  };
  logo('N A T U R A L', H * 0.055, 74, RED, 0.92);
  logo('AMERICAN', H * 0.125, 118, INK, 0.78);
  logo('SPIRIT', H * 0.205, 150, INK, 0.82);

  // 赤い太陽（右寄り、右端で切れる）
  const cx = W * 0.685;
  const cy = H * 0.385;
  const sr = W * 0.235;
  g.beginPath();
  g.arc(cx, cy, sr, 0, TAU);
  g.fillStyle = RED;
  g.fill();

  // 太陽の中の人物シルエット（左向きの横顔・羽根飾り・長いパイプ）
  g.save();
  g.beginPath();
  g.arc(cx, cy, sr, 0, TAU);
  g.clip();
  g.translate(cx, cy);
  const u = sr / 100;
  g.scale(u, u);
  g.fillStyle = INK;
  // 羽根飾り（後頭部から右下へ扇状に）
  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const ang = lerp(-24, 58, t) * (Math.PI / 180);
    g.save();
    g.translate(16, -34);
    g.rotate(ang);
    g.beginPath();
    g.moveTo(0, -6);
    g.quadraticCurveTo(52, -10, 88, 0);
    g.quadraticCurveTo(52, 9, 0, 6);
    g.closePath();
    g.fill();
    g.strokeStyle = CREAM;
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(8, 0);
    g.lineTo(80, 0);
    g.stroke();
    g.restore();
  }
  // 頭部と肩のシルエット
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(-34, -52); // 額
  g.quadraticCurveTo(-44, -38, -42, -26);
  g.lineTo(-52, -12); // 鼻
  g.lineTo(-42, -8);
  g.lineTo(-46, 0); // 唇
  g.lineTo(-40, 6);
  g.quadraticCurveTo(-44, 16, -34, 22); // 顎
  g.quadraticCurveTo(-22, 30, -18, 44); // 首
  g.lineTo(-30, 100); // 胸
  g.lineTo(70, 100);
  g.quadraticCurveTo(52, 40, 40, 6); // 背中
  g.quadraticCurveTo(34, -34, 8, -52); // 後頭部
  g.quadraticCurveTo(-14, -64, -34, -52);
  g.closePath();
  g.fill();
  // 額のバンドと目
  g.fillStyle = CREAM;
  g.save();
  g.translate(-16, -44);
  g.rotate(0.32);
  g.fillRect(-26, -4, 52, 8);
  g.fillStyle = RED;
  for (let i = -2; i <= 2; i++) {
    g.beginPath();
    g.moveTo(i * 10, -3);
    g.lineTo(i * 10 + 4, 0);
    g.lineTo(i * 10, 3);
    g.lineTo(i * 10 - 4, 0);
    g.closePath();
    g.fill();
  }
  g.restore();
  g.fillStyle = CREAM;
  g.fillRect(-36, -24, 9, 3);
  // 首飾り
  g.strokeStyle = CREAM;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(-2, 34, 22, 0.25, Math.PI - 0.5);
  g.stroke();
  g.restore();

  // 長いパイプ（口元から左へ伸び、左端に火皿。太陽の外まで出る）
  g.save();
  g.translate(cx, cy);
  g.scale(u, u);
  g.strokeStyle = '#E8E2D2';
  g.lineWidth = 5;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-44, 2);
  g.lineTo(-128, -14);
  g.stroke();
  g.strokeStyle = INK;
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(-44, 5);
  g.lineTo(-126, -11);
  g.stroke();
  // 火皿
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(-138, -30);
  g.lineTo(-118, -30);
  g.lineTo(-122, -12);
  g.lineTo(-134, -12);
  g.closePath();
  g.fill();
  g.fillStyle = CREAM;
  g.fillRect(-136, -33, 16, 4);
  // 煙
  g.strokeStyle = 'rgba(243,236,220,0.9)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(-128, -38);
  g.bezierCurveTo(-138, -54, -118, -62, -128, -80);
  g.stroke();
  // パイプを持つ手
  g.fillStyle = INK;
  g.beginPath();
  g.ellipse(-84, 6, 13, 9, -0.4, 0, TAU);
  g.fill();
  g.restore();

  // 左側の英文
  g.textAlign = 'left';
  g.fillStyle = INK;
  g.font = `800 37px ${fontBase}`;
  g.fillText('MADE WITH', W * 0.055, H * 0.335);
  g.fillText('ORGANIC TOBACCO', W * 0.055, H * 0.362);
  g.fillText('100% ADDITIVE-FREE', W * 0.055, H * 0.389);

  // 太陽の下の区切り線
  g.fillStyle = CREAM;
  g.fillRect(W * 0.045, H * 0.445, W * 0.91, 5);

  // 健康警告文（白文字・下半分いっぱい）
  g.fillStyle = '#FFFFFF';
  g.font = `700 74px ${jpBase}`;
  const warn = [
    'たばこの煙は、子供の健',
    '康にも悪影響を及ぼしま',
    'す。たばこの誤飲を防ぐ',
    'ため、乳幼児の手が届か',
    'ない所に保管・廃棄を。',
  ];
  warn.forEach((line, i) => {
    g.fillText(line, W * 0.045, H * (0.505 + i * 0.062));
  });

  // 下部の注記
  g.font = `600 30px ${jpBase}`;
  const note = [
    '「additive-free」、「無添加」、「natural」、',
    '「organic」の表現は、健康への悪影響が他製品',
    'より小さいことを意味するものではありません。',
  ];
  note.forEach((line, i) => {
    g.fillText(line, W * 0.045, H * (0.845 + i * 0.032));
  });

  packFaceCanvas = c;
  return c;
}

// 正面テクスチャ（全面アートの下側＝正面の高さ分）
function makeFrontTexture() {
  const face = makePackFaceCanvas();
  const W = 1024;
  const H = Math.round((W * BHF) / BW);
  const [c, g] = canvasOf(W, H);
  const top = face.height - H;
  g.drawImage(face, 0, top, W, H, 0, 0, W, H);
  return c;
}

// 蓋正面のテクスチャ（全面アートの上側＝蓋の高さ分）
function makeLidFrontTexture() {
  const face = makePackFaceCanvas();
  const W = 512;
  const H = Math.round((W * (BH - BHF)) / BW);
  const [c, g] = canvasOf(W, H);
  g.drawImage(face, 0, 0, face.width, face.height - Math.round((face.width * BHF) / BW), 0, 0, W, H);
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
  await loadPackFaceImage().catch(() => {}); // 箱正面の実物画像（失敗時は描画版に落とす）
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
