// 遠景シーン（ドットアニメーション全面刷新版）。
// DOM・localStorage・Date.now() は一切参照せず、drawScene(ctx, w, h, { band, frame, smoke }) のみを公開する。
// 静的な空・地形は OffscreenCanvas にキャッシュし、焚き火の照り返しや煙のパフもディザ済みスタンプを使い回す。
// 人物は胴体・頭・脚・関節付きの腕を同一の SpriteBuffer に合成してから一括で1pxアウトラインとリムライトを付ける。

// ---------- 基本ユーティリティ ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

// 4×4 Bayer ディザ行列
const BAYER = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];
const bayer = (x, y) => (BAYER[((y & 3) << 2) | (x & 3)] + 0.5) / 16;

function hs(a, b = 0) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vnoise(x, s) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hs(i, s) * (1 - u) + hs(i + 1, s) * u;
}

function vn2(x, y, s) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hs(xi * 7 + s, yi);
  const b = hs(xi * 7 + 7 + s, yi);
  const c = hs(xi * 7 + s, yi + 1);
  const d = hs(xi * 7 + 7 + s, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

const rgbCache = new Map();
function rgb(c) {
  let v = rgbCache.get(c);
  if (!v) {
    const n = parseInt(c.slice(1), 16);
    v = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    rgbCache.set(c, v);
  }
  return v;
}

function hex(r, g, b) {
  const q = (v) => Math.round(clamp(v, 0, 255));
  return '#' + ((1 << 24) | (q(r) << 16) | (q(g) << 8) | q(b)).toString(16).slice(1);
}

const mixCache = new Map();
function mix(a, b, t) {
  const qt = Math.round(clamp(t, 0, 1) * 20) / 20;
  const key = a + b + qt;
  let out = mixCache.get(key);
  if (!out) {
    const A = rgb(a);
    const B = rgb(b);
    out = hex(A[0] + (B[0] - A[0]) * qt, A[1] + (B[1] - A[1]) * qt, A[2] + (B[2] - A[2]) * qt);
    if (mixCache.size > 512) mixCache.clear();
    mixCache.set(key, out);
  }
  return out;
}

function fillR(ctx, c, x, y, w = 1, h = 1) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function fillEllipse(ctx, cx, cy, rx, ry, c) {
  cx = Math.round(cx);
  cy = Math.round(cy);
  rx = Math.round(rx);
  ry = Math.round(ry);
  ctx.fillStyle = c;
  if (rx <= 0 || ry <= 0) {
    ctx.fillRect(cx, cy, 1, 1);
    return;
  }
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.45)) ** 2)));
    ctx.fillRect(cx - half, cy + dy, half * 2 + 1, 1);
  }
}

function drawDitherEllipseDirect(ctx, cx, cy, rx, ry, c, density) {
  cx = Math.round(cx);
  cy = Math.round(cy);
  rx = Math.round(rx);
  ry = Math.round(ry);
  ctx.fillStyle = c;
  for (let dy = -ry; dy <= ry; dy++) {
    const ny = dy / (ry + 0.5);
    const maxDx = Math.floor(rx * Math.sqrt(Math.max(0, 1 - ny * ny)));
    const y = cy + dy;
    const row = (y & 3) << 2;
    for (let dx = -maxDx; dx <= maxDx; dx++) {
      const nx = dx / (rx + 0.5);
      const falloff = 1 - Math.sqrt(nx * nx + ny * ny);
      if (falloff * density > (BAYER[row | ((cx + dx) & 3)] + 0.5) / 16) {
        ctx.fillRect(cx + dx, y, 1, 1);
      }
    }
  }
}

// プリレンダリング済みディザ楕円スタンプ（毎フレームの fillRect ループを回避）
const stampCache = new Map();
function drawDitherStamp(ctx, cx, cy, rx, ry, col, density) {
  rx = Math.max(1, Math.round(rx));
  ry = Math.max(1, Math.round(ry));
  const qd = Math.round(clamp(density, 0, 1) * 10) / 10;
  if (qd <= 0) return;
  if (typeof OffscreenCanvas === 'undefined') {
    drawDitherEllipseDirect(ctx, cx, cy, rx, ry, col, qd);
    return;
  }
  const key = `${rx}|${ry}|${col}|${qd}`;
  let oc = stampCache.get(key);
  if (!oc) {
    oc = new OffscreenCanvas(rx * 2 + 1, ry * 2 + 1);
    const sctx = oc.getContext('2d');
    drawDitherEllipseDirect(sctx, rx, ry, rx, ry, col, qd);
    if (stampCache.size >= 160) stampCache.clear();
    stampCache.set(key, oc);
  }
  ctx.drawImage(oc, Math.round(cx) - rx, Math.round(cy) - ry);
}

// 4×4 Bayer ディザ縦グラデーション
function ditherGradY(ctx, cols, y0, y1, w) {
  const n = cols.length;
  const span = Math.max(1, y1 - y0);
  for (let y = y0; y < y1; y++) {
    const p = ((y - y0) / span) * (n - 1);
    const i = Math.min(n - 2, Math.floor(p));
    const f = p - i;
    const cA = cols[i];
    const cB = cols[i + 1];
    ctx.fillStyle = cA;
    ctx.fillRect(0, y, w, 1);
    if (f > 0.05) {
      ctx.fillStyle = cB;
      if (f >= 0.95) {
        ctx.fillRect(0, y, w, 1);
      } else {
        const row = (y & 3) << 2;
        for (let x = 0; x < w; x++) {
          if (f > (BAYER[row | (x & 3)] + 0.5) / 16) ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }
}

// ---------- SpriteBuffer（胴体と腕を統合合成してから輪郭・リムライトを付与） ----------
function createBuf(w, h) {
  const data = new Array(w * h).fill(null);
  const inB = (x, y) => x >= 0 && x < w && y >= 0 && y < h;
  const buf = {
    w,
    h,
    clear() {
      data.fill(null);
    },
    get(x, y) {
      x = Math.round(x);
      y = Math.round(y);
      return inB(x, y) ? data[y * w + x] : null;
    },
    put(x, y, col) {
      x = Math.round(x);
      y = Math.round(y);
      if (col && inB(x, y)) data[y * w + x] = col;
    },
    putIfEmpty(x, y, col) {
      x = Math.round(x);
      y = Math.round(y);
      if (col && inB(x, y) && !data[y * w + x]) data[y * w + x] = col;
    },
    rect(x, y, rw, rh, col) {
      for (let dy = 0; dy < rh; dy++) {
        for (let dx = 0; dx < rw; dx++) buf.put(x + dx, y + dy, col);
      }
    },
    stamp(rows, ox, oy, pal, flip = false) {
      const rh = rows.length;
      const rw = rows[0].length;
      for (let j = 0; j < rh; j++) {
        const row = rows[j];
        for (let i = 0; i < rw; i++) {
          const ch = row[flip ? rw - 1 - i : i];
          if (ch === '.') continue;
          const col = pal[ch];
          if (col) buf.put(ox + i, oy + j, col);
        }
      }
    },
    // 整数 Bresenham 線分
    pxLine(x0, y0, x1, y1, col) {
      x0 = Math.round(x0);
      y0 = Math.round(y0);
      x1 = Math.round(x1);
      y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0);
      const dy = Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1;
      const sy = y0 < y1 ? 1 : -1;
      let err = dx - dy;
      while (true) {
        buf.put(x0, y0, col);
        if (x0 === x1 && y0 === y1) break;
        const e2 = err * 2;
        if (e2 > -dy) { err -= dy; x0 += sx; }
        if (e2 < dx) { err += dx; y0 += sy; }
      }
    },
    // 2px厚の立体スリーブ線分（上/前を明るく、下/奥を暗く、ポンチョ境界に1pxの暗い折り目を添える）
    armSeg(x0, y0, x1, y1, hi, base, dk, fold = null, flip = false) {
      const dx = Math.abs(x1 - x0);
      const dy = Math.abs(y1 - y0);
      const steps = Math.max(dx, dy, 1);
      const horiz = dx >= dy;
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(lerp(x0, x1, i / steps));
        const y = Math.round(lerp(y0, y1, i / steps));
        if (horiz) {
          if (fold && i > 0 && i < steps) buf.put(x, y - 1, fold);
          buf.put(x, y, hi);
          buf.put(x, y + 1, i === steps ? dk : base);
        } else {
          const front = flip ? 1 : -1;
          if (fold && i > 0 && i < steps) buf.put(x - front, y, fold);
          buf.put(x + front, y, hi);
          buf.put(x, y, i === 0 ? base : dk);
        }
      }
    },
    flush(ctx, dx, dy, { outline = '#130B0D', rim = null, rimSide = -1, rimAmt = 0.5 } = {}) {
      dx = Math.round(dx);
      dy = Math.round(dy);
      if (outline) {
        ctx.fillStyle = outline;
        for (let y = -1; y <= h; y++) {
          for (let x = -1; x <= w; x++) {
            if (buf.get(x, y)) continue;
            if (buf.get(x - 1, y) || buf.get(x + 1, y) || buf.get(x, y - 1) || buf.get(x, y + 1)) {
              ctx.fillRect(dx + x, dy + y, 1, 1);
            }
          }
        }
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let c = data[y * w + x];
          if (!c) continue;
          if (rim && rimAmt > 0.05) {
            const sideOpen = !buf.get(x + rimSide, y);
            const diagOpen = !buf.get(x, y - 1) && !buf.get(x + rimSide, y - 1);
            if (sideOpen || diagOpen) {
              c = mix(c, rim, sideOpen ? rimAmt : rimAmt * 0.6);
            }
          }
          ctx.fillStyle = c;
          ctx.fillRect(dx + x, dy + y, 1, 1);
        }
      }
    },
  };
  return buf;
}

const charBuf = createBuf(32, 32);
const propBuf = createBuf(20, 16);
const sleepBuf = createBuf(36, 18);

// ---------- 11時間帯パレット ----------
const BANDS = {
  dawn: {
    near: true, dir: -1,
    sky: ['#0E142E', '#1E244A', '#3E3766', '#6F4C74', '#B26E78', '#E49C7A', '#F4C496'],
    hzc: '#E49C7A', mist: '#8D6A8A', fog: 0.45,
    sun: { x: 0.27, dy: 3, r: 7, core: '#FFEAC0', glow: '#E88B68', glowR: 44 },
    moon: null, stars: 26, starY: 0.52, mw: 0,
    clouds: ['#393058', '#6B4E73', '#E8A582'],
    mesa: ['#8D565C', '#563852', '#2E2242', '#B8746A'], rim: '#F2AE82',
    ground: ['#5E435A', '#43314A', '#2B213A'], river: '#B98386',
    hill: { top: '#5D3D52', lit: '#774C5C', base: '#3C2840', dk: '#24182E', ol: '#130C1C', rim: '#E89D7A', soil: '#563A4C', soilHi: '#6E4B5B', grass: ['#9E7B58', '#684F44'] },
    outline: '#160E1C', pose: 'situp',
    fire: { level: 0, glow: 0.42, smoke: 'thin', sparks: false },
    rimFire: '#E8833A', birds: 0, shimmer: false, breath: '#EFEBF6',
  },
  early: {
    near: true, dir: -1,
    sky: ['#3A5D8F', '#5E82AE', '#8EA8C4', '#C9BFBE', '#ECC2A2', '#F7B47E'],
    hzc: '#F4BC8E', mist: '#F0D0BE', fog: 0.85,
    sun: { x: 0.22, dy: -1, r: 7, core: '#FFF3CE', glow: '#F8BA80', glowR: 38 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#9B97AE', '#D4C2C2', '#FFE0BA'],
    mesa: ['#C98160', '#965F58', '#654450', '#E4A57B'], rim: '#FFD39B',
    ground: ['#C4947B', '#9D6E60', '#734F4C'], river: '#F2CFAF',
    hill: { top: '#8E5854', lit: '#B3715F', base: '#623B43', dk: '#3F2533', ol: '#22131F', rim: '#FFD29B', soil: '#8A5A54', soilHi: '#A87163', grass: ['#C89B56', '#88653C'] },
    outline: '#1F1218', pose: 'pack',
    fire: { level: 0, glow: 0.3, smoke: 'thin', sparks: false },
    rimFire: '#E07832', birds: 1, shimmer: false, breath: '#FAF4EC',
  },
  morning: {
    near: false, dir: -1,
    sky: ['#4E8EC8', '#6FA9D8', '#98C4E2', '#CEDAD0', '#F0D2AE', '#F6BF92'],
    hzc: '#F2C9A4', mist: '#F4D8C0', fog: 0.35,
    sun: { x: 0.22, dy: -9, r: 7, core: '#FFF5D2', glow: '#F8CFA0', glowR: 34 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#C8BDC0', '#EAE0D8', '#FFF2E0'],
    mesa: ['#D68252', '#AA6244', '#7B493D', '#EAB07D'], rim: '#FFE0B2',
    ground: ['#E4BE8F', '#CE9D6D', '#B17D50', '#8F603C'], road: ['#F0D6A8', '#C9A272'],
    cactus: ['#5F723B', '#3E4D28'], outline: '#241712',
    cast: [1, 13], birds: 2, shimmer: false, breath: '#F8F4EE',
  },
  forenoon: {
    near: false, dir: -1,
    sky: ['#2D78C0', '#4A92D2', '#70B0E0', '#9CCCEB', '#CBE4F2'],
    hzc: '#CFE6F2', mist: '#DCEEF6', fog: 0.15,
    sun: { x: 0.38, yf: 0.16, r: 6, core: '#FFF9D8', glow: '#E6F2FA', glowR: 26 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#9DBCD2', '#DCEAF2', '#FFFFFF'],
    mesa: ['#D37444', '#A85738', '#753D32', '#E8AA74'], rim: null,
    ground: ['#E2BD86', '#CC9B64', '#B07B48', '#8D5D35'], road: ['#EED6A6', '#C69E6B'],
    cactus: ['#587033', '#394B22'], outline: '#241712',
    cast: [1, 7], birds: 2, shimmer: false, breath: '#FFFFFF',
  },
  noon: {
    near: false, dir: 1,
    sky: ['#1F6BB8', '#3582CA', '#559CDA', '#7EB9E6', '#AED6F0', '#D4EAF7'],
    hzc: '#D2E9F5', mist: '#E0F0F8', fog: 0.1,
    sun: { x: 0.72, yf: 0.1, r: 6, core: '#FFFCE2', glow: '#EAF6FF', glowR: 24 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#98B8CE', '#DCEBF4', '#FFFFFF'],
    mesa: ['#D66E3C', '#AC5232', '#7A3A2D', '#ECAE74'], rim: null,
    ground: ['#E5BE82', '#CE9A5E', '#B37942', '#905B30'], road: ['#F2DAAC', '#C89E68'],
    cactus: ['#526C2E', '#35481E'], outline: '#241712',
    cast: [0, 5], birds: 1, shimmer: true, breath: '#FFFFFF',
  },
  afternoon: {
    near: false, dir: 1,
    sky: ['#2F72B4', '#4F8EC6', '#7BAED4', '#B2CACE', '#E2D4B6', '#F0CFA0'],
    hzc: '#ECD2AC', mist: '#F0DEC0', fog: 0.18,
    sun: { x: 0.84, yf: 0.19, r: 7, core: '#FFF4CA', glow: '#F7DCAA', glowR: 30 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#B2B0B4', '#E6DEC8', '#FFF8E6'],
    mesa: ['#D8733E', '#A85234', '#723A30', '#EDAF72'], rim: '#FFE4AE',
    ground: ['#E2B57A', '#C89056', '#AA6E3C', '#86512B'], road: ['#EED19D', '#C2945E'],
    cactus: ['#5C6D32', '#3B4820'], outline: '#241712',
    cast: [-1, 10], birds: 2, shimmer: true, breath: '#FFF9F0',
  },
  dusk: {
    near: true, dir: -1,
    sky: ['#3B3566', '#6A4772', '#A85E6B', '#DC815A', '#F2AD66', '#FAD58E'],
    hzc: '#F4B66E', mist: '#BA7E86', fog: 0.25,
    sun: { x: 0.28, dy: -12, r: 8, core: '#FFF2C0', glow: '#F6A458', glowR: 46 },
    moon: null, stars: 0, starY: 0, mw: 0,
    clouds: ['#563F6B', '#985E70', '#F8BC74'],
    mesa: ['#9A4D4E', '#67364A', '#3B203B', '#C8725A'], rim: '#FFC070',
    ground: ['#8C5258', '#683C4C', '#46283D'], river: '#F0AE74',
    hill: { top: '#6D3546', lit: '#964C4F', base: '#482236', dk: '#2B1426', ol: '#160916', rim: '#FFB868', soil: '#6A3844', soilHi: '#8A4E4E', grass: ['#C88E4A', '#825532'] },
    outline: '#160A12', pose: 'crouch',
    fire: { level: 1, glow: 0.65, smoke: 'camp', sparks: true },
    rimFire: '#FFA042', birds: 2, shimmer: false, breath: '#FFECD8',
  },
  sunset: {
    near: true, dir: -1,
    sky: ['#1F1B44', '#3D275B', '#6A3362', '#A4435C', '#D65C44', '#EE8440', '#F9BF66'],
    hzc: '#F29A4E', mist: '#925B7E', fog: 0.28,
    sun: { x: 0.33, dy: -2, r: 9, core: '#FFF1B8', glow: '#F27C3E', glowR: 52 },
    moon: null, stars: 4, starY: 0.26, mw: 0,
    clouds: ['#3D2856', '#7C3E62', '#F89F58'],
    mesa: ['#7E3A48', '#522742', '#2E1632', '#B2564E'], rim: '#FFA252',
    ground: ['#6D3C4E', '#4F2B42', '#331B32'], river: '#F49E5A',
    hill: { top: '#59273D', lit: '#813A46', base: '#3A1A30', dk: '#220E21', ol: '#110612', rim: '#F8964A', soil: '#582B3C', soilHi: '#753D46', grass: ['#B87C40', '#74482C'] },
    outline: '#140810', pose: 'cook',
    fire: { level: 3, glow: 1.15, smoke: 'cook', sparks: true },
    rimFire: '#FFB24A', birds: 1, shimmer: false, breath: '#FFF0DC',
  },
  night: {
    near: true, dir: -1,
    sky: ['#0E1430', '#181E44', '#282858', '#423262', '#643E62'],
    hzc: '#643E62', mist: '#483562', fog: 0.2,
    sun: { x: 0.3, dy: 6, r: 0, core: '#000000', glow: '#A85862', glowR: 42 },
    moon: null, stars: 34, starY: 0.65, mw: 0.35,
    clouds: ['#181D3E', '#2D2A54', '#764B6C'],
    mesa: ['#3E2F54', '#2A2142', '#18142E', '#573D5E'], rim: '#8C628A',
    ground: ['#32284A', '#241D3A', '#171329'], river: '#604568',
    hill: { top: '#2E2648', lit: '#43355C', base: '#1E1A36', dk: '#121024', ol: '#090714', rim: '#8E6A96', soil: '#2F2746', soilHi: '#3F3459', grass: ['#786C58', '#4C453E'] },
    outline: '#0D0916', pose: 'eat',
    fire: { level: 2, glow: 1.0, smoke: 'camp', sparks: true },
    rimFire: '#FFA640', birds: 0, shimmer: false, breath: '#EAE8F6',
  },
  late: {
    near: true, dir: 1,
    sky: ['#050918', '#0A1229', '#101C3B', '#17284E', '#243B68'],
    hzc: '#263E6B', mist: '#2C4474', fog: 0.18,
    sun: null, moon: { x: 0.74, yf: 0.28, r: 7 },
    stars: 98, starY: 0.96, mw: 0.95,
    clouds: ['#0D162E', '#182648', '#3B5282'],
    mesa: ['#25365C', '#192646', '#0F1830', '#384F7D'], rim: '#5E7AA8',
    ground: ['#1D2C4F', '#14203C', '#0C1428'], river: '#5B76A8',
    hill: { top: '#1E2C50', lit: '#2F4370', base: '#141E3A', dk: '#0C1328', ol: '#060916', rim: '#8BA8D8', soil: '#202E52', soilHi: '#2C3F6B', grass: ['#727B64', '#485046'] },
    outline: '#080B18', pose: 'sleep',
    fire: { level: 1, glow: 0.85, smoke: 'camp', sparks: true },
    rimFire: '#F59338', birds: 0, shimmer: false, breath: '#E4ECF8',
  },
  midnight: {
    near: true, dir: 1,
    sky: ['#02040B', '#050918', '#09102A', '#0F193E', '#172654'],
    hzc: '#192958', mist: '#1D2F5E', fog: 0.14,
    sun: null, moon: null,
    stars: 195, starY: 0.98, mw: 1.9,
    clouds: null,
    mesa: ['#192544', '#101933', '#090F22', '#283A64'], rim: '#486090',
    ground: ['#131D38', '#0C1429', '#070C1B'], river: '#3A4F7D',
    hill: { top: '#131D36', lit: '#1F2E52', base: '#0C1326', dk: '#070B18', ol: '#03050C', rim: '#5E78A8', soil: '#15203A', soilHi: '#1E2C4E', grass: ['#545E52', '#343B38'] },
    outline: '#060812', pose: 'sleep',
    fire: { level: 0, glow: 0.38, smoke: 'thin', sparks: false },
    rimFire: '#D96D2B', birds: 0, shimmer: false, breath: '#DCE6F8',
  },
};

// 共通の人物・装備カラーパレット（ポンチョの緑と袖の茶色を明確に分離）
const CP = {
  H: '#6F4B32', // 帽子ハイライト
  h: '#4A2F1F', // 帽子ベース・影
  b: '#2A1A12', // 帽子バンド・濃い影
  S: '#E2A578', // 肌ハイライト
  s: '#B87B54', // 肌影
  Q: '#C94A34', // 赤バンダナ明
  q: '#8F2E20', // 赤バンダナ暗
  T: '#8FA36E', // オリーブポンチョ明
  R: '#697D54', // オリーブポンチョ基本
  r: '#4A5A3B', // オリーブポンチョ暗
  y: '#CBA76C', // ポンチョ裾の織り縞
  A: '#BF8558', // 袖ハイライト（茶フランネル）
  C: '#9B643E', // 袖ベース
  c: '#6B4127', // 袖影・肘の折り目
  f: '#2A1A12', // 腕とポンチョを分ける1px折り目
  a: '#7A4D30', // 奥の腕（明）
  d: '#54331E', // 奥の腕（暗）
  L: '#5B6B8C', // パンツ膝ハイライト
  N: '#424F6B', // パンツ基本
  n: '#2C354A', // パンツ影
  v: '#5A4333', // ブーツハイライト
  B: '#34271F', // ブーツ基本
  K: '#8D7047', // バックパック基本
  k: '#5E492D', // バックパック影
  g: '#CCB074', // バックル・革紐
  M: '#CDD4DC', // マグ・器（明）
  m: '#7C8590', // マグ・器（中）
  e: '#48505A', // マグ・器（暗）
  u: '#DC7228', // 温かい飲み物・シチュー
  W: '#946A40', // 棒・枝（明）
  w: '#5E3E22', // 棒・枝（暗）
};

// ---------- ジオメトリ ----------
function ridgeLine(w, h) {
  const pts = [
    [0.18, 1.03], [0.30, 0.98], [0.38, 0.91], [0.45, 0.82],
    [0.50, 0.76], [0.57, 0.74], [0.69, 0.73], [0.80, 0.71], [0.89, 0.67], [1.0, 0.65],
  ];
  const arr = new Int16Array(w);
  for (let x = 0; x < w; x++) {
    const fx = x / w;
    let i = 0;
    while (i < pts.length - 2 && fx > pts[i + 1][0]) i++;
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const t = clamp((fx - x0) / (x1 - x0), 0, 1);
    const s = t * t * (3 - 2 * t);
    const jag = Math.round((vnoise(x / 8, 21) - 0.5) * 3) + (vnoise(x / 3, 22) > 0.72 ? -1 : 0);
    arr[x] = Math.round(lerp(y0, y1, s) * h) + jag;
  }
  return arr;
}

function makeGeom(band, w, h) {
  const B = BANDS[band];
  const hz = Math.round(h * 0.41);
  const Z = { band, B, w, h, hz, u: hz / 160, near: B.near };
  Z.roadX = (y) => {
    const t = clamp((y - hz) / (h - hz), 0, 1);
    return w * (0.60 - 0.24 * t) + Math.sin(t * 5.8 + 0.5) * w * 0.08 * Math.min(1, t * 1.4);
  };
  Z.roadHalf = (y) => 0.6 + 11.5 * Math.pow(clamp((y - hz) / (h - hz), 0, 1), 1.35);
  Z.riverX = (y) => {
    const t = clamp((y - hz) / (h - hz), 0, 1);
    return w * (0.48 - 0.40 * Math.pow(t, 1.1)) + Math.sin(t * 9.2 + 0.7) * w * 0.055 * Math.min(1, t * 2);
  };
  if (Z.near) {
    Z.ry = ridgeLine(w, h);
    Z.fx = Math.round(w * 0.56);
    Z.fy = Math.round(h * 0.79);
  }
  return Z;
}

function getStars(Z) {
  if (Z._stars) return Z._stars;
  const B = Z.B;
  const rnd = mulberry32(7331);
  const out = [];
  const mx = B.moon ? Math.round(Z.w * B.moon.x) : -99;
  const my = B.moon ? Math.round(Z.h * B.moon.yf) : -99;
  const ymax = Math.round((Z.hz - 5) * (B.starY || 1));
  for (let i = 0; i < B.stars; i++) {
    const x = Math.floor(rnd() * Z.w);
    const y = Math.floor(rnd() * ymax);
    if (Math.abs(x - mx) < 12 && Math.abs(y - my) < 12) continue;
    const r = rnd();
    const b = r < 0.55 ? 0 : r < 0.87 ? 1 : 2;
    const tint = r > 0.94 ? '#FFE4B8' : r > 0.87 ? '#C8E2FF' : '#EEF4FF';
    out.push({ x, y, b, tint, i });
  }
  Z._stars = out;
  return out;
}

// ---------- 静的レイヤー：空 ----------
function paintSky(ctx, Z) {
  const { w, h, hz, B } = Z;
  ditherGradY(ctx, B.sky, 0, hz + 4, w);

  // 天の川（midnight は月なしで濃い斜めの帯）
  if (B.mw > 0) {
    const hw = Math.round(20 + B.mw * 11);
    const c1 = '#263B70';
    const c2 = '#4F6BA8';
    const c3 = '#9CB6EA';
    const c4 = '#DCE8FF';
    for (let y = 0; y < hz - 3; y++) {
      const cx = w * (0.12 + 0.60 * (y / hz)) + Math.sin(y / 11) * 6;
      for (let x = Math.max(0, Math.round(cx - hw)); x < Math.min(w, Math.round(cx + hw)); x++) {
        const d = Math.abs(x - cx) / hw;
        const n = vn2(x / 7, y / 7, 13) * 0.65 + vn2(x / 3, y / 3, 29) * 0.35;
        const v = (1 - d * d) * n * B.mw;
        if (v > 1.02 && bayer(x, y) < 0.45) fillR(ctx, c4, x, y);
        else if (v > 0.72 && bayer(x, y) < 0.55) fillR(ctx, c3, x, y);
        else if (v > 0.44 && bayer(x, y) < 0.6) fillR(ctx, c2, x, y);
        else if (v > 0.24 && bayer(x, y) < 0.55) fillR(ctx, c1, x, y);
      }
    }
  }

  // 星
  if (B.stars > 0) {
    for (const s of getStars(Z)) {
      const col = s.b === 0 ? '#5C6F98' : s.b === 1 ? '#9FB4DA' : s.tint;
      fillR(ctx, col, s.x, s.y);
      if (s.b === 2 && s.i % 4 === 0) {
        const dim = '#6C82AE';
        fillR(ctx, dim, s.x - 1, s.y);
        fillR(ctx, dim, s.x + 1, s.y);
        fillR(ctx, dim, s.x, s.y - 1);
        fillR(ctx, dim, s.x, s.y + 1);
      }
    }
  }

  // 太陽
  if (B.sun) {
    const sx = Math.round(w * B.sun.x);
    const sy = B.sun.yf != null ? Math.round(h * B.sun.yf) : hz + B.sun.dy;
    drawDitherEllipseDirect(ctx, sx, sy, B.sun.glowR, Math.round(B.sun.glowR * 0.62), B.sun.glow, 0.58);
    if (B.sun.r > 0) {
      fillEllipse(ctx, sx, sy, B.sun.r + 1, B.sun.r + 1, B.sun.glow);
      fillEllipse(ctx, sx, sy, B.sun.r, B.sun.r, B.sun.core);
    }
  }

  // 月（late の満月）
  if (B.moon) {
    const mx = Math.round(w * B.moon.x);
    const my = Math.round(h * B.moon.yf);
    const r = B.moon.r;
    drawDitherEllipseDirect(ctx, mx, my, r * 3.4, r * 3.4, '#5E7BB2', 0.42);
    fillEllipse(ctx, mx, my, r, r, '#EDF1E0');
    fillR(ctx, '#CDD3BE', mx - 2, my - 2, 2, 2);
    fillR(ctx, '#C4CAB4', mx + 1, my + 1, 3, 2);
    fillR(ctx, '#D8DEC9', mx - 3, my + 2, 2, 1);
    fillR(ctx, '#C4CAB4', mx + 2, my - 3, 1, 1);
  }
}

// ---------- 静的レイヤー：地形 ----------
function paintDitherMist(ctx, w, yBottom, hgt, col, strength) {
  for (let i = 0; i < hgt; i++) {
    const y = yBottom - i;
    const d = (1 - i / hgt) * (1 - i / hgt) * strength;
    if (d <= 0.02) continue;
    ctx.fillStyle = col;
    const row = (y & 3) << 2;
    for (let x = 0; x < w; x++) {
      if (d > (BAYER[row | (x & 3)] + 0.5) / 16) ctx.fillRect(x, y, 1, 1);
    }
  }
}

function paintFarRidge(ctx, Z, amp, haze, seed, base) {
  const { w, B } = Z;
  const col = mix(B.mesa[1], B.hzc, haze);
  const topC = mix(B.rim || B.mesa[3], B.hzc, haze * 0.75);
  for (let x = 0; x < w; x++) {
    const n = vnoise(x / 16 + seed, seed) * 0.75 + vnoise(x / 6 + seed, seed + 2) * 0.25;
    const y = Math.round(base - amp * (0.2 + 0.8 * n));
    fillR(ctx, col, x, y, 1, base - y + 2);
    if (n > 0.58) fillR(ctx, topC, x, y, 1, 1);
  }
}

function paintMesa(ctx, Z, x0, x1, base, hgt, haze, seed) {
  const { B } = Z;
  hgt = Math.round(hgt);
  const n = x1 - x0;
  if (hgt < 3 || n < 5) return;
  const cLit = mix(B.mesa[0], B.hzc, haze);
  const cMid = mix(B.mesa[1], B.hzc, haze);
  const cShd = mix(B.mesa[2], B.hzc, haze);
  const cTop = mix(B.mesa[3], B.hzc, haze * 0.85);
  const cRim = B.rim ? mix(B.rim, B.hzc, haze * 0.6) : null;
  const top = base - hgt;
  const cliffH = Math.max(2, Math.round(hgt * 0.62));
  const dir = B.dir;
  const tw = Math.max(3, Math.round(hgt * 0.68));
  const stepX = Math.floor(n * (0.28 + hs(seed, 1) * 0.44));
  const stepD = hgt > 12 ? Math.floor(hs(seed, 2) * 4) + 1 : 0;

  const facets = Math.max(2, Math.min(5, Math.floor(n / 8)));
  const topY = new Int16Array(n);
  const botY = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const edge = Math.min(i, n - 1 - i);
    const bevel = edge === 0 ? 2 : edge === 1 && hgt > 10 ? 1 : 0;
    const shelf = i > stepX ? stepD : 0;
    topY[i] = top + bevel + shelf + (vnoise(i / 6 + seed, seed) > 0.78 ? 1 : 0);
    botY[i] = Math.min(base - 2, topY[i] + cliffH + Math.round((vnoise(i / 5 + seed, seed + 5) - 0.5) * 4));
  }

  for (let i = 0; i < n; i++) {
    const x = x0 + i;
    const fi = Math.floor((i / n) * facets);
    const fNorm = dir < 0 ? 1 - fi / Math.max(1, facets - 1) : fi / Math.max(1, facets - 1);
    const l = fNorm + (hs(fi, seed + 9) - 0.5) * 0.25;
    const face = l > 0.62 ? cLit : l > 0.3 ? cMid : cShd;
    const y0 = topY[i];
    const y1 = botY[i];
    fillR(ctx, face, x, y0, 1, y1 - y0);

    // 水平の地層ライン
    if (hgt >= 10 && haze < 0.72) {
      const s1 = y0 + Math.round((y1 - y0) * 0.36);
      const s2 = y0 + Math.round((y1 - y0) * 0.68);
      if (s1 < y1 - 1) fillR(ctx, l > 0.45 ? cTop : cMid, x, s1, 1, 1);
      if (s2 < y1 - 1) fillR(ctx, cShd, x, s2, 1, 1);
    }

    // 崖の面の縦クラック
    if (i > 1 && i < n - 1 && fi !== Math.floor(((i - 1) / n) * facets) && haze < 0.65) {
      fillR(ctx, cShd, x, y0 + 2, 1, Math.max(1, y1 - y0 - 3));
    }

    // 裾野（テイラス）
    const tal = l > 0.45 ? cMid : cShd;
    fillR(ctx, tal, x, y1, 1, base - y1);
    if (haze < 0.55 && ((i + y1) & 3) === 0) {
      fillR(ctx, l > 0.45 ? cLit : cMid, x, y1 + 1, 1, Math.max(1, (base - y1) >> 1));
    }

    // 天面
    fillR(ctx, cTop, x, y0, 1, hgt > 16 ? 2 : 1);
    if (cRim) fillR(ctx, cRim, x, y0, 1, 1);
  }

  for (const side of [-1, 1]) {
    const litS = (side < 0) === (dir < 0);
    const tal = litS ? cMid : cShd;
    const hi = litS ? cLit : cMid;
    const eb = side < 0 ? botY[0] : botY[n - 1];
    for (let k = 1; k <= tw; k++) {
      const x = side < 0 ? x0 - k : x1 - 1 + k;
      const p = 1 - (k - 1) / tw;
      const y = Math.min(base - 1, base - Math.round((base - eb) * p * p));
      fillR(ctx, tal, x, y, 1, base - y);
      if (litS) fillR(ctx, cRim && k < tw * 0.6 ? cRim : hi, x, y, 1, 1);
    }
  }
}

function paintCactus(ctx, Z, x, y, scale) {
  const [lit, dk] = Z.B.cactus;
  const h = Math.max(5, Math.round(13 * scale));
  const w = scale > 0.85 ? 2 : 1;
  const [cd] = Z.B.cast;
  const shL = Math.max(2, Math.round(h * 0.45));
  fillR(ctx, mix(Z.B.ground[2], '#180E10', 0.35), cd < 0 ? x - shL : x, y, shL + w, 1);
  fillR(ctx, dk, x, y - h, w, h);
  fillR(ctx, lit, x + (Z.B.dir < 0 ? 0 : w - 1), y - h, 1, h - 1);
  if (h >= 8) {
    const ly = y - Math.round(h * 0.62);
    const ry = y - Math.round(h * 0.48);
    const aw = Math.max(2, Math.round(3 * scale));
    const ah = Math.max(3, Math.round(4 * scale));
    fillR(ctx, dk, x - aw, ly, aw, 1);
    fillR(ctx, lit, x - aw, ly - ah, 1, ah);
    fillR(ctx, dk, x + w, ry, aw, 1);
    fillR(ctx, dk, x + w + aw - 1, ry - ah + 1, 1, ah);
  }
}

function paintDesert(ctx, Z) {
  const { w, h, hz, u, B } = Z;
  paintFarRidge(ctx, Z, 8 * u, 0.82, 11, hz + 1);
  ditherGradY(ctx, B.ground, hz, h, w);

  const rnd = mulberry32(101);
  for (let i = 0; i < 42; i++) {
    const t = rnd();
    const y = Math.round(hz + 3 + t * t * (h - hz - 6));
    const len = Math.round(10 + (1 - t) * 26 + rnd() * 14);
    const x = Math.round(rnd() * w - len * 0.3);
    const col = rnd() < 0.5 ? mix(B.ground[1], B.ground[0], 0.4) : mix(B.ground[2], B.ground[3], 0.35);
    fillR(ctx, col, x, y, len, 1);
  }

  for (const [cx, wf, hk] of [[0.14, 0.14, 10], [0.46, 0.1, 12], [0.76, 0.14, 11]]) {
    paintMesa(ctx, Z, Math.round((cx - wf / 2) * w), Math.round((cx + wf / 2) * w), hz + 2, hk * u, 0.72, Math.round(cx * 99));
  }
  paintDitherMist(ctx, w, hz + 3, 6, B.mist, B.fog + 0.2);

  for (const [cx, wf, hk] of [[0.06, 0.16, 22], [0.64, 0.16, 19], [0.89, 0.18, 27]]) {
    paintMesa(ctx, Z, Math.round((cx - wf / 2) * w), Math.round((cx + wf / 2) * w), hz + 7, hk * u, 0.42, Math.round(cx * 131));
  }
  paintDitherMist(ctx, w, hz + 8, 5, B.mist, B.fog);

  for (const [cx, wf, hk] of [[-0.01, 0.16, 30], [0.85, 0.2, 32]]) {
    paintMesa(ctx, Z, Math.round((cx - wf / 2) * w), Math.round((cx + wf / 2) * w), hz + 15, hk * u, 0.16, Math.round(cx * 173) + 5);
  }

  // 曲がりくねったダートロード
  for (let y = hz + 1; y < h; y++) {
    const t = (y - hz) / (h - hz);
    const cx = Z.roadX(y);
    const hw = Z.roadHalf(y);
    const x0 = Math.round(cx - hw);
    const wd = Math.max(1, Math.round(hw * 2));
    const rc = mix(B.hzc, B.road[0], Math.pow(t, 0.55));
    const ec = mix(B.hzc, B.road[1], Math.pow(t, 0.55));
    fillR(ctx, rc, x0, y, wd, 1);
    if (wd > 4) {
      fillR(ctx, ec, x0, y, 1, 1);
      fillR(ctx, ec, x0 + wd - 1, y, 1, 1);
    }
    if (wd > 10 && (y & 1) === 0) {
      fillR(ctx, ec, x0 + Math.round(wd * 0.28), y, 1, 1);
      fillR(ctx, ec, x0 + Math.round(wd * 0.72), y, 1, 1);
    }
  }

  // サボテン
  const cacti = [
    [0.16, 0.58, 0.48], [0.82, 0.56, 0.45],
    [0.24, 0.71, 0.72], [0.74, 0.74, 0.78],
    [0.11, 0.85, 1.05], [0.88, 0.88, 1.1],
  ];
  for (const [fx, fy, sc] of cacti) {
    const px = Math.round(w * fx);
    const py = Math.round(h * fy);
    if (Math.abs(px - Z.roadX(py)) > Z.roadHalf(py) + 6) paintCactus(ctx, Z, px, py, sc);
  }

  // 小岩・低木
  for (let i = 0; i < 34; i++) {
    const t = Math.pow(rnd(), 1.3);
    const y = Math.round(hz + 12 + t * (h - hz - 16));
    const x = Math.round(rnd() * w);
    if (Math.abs(x - Z.roadX(y)) < Z.roadHalf(y) + 4) continue;
    const sz = 1 + Math.round(t * 3);
    if (rnd() < 0.6) {
      fillEllipse(ctx, x, y - 1, sz, Math.max(1, sz - 1), B.cactus[1]);
      fillR(ctx, B.cactus[0], x - Math.floor(sz * 0.5), y - sz, Math.max(1, sz), 1);
    } else {
      fillR(ctx, B.mesa[2], x - sz, y - 1, sz * 2, 2);
      fillR(ctx, B.mesa[0], x - sz + 1, y - 2, sz, 1);
    }
  }
}

function paintBasinAndHill(ctx, Z) {
  const { w, h, hz, u, B, ry } = Z;
  const P = B.hill;
  paintFarRidge(ctx, Z, 6 * u, 0.82, 17, hz + 1);
  ditherGradY(ctx, B.ground, hz, h, w);

  // 盆地を蛇行する川
  for (let y = hz + 2; y < h; y++) {
    const t = (y - hz) / (h - hz);
    const cx = Z.riverX(y);
    const hw = 0.6 + 3.2 * Math.pow(t, 1.25);
    const x0 = Math.round(cx - hw);
    const wd = Math.max(1, Math.round(hw * 2));
    fillR(ctx, mix(B.ground[2], '#000000', 0.25), x0 - 1, y, wd + 2, 1);
    fillR(ctx, mix(B.hzc, B.river, 0.65), x0, y, wd, 1);
    if (wd >= 3 && y % 5 === 0) fillR(ctx, B.rim || '#FFFFFF', x0 + Math.floor(wd * 0.35), y, Math.max(1, wd >> 1), 1);
  }

  // 遠景メサ群
  for (const [off, haze, list] of [
    [2, 0.72, [[0.10, 0.11, 10], [0.30, 0.09, 8], [0.58, 0.12, 11], [0.84, 0.13, 12]]],
    [16, 0.46, [[0.06, 0.14, 19], [0.24, 0.09, 14], [0.64, 0.14, 18], [0.90, 0.14, 21]]],
    [42, 0.22, [[0.08, 0.17, 29], [0.34, 0.11, 18]]],
  ]) {
    const base = hz + off;
    list.forEach(([cx, wf, hk], i) => {
      const x0 = Math.round((cx - wf / 2) * w);
      const x1 = Math.round((cx + wf / 2) * w);
      if (Math.abs(Z.riverX(base) - (x0 + x1) * 0.5) < (x1 - x0) * 0.45) return;
      paintMesa(ctx, Z, x0, x1, base, hk * u, haze, i * 19 + off);
    });
    paintDitherMist(ctx, w, base + 4, 8, B.mist, B.fog + haze * 0.25);
  }
  if (B.fog > 0.4) paintDitherMist(ctx, w, hz + 95, 22, B.mist, B.fog * 0.55);

  // 近景の岩棚（角張った層状赤砂岩）
  const lip = (x) => Math.round(h * 0.835 + (vnoise(x / 10, 41) - 0.5) * 3);
  for (let x = 0; x < w; x++) {
    const top = ry[x];
    if (top >= h) continue;
    const ly = lip(x);
    fillR(ctx, P.ol, x, top - 1, 1, 1);
    fillR(ctx, P.rim, x, top, 1, 1);
    for (let y = top + 1; y < h; y++) {
      if (y < ly && x >= w * 0.47 && x <= w * 0.88) {
        const n = vn2(x / 6, y / 2.5, 9);
        let c = n > 0.58 ? P.soilHi : P.soil;
        if (y < top + 4) c = mix(c, P.dk, 0.35);
        fillR(ctx, c, x, y);
      } else if (y === ly && x >= w * 0.45) {
        fillR(ctx, P.lit, x, y);
      } else {
        const bandIdx = Math.floor((y - top + vnoise(x / 9, 51) * 4) / 9);
        const shade = vn2(x / 11, y / 7, 33);
        let c = P.base;
        if (y < top + 5 || (y > ly && y < ly + 4 && x >= w * 0.45)) c = P.top;
        else if (shade > 0.64 && (bandIdx & 1) === 0) c = P.lit;
        else if (shade < 0.36 || y > h * 0.93) c = P.dk;
        if (((y - top + Math.round(vnoise(x / 7, 61) * 2)) % 9) === 0 && x > w * 0.37) c = P.ol;
        fillR(ctx, c, x, y);
      }
    }
  }

  // 岩肌の縦クラック
  const rnd = mulberry32(404);
  for (let i = 0; i < 14; i++) {
    let x = Math.round(w * (0.36 + rnd() * 0.62));
    let y = Math.max(ry[clamp(x, 0, w - 1)] + 6, Math.round(h * (0.83 + rnd() * 0.14)));
    const len = 6 + Math.floor(rnd() * 14);
    for (let k = 0; k < len && y < h; k++) {
      fillR(ctx, P.ol, x, y);
      const hx = x + (B.dir < 0 ? 1 : -1);
      if (hx >= 0 && hx < w) fillR(ctx, P.lit, hx, y);
      y++;
      if (rnd() < 0.25) x += rnd() < 0.5 ? -1 : 1;
    }
  }

  // 脇を締める角岩
  const drawBlockRock = (cx, cy, rw, rh) => {
    for (let dy = -rh; dy <= rh; dy++) {
      const f = Math.abs(dy) / rh;
      const hw = Math.max(2, Math.round(rw * (1 - f * f * 0.32)));
      const y = cy + dy;
      fillR(ctx, P.ol, cx - hw - 1, y, hw * 2 + 3, 1);
      fillR(ctx, dy < -rh * 0.35 ? P.top : dy > rh * 0.35 ? P.dk : P.base, cx - hw, y, hw * 2 + 1, 1);
      const lw = Math.max(2, Math.round(hw * 0.5));
      if (dy < rh * 0.35) fillR(ctx, P.lit, B.dir < 0 ? cx - hw : cx + hw - lw + 1, y, lw, 1);
    }
    fillR(ctx, P.rim, cx - Math.round(rw * 0.7), cy - rh, Math.round(rw * 1.4), 1);
  };
  drawBlockRock(Math.round(w * 0.93), Math.round(h * 0.76), 13, 9);
  drawBlockRock(Math.round(w * 0.86), Math.round(h * 0.785), 7, 5);
  drawBlockRock(Math.round(w * 0.42), Math.round(h * 0.86), 9, 6);
}

// ---------- 動的背景：雲・星・流れ星・鷹・陽炎・草 ----------
function drawCloud(ctx, x, y, rx, ry, cols, seed) {
  const [shd, mid, hi] = cols;
  const lobes = 4 + (seed % 3);
  const layer = (dyOff, col, shrink) => {
    for (let i = 0; i < lobes; i++) {
      const t = lobes === 1 ? 0.5 : i / (lobes - 1);
      const lx = x + Math.round((t - 0.5) * rx * 1.5);
      const arch = Math.sin(t * Math.PI);
      const lrx = Math.max(2, Math.round(rx * (0.28 + 0.24 * arch) - shrink));
      const lry = Math.max(1, Math.round(ry * (0.55 + 0.55 * arch) - shrink * 0.5));
      const ly = y - Math.round(arch * ry * 0.55) + dyOff;
      fillEllipse(ctx, lx, ly, lrx, lry, col);
    }
    fillR(ctx, col, x - Math.round(rx * 0.85) + shrink, y + dyOff, Math.max(2, Math.round(rx * 1.7) - shrink * 2), Math.max(1, Math.round(ry * 0.35)));
  };
  layer(1, shd, 0);
  layer(0, mid, 1);
  layer(-1, hi, 2);
}

function paintClouds(ctx, Z, frame) {
  const { w, hz, B } = Z;
  if (!B.clouds) return;
  const span = w + 100;
  const list = Z.near
    ? [[0.18, 0.24, 24, 3, 0.04], [0.62, 0.16, 30, 4, 0.03], [0.88, 0.30, 20, 3, 0.05]]
    : [[0.14, 0.20, 22, 6, 0.06], [0.52, 0.14, 28, 7, 0.04], [0.84, 0.26, 18, 5, 0.07]];
  list.forEach(([fx, fy, rx, ry, sp], i) => {
    const x = (((fx * span + frame * sp) % span) + span) % span - 50;
    const y = Math.round(hz * (1 - fy));
    drawCloud(ctx, Math.round(x), y, rx, ry, B.clouds, i * 7 + 3);
  });
}

function paintStarsDyn(ctx, Z, frame) {
  const { w, hz, B } = Z;
  if (!B.stars) return;
  for (const s of getStars(Z)) {
    if (s.i % 5 !== 0) continue;
    const ph = (frame + s.i * 19) % 64;
    if (ph < 3) fillR(ctx, B.sky[0], s.x, s.y);
    else if (ph >= 32 && ph < 36) {
      fillR(ctx, '#FFFFFF', s.x, s.y);
      if (s.b >= 1) {
        fillR(ctx, '#A8C4F0', s.x - 1, s.y);
        fillR(ctx, '#A8C4F0', s.x + 1, s.y);
        fillR(ctx, '#A8C4F0', s.x, s.y - 1);
        fillR(ctx, '#A8C4F0', s.x, s.y + 1);
      }
    }
  }
  // 夜更け・深夜の流れ星
  if (B.stars >= 80) {
    const cycle = frame % 150;
    if (cycle < 10) {
      const seed = Math.floor(frame / 150);
      const sx = Math.round(w * (0.28 + hs(seed, 1) * 0.56)) - cycle * 3;
      const sy = Math.round(hz * (0.12 + hs(seed, 2) * 0.32)) + cycle * 2;
      fillR(ctx, '#FFFFFF', sx, sy, 2, 1);
      fillR(ctx, '#B8D0FA', sx + 2, sy - 1, 2, 1);
      fillR(ctx, '#5E7BB2', sx + 4, sy - 2, 2, 1);
    }
  }
}

function paintBirds(ctx, Z, frame) {
  const n = Z.B.birds || 0;
  if (!n) return;
  const col = Z.near ? Z.B.mesa[2] : '#3A2E2A';
  const span = Z.w + 40;
  for (let i = 0; i < n; i++) {
    const x = Math.round((((i * 75 + frame * (0.26 + i * 0.08)) % span) + span) % span) - 20;
    const y = Math.round(Z.hz * (0.34 + i * 0.16) + Math.sin(frame * 0.12 + i * 2) * 3);
    const flap = Math.floor(frame / 4 + i * 2) % 3;
    fillR(ctx, col, x, y, 2, 1);
    if (flap === 0) {
      fillR(ctx, col, x - 2, y - 1, 2, 1);
      fillR(ctx, col, x + 2, y - 1, 2, 1);
    } else if (flap === 1) {
      fillR(ctx, col, x - 2, y, 2, 1);
      fillR(ctx, col, x + 2, y, 2, 1);
    } else {
      fillR(ctx, col, x - 2, y + 1, 2, 1);
      fillR(ctx, col, x + 2, y + 1, 2, 1);
    }
  }
}

function paintShimmer(ctx, Z, frame) {
  if (!Z.B.shimmer) return;
  const col = Z.B.mist;
  for (let i = 0; i < 10; i++) {
    const x = Math.round(((hs(i, 7) * Z.w + Math.sin(frame * 0.35 + i) * 2.5) + Z.w) % Z.w);
    const y = Z.hz + 2 + (i % 5) * 4;
    if ((frame + i * 3) % 6 < 3) fillR(ctx, col, x, y, 3 + (i % 3) * 2, 1);
  }
}

function paintGrassTuft(ctx, x, y, cols, frame, seed) {
  const sway = Math.sin(frame * 0.14 + seed) > 0.55 ? 1 : 0;
  for (let i = -2; i <= 2; i++) {
    const h = 3 + (Math.abs(i * 3 + seed) % 3);
    fillR(ctx, (i & 1) === 0 ? cols[0] : cols[1], x + i, y - h + 1, 1, h);
    fillR(ctx, cols[0], x + i + sway, y - h, 1, 1);
  }
}

// ---------- 地面固定スプライト（全行等幅） ----------
// バックパック (9x10)
const PACK_SPR = [
  '.TTTTTTT.',
  'TRRRRRRRT',
  'rRrKKKrRr',
  '.KgggggK.',
  '.KKKKKKK.',
  '.KkkKKkK.',
  '.KgggggK.',
  '.KKKKKKk.',
  '.Kkkkkkk.',
  '.kkkkkkk.',
];

// 巻いた寝袋 (12x5)
const BEDROLL_SPR = [
  '.TTTTTTTTTT.',
  'TRRgRRRRgRRT',
  'TRRgRRRRgRrr',
  'rRRgRRRRgRrr',
  '.rrrrrrrrrr.',
];

// 薪の束 (12x5)
const WOOD_PILE_SPR = [
  '..WWgWWWWg..',
  '.WwwgWwwwgw.',
  'WWWWgWWWWgWw',
  'Wwwwgwwwwgww',
  '.wwwwwwwwww.',
];

function drawStaticProp(ctx, rows, x, y, rimOpt) {
  propBuf.clear();
  propBuf.stamp(rows, 1, 1, CP, false);
  propBuf.flush(ctx, x - 1, y - 1, rimOpt);
}

// ---------- 荒野の旅人（後ろ姿 9x13、全行9文字） ----------
const TRAVELER_TOP = [
  '...HHH...',
  '.bbHHHbb.',
  'bHHHHHHHb',
  '..hSSSh..',
  '..QQQQq..',
  '.TRKKKRT.',
  '.TRKgKRT.',
  '.TRKKKRT.',
  '.rRkkkRr.',
  '..yyyyy..',
];
const TRAVELER_LEGS = [
  ['..NN.NN..', '..N...n..', '.BB...BB.'],
  ['..NN.NN..', '..NN.NN..', '..BB.BB..'],
  ['..NN.NN..', '..n...N..', '.BB...BB.'],
  ['..NN.NN..', '..NN.NN..', '..BB.BB..'],
];

function paintTraveler(ctx, Z, frame) {
  const yf = Math.round(Z.h * 0.675);
  const x = Math.round(Z.roadX(yf)) - 4;
  const step = Math.floor(frame / 3) % 4;
  const bob = (step & 1) === 1 ? -1 : 0;

  // 時間帯に応じた地面の影
  const [cd, cl] = Z.B.cast;
  const shCol = mix(Z.B.road[1], '#2A1812', 0.46);
  if (cd === 0) {
    fillEllipse(ctx, x + 4, yf, 4, 1, shCol);
  } else {
    const sx = cd > 0 ? x + 4 : x + 4 - cl;
    fillR(ctx, shCol, sx, yf, cl, 2);
    fillR(ctx, shCol, cd > 0 ? sx + 2 : sx, yf - 1, Math.max(2, cl - 3), 1);
  }

  charBuf.clear();
  charBuf.stamp(TRAVELER_TOP, 2, 1, CP, false);
  charBuf.stamp(TRAVELER_LEGS[step], 2, 11, CP, false);
  // 風で1px揺れるバンダナの端
  const tailX = (Math.floor(frame / 5) & 1) === 0 ? 8 : 9;
  charBuf.put(tailX, 5, CP.Q);
  charBuf.put(tailX, 6, CP.q);
  charBuf.flush(ctx, x - 2, yf - 14 + bob, { outline: Z.B.outline, rim: null });

  // 足元の小さな砂埃
  const q = frame % 12;
  if (q < 5) {
    const dx = (Math.floor(frame / 12) & 1) === 0 ? 1 : 7;
    fillR(ctx, Z.B.road[0], x + dx + (q > 2 ? 1 : 0), yf - Math.floor(q * 0.35), q < 3 ? 2 : 1, 1);
  }
}

// ---------- キャンプの人物ベース（全行等幅・腕は別に関節描画して統合） ----------
// 座り姿勢（cook / eat 用、16x22、左向き）
const SEAT_BODY = [
  '......hhhh......', // 0
  '.....hHHHHh.....', // 1
  '....hHHHHHHh....', // 2
  '..bbHHHHHHHHbb..', // 3
  '....hSSSSsh.....', // 4 (口元は x=5, y=6 付近)
  '....hSSSSsh.....', // 5
  '.....SSssQQq....', // 6
  '.....sQQQQQq....', // 7
  '......rQQRRR....', // 8
  '.....TRRRRRRr...', // 9
  '.....TRRRRRRRr..', // 10
  '....TRRRRRRRRR..', // 11 (肩関節: x=10, y=11)
  '....TRRRRRRRRR..', // 12
  '....RRRRRRRRRr..', // 13
  '....rRRRRRRRRr..', // 14
  '....yyyyyyyyyr..', // 15
  '..LLNNNNNNRRr...', // 16
  '.LNNNNNNNNNNn...', // 17
  '.NNNnnNNNNNN....', // 18
  '.NNN....NNNN....', // 19
  '.NNn....nNNn....', // 20
  'vBBB....vBBB....', // 21 (ブーツ底 y=21)
];

// しゃがみ姿勢（dusk 火おこし用、16x19、左向き）
const CROUCH_BODY = [
  '.....hhhh.......', // 0
  '....hHHHHh......', // 1
  '...hHHHHHHh.....', // 2
  '.bbHHHHHHHHbb...', // 3
  '...hSSSSsh......', // 4
  '...hSSSSsh......', // 5
  '....SSssQQq.....', // 6
  '....sQQQQQq.....', // 7
  '.....rRRRRRr....', // 8
  '....TRRRRRRRr...', // 9
  '...TRRRRRRRRRr..', // 10 (肩関節: x=9, y=10)
  '...TRRRRRRRRRr..', // 11
  '...RRRRRRRRRrr..', // 12
  '...yyyyyyyyyrr..', // 13
  '.LLNNNNNNNRRr...', // 14
  '.NNNNNNNNNNn....', // 15
  '.NNN....NNNN....', // 16
  '.NNn....nNNn....', // 17
  'vBBB....vBBBB...', // 18 (ブーツ底 y=18)
];

// 立ち姿勢（early 片づけ用、14x23、左向き定義→右向き反転して使用）
const STAND_BODY = [
  '.....hhhh.....', // 0
  '....hHHHHh....', // 1
  '...hHHHHHHh...', // 2
  '.bbHHHHHHHHbb.', // 3
  '...hSSSSsh....', // 4
  '...hSSSSsh....', // 5
  '....SSssQQq...', // 6
  '....sQQQQq....', // 7
  '....rRRRRRr...', // 8
  '...TRRRRRRR...', // 9
  '...TRRRRRRRr..', // 10 (肩関節: 反転前 x=8, y=10)
  '...TRRRRRRRr..', // 11
  '...RRRRRRRRr..', // 12
  '...rRRRRRRRr..', // 13
  '...yyyyyyyyr..', // 14
  '....LNNNNNn...', // 15
  '....LNNNNNn...', // 16
  '....NNN.NNN...', // 17
  '....NNN.NNn...', // 18
  '....NNn.NNN...', // 19
  '....NNN.NNn...', // 20
  '...vBBB.vBB...', // 21
  '...BBBB.BBB...', // 22 (ブーツ底 y=22)
];

// 寝起き上半身（dawn 用、14x14、左向き）
const SITUP_TORSO = [
  '.....hhhh.....', // 0
  '....hHHHHh....', // 1
  '...hHHHHHHh...', // 2
  '.bbHHHHHHHHbb.', // 3
  '...hSSSSsh....', // 4
  '...hSSSSsh....', // 5
  '....SSssQQq...', // 6
  '....sQQQQQq...', // 7
  '....rRRRRRr...', // 8
  '...TRRRRRRRr..', // 9
  '...TRRRRRRRr..', // 10 (肩関節: x=8, y=10)
  '...RRRRRRRRr..', // 11
  '...rRRRRRRrr..', // 12
  '...yyyyyyyyr..', // 13
];

// ---------- 焚き火・三脚・鍋 ----------
function clipToTerrace(ctx, Z) {
  const { w, h, ry } = Z;
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x < w; x++) ctx.lineTo(x, ry[x]);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.clip();
}

function paintStoneRing(ctx, fx, fy, pal, front) {
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const isF = Math.sin(a) >= 0;
    if (isF !== front) continue;
    const sx = Math.round(fx + Math.cos(a) * 11);
    const sy = Math.round(fy + Math.sin(a) * 3.1);
    fillR(ctx, pal.ol, sx - 2, sy - 1, 5, 4);
    fillR(ctx, pal.dk, sx - 2, sy, 4, 2);
    fillR(ctx, pal.lit, sx - 2, sy - 1, 4, 1);
  }
}

function paintLogs(ctx, fx, fy) {
  fillR(ctx, '#1A0E0A', fx - 7, fy - 1, 15, 3);
  for (let i = 0; i <= 10; i++) {
    const y = fy - 1 - Math.round(i * 0.24);
    fillR(ctx, '#4C2E18', fx - 6 + i, y, 2, 2);
    fillR(ctx, '#7A4C2B', fx - 6 + i, y, 1, 1);
    fillR(ctx, '#4C2E18', fx + 6 - i, y, 2, 2);
  }
}

function paintCampFlame(ctx, fx, fy, level, frame, boost = 0) {
  const eCols = ['#7A1E10', '#C84316', '#F47D22', '#FFD04A'];
  for (let i = -5; i <= 4; i += 2) {
    const idx = (Math.floor(frame / 3) + Math.abs(i)) % (level === 0 ? 3 : 4);
    fillR(ctx, eCols[idx], fx + i, fy - 2 - (Math.abs(i) < 3 ? 1 : 0), 2, 1);
  }
  if (level <= 0 && boost <= 0) return;

  const hMax = (level === 1 ? 7 : level === 2 ? 11 : 14) + boost;
  const wMax = level === 1 ? 5 : level === 2 ? 7 : 9;
  const t = frame * 0.52;
  const tongues = [
    [-2, hMax * 0.66, wMax * 0.56, 0.0],
    [2, hMax * 0.72, wMax * 0.56, 2.1],
    [0, hMax, wMax * 0.86, 1.0],
  ];
  for (const [ox, th, tw, ph] of tongues) {
    const curH = Math.max(3, Math.round(th + Math.sin(t + ph) * 1.5));
    for (let y = 0; y < curH; y++) {
      const p = y / curH;
      const sway = Math.round(Math.sin(t * 1.15 - p * 3.0 + ph) * p * 2.1);
      const hw = Math.max(1, Math.round(tw * 0.5 * Math.pow(1 - p, 0.85)));
      const cx = fx + ox + sway;
      fillR(ctx, '#C84316', cx - hw, fy - 2 - y, hw * 2, 1);
      if (p < 0.78 && hw >= 2) fillR(ctx, '#F47D22', cx - hw + 1, fy - 2 - y, (hw - 1) * 2, 1);
      if (p < 0.52) fillR(ctx, '#FFD04A', cx - Math.max(0, hw - 2), fy - 2 - y, Math.max(1, (hw - 2) * 2 + 1), 1);
      if (p < 0.26 && (level >= 2 || boost > 0)) fillR(ctx, '#FFF7C8', cx, fy - 2 - y, 2, 1);
    }
    const tipP = ((frame + Math.round(ph * 5)) % 9) / 9;
    if (tipP < 0.58) {
      const tx = fx + ox + Math.round(Math.sin(t + ph) * 2);
      const ty = fy - 3 - Math.round(th + tipP * 4.5);
      fillR(ctx, tipP < 0.28 ? '#F47D22' : '#C84316', tx, ty, 1, 1);
    }
  }
}

function paintTripodBack(ctx, fx, fy) {
  const top = fy - 28;
  // 奥の脚と左右の脚
  for (let i = 0; i <= 28; i++) {
    const dx = Math.round((i / 28) * 10);
    fillR(ctx, '#281810', fx + 1 - Math.round((i / 28) * 2), top + i, 1, 1);
    fillR(ctx, '#2C1B12', fx - dx, top + i, 1, 1);
    fillR(ctx, '#543722', fx + dx, top + i, 1, 1);
  }
  fillR(ctx, '#3E2616', fx - 1, top - 1, 3, 2);
  // 鉄鎖
  for (let i = 1; i <= 7; i++) fillR(ctx, (i & 1) ? '#9AA2AA' : '#586068', fx, top + i);
  // 鍋の奥の縁と中身（シチュー）
  fillR(ctx, '#181A1E', fx - 6, fy - 20, 13, 2);
  fillR(ctx, '#B85620', fx - 5, fy - 19, 11, 1);
  fillR(ctx, '#E88438', fx - 2, fy - 19, 5, 1);
}

function paintPotFront(ctx, fx, fy, flick) {
  // 鍋の前壁と前縁（かき混ぜ棒より手前に描画して、棒が鍋の中に挿さって見えるようにする）
  fillR(ctx, '#8A929C', fx - 6, fy - 19, 13, 1);
  fillR(ctx, '#1A1C20', fx - 6, fy - 18, 13, 6);
  fillR(ctx, '#464C54', fx - 5, fy - 18, 10, 5);
  fillR(ctx, '#68707A', fx - 5, fy - 18, 2, 4);
  fillR(ctx, '#262A30', fx + 1, fy - 17, 4, 4);
  fillR(ctx, '#1A1C20', fx - 5, fy - 12, 11, 1);
  // 下縁に焚き火の暖色ハイライト
  fillR(ctx, flick > 0 ? '#FFA64A' : '#DC6E28', fx - 3, fy - 12, 7, 1);
}

function drawCrispLine(ctx, x0, y0, x1, y1, col) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  ctx.fillStyle = col;
  while (true) {
    ctx.fillRect(x0, y0, 1, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = err * 2;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}

function paintClusterSmoke(ctx, fx, fy, frame, mode, col) {
  const count = mode === 'cook' ? 8 : mode === 'camp' ? 5 : 4;
  const span = mode === 'thin' ? 40 : 56;
  for (let i = 0; i < count; i++) {
    const p = ((frame * 0.5 + (i * span) / count) % span) / span;
    const x = Math.round(fx - p * 14 + Math.sin(p * 5.8 + i * 2) * (1.4 + p * 2.8));
    const y = Math.round(fy - p * span);
    const r = mode === 'thin' ? 1 : Math.round(1 + p * 3);
    drawDitherStamp(ctx, x, y, r, Math.max(1, r - 1), col, (1 - p) * (mode === 'cook' ? 0.65 : 0.42));
  }
  if (mode === 'cook') {
    for (let i = 0; i < 4; i++) {
      const p = ((frame * 0.75 + i * 6) % 24) / 24;
      const x = Math.round(fx - 2 + Math.sin(p * 5 + i) * 1.4 - p * 3);
      const y = Math.round(fy - 20 - p * 14);
      if (bayer(x, y) < (1 - p) * 0.85) fillR(ctx, '#FFF6EC', x, y, p > 0.55 ? 2 : 1, 1);
    }
  }
}

function paintSparks(ctx, fx, fy, frame) {
  for (let i = 0; i < 6; i++) {
    const per = 48 + i * 9;
    const ph = (frame + i * 17) % per;
    if (ph > 22) continue;
    const seed = Math.floor((frame + i * 17) / per);
    const p = ph / 22;
    const x = Math.round(fx + (hs(i, seed) - 0.5) * 9 - p * 6 + Math.sin(ph * 0.5 + i) * 2);
    const y = Math.round(fy - 4 - ph * 1.1);
    fillR(ctx, p < 0.35 ? '#FFE680' : p < 0.7 ? '#FFA038' : '#C84316', x, y);
  }
}

// ---------- キャンプの6ポーズ描画（すべて SpriteBuffer で腕を統合） ----------

// 1. sunset: 料理（三脚の鉄鍋を円を描くようにかき混ぜる）
function paintPoseCook(ctx, fx, fy, frame, rimOpt, flick) {
  const px = fx + 12;
  const py = fy - 20; // ブーツ底 py + 21 = fy + 1
  const bx = 6;       // バッファ内オフセット
  const by = 4;

  // 4フレームの円運動 [肘x, 肘y, 手x, 手y, 鍋口内dx]
  const poses = [
    [9, 14, 4, 12, 1],  // 手前・下
    [8, 13, 2, 12, -2], // 奥・下
    [8, 12, 3, 10, -1], // 奥・上
    [9, 13, 5, 11, 2],  // 手前・上
  ];
  const [ex, ey, hx, hy, stirDx] = poses[Math.floor(frame / 4) % 4];
  const handWorldX = px + hx;
  const handWorldY = py + hy;

  // 棒（鍋口の中心から手元を突き抜けて2px後ろまで。鍋の前壁より後ろに描く）
  const tipX = fx + stirDx;
  const tipY = fy - 18;
  const backX = handWorldX + 2;
  const backY = handWorldY + 1;
  drawCrispLine(ctx, tipX, tipY, backX, backY, CP.W);
  drawCrispLine(ctx, tipX, tipY + 1, handWorldX - 1, handWorldY, CP.w);

  // 鍋の前壁を手前にかぶせる
  paintPotFront(ctx, fx, fy, flick);

  // 人物本体＋腕を同一バッファに合成
  charBuf.clear();
  charBuf.stamp(SEAT_BODY, bx, by, CP, false);
  // 肩のポンチョ境界の暗いスリット
  charBuf.put(bx + 10, by + 10, CP.f);
  charBuf.put(bx + 11, by + 11, CP.f);
  // 上腕（固定肩 10,11 → 肘 ex,ey）
  charBuf.armSeg(bx + 10, by + 11, bx + ex, by + ey, CP.A, CP.C, CP.c, CP.f, false);
  // 前腕（肘 ex,ey → 手 hx,hy）
  charBuf.armSeg(bx + ex, by + ey, bx + hx, by + hy, CP.A, CP.C, CP.c, CP.f, false);
  // 肘の濃い折り目
  charBuf.put(bx + ex, by + ey + 1, CP.c);
  // 手首の袖口と握った手（棒を握る肌）
  charBuf.put(bx + hx + 1, by + hy, CP.c);
  charBuf.rect(bx + hx - 1, by + hy, 2, 2, CP.S);
  charBuf.put(bx + hx - 1, by + hy + 1, CP.s);

  charBuf.flush(ctx, px - bx, py - by, rimOpt);
}

// 2. night: 食事（マグカップをゆったり口元へ運ぶ）
function paintPoseEat(ctx, fx, fy, frame, rimOpt) {
  const px = fx + 12;
  const py = fy - 20;
  const bx = 6;
  const by = 4;

  // 6段階 [肘x, 肘y, 手x, 手y, マグ状態: 0=待機, 1=持ち上げ, 2=飲む]
  const seq = [
    [10, 15, 5, 14, 0],
    [10, 15, 5, 14, 0],
    [9, 14, 4, 11, 1],
    [8, 12, 4, 7, 2],
    [8, 12, 4, 7, 2],
    [9, 14, 4, 11, 1],
  ];
  const step = Math.floor(frame / 7) % seq.length;
  const [ex, ey, hx, hy, mode] = seq[step];

  charBuf.clear();
  charBuf.stamp(SEAT_BODY, bx, by, CP, false);
  charBuf.put(bx + 10, by + 10, CP.f);
  charBuf.put(bx + 11, by + 11, CP.f);
  charBuf.armSeg(bx + 10, by + 11, bx + ex, by + ey, CP.A, CP.C, CP.c, CP.f, false);
  charBuf.armSeg(bx + ex, by + ey, bx + hx, by + hy, CP.A, CP.C, CP.c, CP.f, false);
  charBuf.put(bx + ex, by + ey + 1, CP.c);

  // マグカップ（手前に描いて一体化）
  if (mode === 2) {
    // 口元に傾けた状態
    const mx = bx + hx - 2;
    const my = by + hy - 2;
    charBuf.rect(mx, my, 3, 3, CP.M);
    charBuf.put(mx, my + 1, CP.m);
    charBuf.put(mx, my + 2, CP.e);
    charBuf.put(mx + 1, my + 2, CP.m);
  } else {
    const mx = bx + hx - 3;
    const my = by + hy - 1;
    charBuf.rect(mx, my, 4, 3, CP.M);
    charBuf.put(mx + 1, my, CP.u);
    charBuf.put(mx + 2, my, CP.u);
    charBuf.rect(mx, my + 2, 4, 1, CP.e);
    charBuf.put(mx + 3, my + 1, CP.m);
  }
  // 取っ手を握る指
  charBuf.rect(bx + hx, by + hy, 2, 2, CP.S);
  charBuf.put(bx + hx, by + hy + 1, CP.s);

  charBuf.flush(ctx, px - bx, py - by, rimOpt);

  // 待機中はマグから小さな湯気
  if (mode === 0) {
    const sp = frame % 18;
    if (sp < 12) {
      const sy = py + hy - 2 - Math.floor(sp * 0.45);
      const sx = px + hx - 2 + (sp > 6 ? -1 : 0);
      fillR(ctx, '#EAE8F4', sx, sy, 1, 1);
    }
  }
}

// 3. dusk: 火おこし（しゃがんで枝で熾火をつつき、ときどき息を吹きかける）
function paintPoseCrouch(ctx, fx, fy, frame, rimOpt) {
  const px = fx + 11;
  const py = fy - 17; // ブーツ底 py + 18 = fy + 1
  const bx = 7;
  const by = 4;

  const ph = frame % 44;
  const blowing = ph >= 30 && ph < 40;
  const leanX = blowing ? -1 : 0;

  // 4フレームのつつきモーション [肘x, 肘y, 手x, 手y]
  const poses = [
    [9, 13, 4, 14],
    [8, 13, 2, 14],
    [9, 12, 3, 13],
    [10, 13, 5, 14],
  ];
  const [ex, ey, hx, hy] = blowing ? [8, 13, 3, 14] : poses[Math.floor(frame / 5) % 4];

  charBuf.clear();
  charBuf.stamp(CROUCH_BODY, bx + leanX, by, CP, false);
  // 枝（手から焚き火へ）
  charBuf.pxLine(bx + leanX + hx - 1, by + hy + 1, bx + leanX + hx - 6, by + hy + 2, CP.W);
  charBuf.put(bx + leanX + hx - 5, by + hy + 3, CP.w);
  // 腕（固定肩 9,10 → 肘 → 手）
  charBuf.put(bx + leanX + 9, by + 9, CP.f);
  charBuf.armSeg(bx + leanX + 9, by + 10, bx + leanX + ex, by + ey, CP.A, CP.C, CP.c, CP.f, false);
  charBuf.armSeg(bx + leanX + ex, by + ey, bx + leanX + hx, by + hy, CP.A, CP.C, CP.c, CP.f, false);
  charBuf.put(bx + leanX + ex, by + ey + 1, CP.c);
  charBuf.rect(bx + leanX + hx - 1, by + hy, 2, 2, CP.S);
  charBuf.put(bx + leanX + hx - 1, by + hy + 1, CP.s);

  charBuf.flush(ctx, px - bx, py - by, rimOpt);

  // 息を吹きかける小さな粒子
  if (blowing) {
    const bp = ph - 30;
    const ox = px + leanX + 3;
    const oy = py + 7;
    if (bp < 8) fillR(ctx, '#FFECD8', ox - bp, oy + Math.round(bp * 0.9), 1, 1);
    if (bp >= 2 && bp < 10) fillR(ctx, '#FFD8B0', ox - (bp - 2) - 1, oy + Math.round((bp - 2) * 0.95), 2, 1);
  }
  return blowing;
}

// 4. early: 野営の片づけ（右向きでバックパックの寝袋ロールを紐で締める）
function paintPosePack(ctx, fx, fy, frame, rimOpt) {
  const px = fx + 12;
  const py = fy - 21; // ブーツ底 py + 22 = fy + 1
  const bx = 6;
  const by = 4;

  // 地面固定のバックパック＋上に載せた寝袋ロール
  const packX = fx + 29;
  drawStaticProp(ctx, PACK_SPR, packX, fy - 8, rimOpt);
  drawStaticProp(ctx, BEDROLL_SPR, packX - 2, fy - 12, rimOpt);

  // 4フレームの紐締めループ（右向き座標系：肩は x=5, y=10）
  // [肘x, 肘y, 手x, 手y, 紐テンション]
  const poses = [
    [9, 12, 14, 11, 0], // 手を伸ばす
    [6, 13, 11, 11, 1], // 後ろへ引く
    [5, 13, 10, 11, 1], // 張り維持
    [8, 12, 13, 11, 0], // 戻す
  ];
  const [ex, ey, hx, hy, taut] = poses[Math.floor(frame / 5) % 4];

  charBuf.clear();
  charBuf.stamp(STAND_BODY, bx, by, CP, true); // 右向き反転
  // 引いている革紐（パック側のロールから手へ）
  charBuf.pxLine(bx + hx + 1, by + hy, bx + 16, by + 11, CP.g);
  if (taut) charBuf.put(bx + hx - 2, by + hy + 1, CP.g);
  // 肩境界の折り目
  charBuf.put(bx + 5, by + 9, CP.f);
  charBuf.put(bx + 4, by + 10, CP.f);
  // 上腕・前腕（肩 5,10 → 肘 → 手）
  charBuf.armSeg(bx + 5, by + 10, bx + ex, by + ey, CP.A, CP.C, CP.c, CP.f, true);
  charBuf.armSeg(bx + ex, by + ey, bx + hx, by + hy, CP.A, CP.C, CP.c, CP.f, true);
  charBuf.put(bx + ex, by + ey + 1, CP.c);
  // 手
  charBuf.rect(bx + hx, by + hy, 2, 2, CP.S);
  charBuf.put(bx + hx, by + hy + 1, CP.s);

  charBuf.flush(ctx, px - bx, py - by, rimOpt);
}

// 5. dawn: 起床（固定寝袋・ブーツ・枕の中で上半身を起こし、ときどき大きく伸びをする）
function paintPoseSitUp(ctx, fx, fy, frame, rimOpt) {
  // 地面固定のバックパック枕
  drawStaticProp(ctx, PACK_SPR, fx + 32, fy - 8, rimOpt);

  // 50フレーム周期の伸びモーション
  const ph = frame % 50;
  let state = 0; // 0: 待機, 1: 上げ始め, 2: 中間, 3: 最大伸び
  if (ph >= 18 && ph < 22) state = 1;
  else if (ph >= 22 && ph < 26) state = 2;
  else if (ph >= 26 && ph < 36) state = 3;
  else if (ph >= 36 && ph < 40) state = 2;
  else if (ph >= 40 && ph < 44) state = 1;

  const px = fx + 18;
  const py = fy - 18;
  const bx = 9;
  const by = 8;

  charBuf.clear();
  // 奥の腕（伸びのとき頭後ろから斜め左上へ出して立体感を表現）
  if (state === 2) {
    charBuf.armSeg(bx + 5, by + 9, bx + 2, by + 5, CP.a, CP.a, CP.d, null, false);
    charBuf.put(bx + 1, by + 4, CP.s);
  } else if (state === 3) {
    charBuf.armSeg(bx + 5, by + 8, bx + 1, by + 3, CP.a, CP.a, CP.d, null, false);
    charBuf.armSeg(bx + 1, by + 3, bx - 2, by - 2, CP.a, CP.a, CP.d, null, false);
    charBuf.rect(bx - 3, by - 3, 2, 2, CP.s);
  }

  // 上半身本体（位置は寝袋の口にしっかり固定）
  charBuf.stamp(SITUP_TORSO, bx, by, CP, false);

  // 手前の腕（肩関節 bx+8, by+10 固定）
  charBuf.put(bx + 8, by + 9, CP.f);
  if (state === 0) {
    // 待機：寝袋の上に手を置いてくつろぐ
    charBuf.armSeg(bx + 8, by + 10, bx + 7, by + 13, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.armSeg(bx + 7, by + 13, bx + 3, by + 13, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.rect(bx + 1, by + 13, 2, 2, CP.S);
    charBuf.put(bx + 1, by + 14, CP.s);
  } else if (state === 1) {
    // 上げ始め
    charBuf.armSeg(bx + 8, by + 10, bx + 6, by + 11, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.armSeg(bx + 6, by + 11, bx + 2, by + 8, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.rect(bx + 1, by + 7, 2, 2, CP.S);
  } else if (state === 2) {
    // 中間
    charBuf.armSeg(bx + 8, by + 10, bx + 5, by + 7, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.armSeg(bx + 5, by + 7, bx + 2, by + 3, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.rect(bx + 1, by + 2, 2, 2, CP.S);
  } else {
    // 最大伸び
    charBuf.armSeg(bx + 8, by + 9, bx + 5, by + 4, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.armSeg(bx + 5, by + 4, bx + 1, by - 2, CP.A, CP.C, CP.c, CP.f, false);
    charBuf.rect(bx, by - 3, 2, 2, CP.S);
    charBuf.put(bx, by - 2, CP.s);
  }

  charBuf.flush(ctx, px - bx, py - by, rimOpt);

  // 地面完全固定の寝袋（下半身）＋左向きブーツ
  sleepBuf.clear();
  // 左のブーツ（不動）
  sleepBuf.rect(2, 6, 4, 4, CP.B);
  sleepBuf.rect(2, 6, 4, 1, CP.v);
  sleepBuf.rect(1, 9, 5, 1, CP.k);
  // 寝袋本体（不動）
  sleepBuf.rect(6, 3, 21, 7, CP.R);
  sleepBuf.rect(7, 2, 19, 1, CP.T);
  sleepBuf.rect(6, 8, 21, 2, CP.r);
  sleepBuf.rect(12, 3, 1, 6, CP.r);
  sleepBuf.rect(19, 3, 1, 6, CP.r);
  sleepBuf.rect(7, 3, 4, 1, CP.T);
  sleepBuf.rect(14, 3, 4, 1, CP.T);
  sleepBuf.rect(6, 7, 21, 1, CP.y);
  sleepBuf.flush(ctx, fx + 9, fy - 8, rimOpt);
}

// 6. late / midnight: 就寝（胸の中央輪郭だけが1px静かに呼吸。帽子・ブーツ・枕は100%不動）
function paintPoseSleep(ctx, fx, fy, frame, rimOpt) {
  // 地面完全固定のバックパック枕
  drawStaticProp(ctx, PACK_SPR, fx + 31, fy - 8, rimOpt);

  const breathUp = Math.floor(frame / 16) % 2 === 1 ? 1 : 0; // 約3.2秒周期

  sleepBuf.clear();
  // ブーツ（完全固定）
  sleepBuf.rect(2, 8, 4, 4, CP.B);
  sleepBuf.rect(2, 8, 4, 1, CP.v);
  sleepBuf.rect(1, 11, 5, 1, CP.k);

  // 寝袋ベース（完全固定）
  sleepBuf.rect(6, 5, 20, 7, CP.R);
  sleepBuf.rect(6, 10, 20, 2, CP.r);
  sleepBuf.rect(12, 5, 1, 6, CP.r);
  sleepBuf.rect(19, 5, 1, 6, CP.r);
  sleepBuf.rect(7, 4, 18, 1, CP.R);
  sleepBuf.rect(7, 5, 4, 1, CP.T);
  sleepBuf.rect(20, 5, 4, 1, CP.T);

  // 胸・腹の中央上部（幅10px）だけが呼吸で1px上下
  const chestY = 4 - breathUp;
  sleepBuf.rect(12, chestY, 10, 1 + breathUp, CP.R);
  sleepBuf.rect(13, chestY, 8, 1, CP.T);
  if (breathUp) sleepBuf.put(16, chestY + 1, CP.r);

  // 肩の茶色い袖・顔（完全固定）
  sleepBuf.rect(24, 5, 4, 6, CP.C);
  sleepBuf.rect(24, 5, 4, 1, CP.A);
  sleepBuf.rect(24, 9, 4, 2, CP.c);
  sleepBuf.rect(27, 6, 3, 3, CP.S);
  sleepBuf.put(29, 8, CP.s);

  // 顔にのせた傾きカウボーイハット（完全固定）
  sleepBuf.rect(23, 4, 9, 1, CP.b);
  sleepBuf.rect(24, 3, 7, 1, CP.H);
  sleepBuf.rect(25, 1, 5, 2, CP.h);
  sleepBuf.rect(26, 1, 3, 1, CP.H);

  sleepBuf.flush(ctx, fx + 7, fy - 10, rimOpt);
}

// ---------- キャンプシーン全体 ----------
function paintCamp(ctx, Z, frame) {
  const { fx, fy, B, w, h } = Z;
  const F = B.fire;
  const blowing = B.pose === 'crouch' && (frame % 44 >= 30 && frame % 44 < 40);
  const flick = Math.sin(frame * 0.85) * 0.08 + Math.sin(frame * 1.65) * 0.05 + (blowing ? 0.1 : 0);
  const glowStr = Math.max(0, F.glow * 0.52 + flick);

  // 岩棚に揺れる草
  for (const [gx, gy, s] of [[0.49, 0.835, 1], [0.63, 0.832, 3], [0.79, 0.83, 5], [0.83, 0.745, 7], [0.46, 0.91, 9]]) {
    paintGrassTuft(ctx, Math.round(w * gx), Math.round(h * gy), B.hill.grass, frame, s);
  }

  // 焚き火の地面へのディザ照り返し（崖の稜線 ry 以下に厳密クリップして空へ漏らさない）
  ctx.save();
  clipToTerrace(ctx, Z);
  drawDitherStamp(ctx, fx + 7, fy + 1, Math.round(32 * F.glow + 10), Math.round(10 * F.glow + 4), B.rimFire, glowStr);
  if (F.level >= 2 || blowing) {
    drawDitherStamp(ctx, fx + 3, fy, 16, 6, '#FFC65C', glowStr * 0.78);
  }
  ctx.restore();

  const rimAmt = F.level === 0 ? 0.24 : clamp(0.46 + flick, 0.28, 0.7);
  const rimOpt = { outline: B.outline, rim: B.rimFire, rimSide: -1, rimAmt };

  // 地面固定のキャンプ装備
  if (B.pose === 'cook' || B.pose === 'eat') {
    drawStaticProp(ctx, PACK_SPR, fx + 35, fy - 8, rimOpt);
    drawStaticProp(ctx, BEDROLL_SPR, fx + 30, fy, rimOpt);
  } else if (B.pose === 'crouch') {
    drawStaticProp(ctx, PACK_SPR, fx + 35, fy - 8, rimOpt);
    drawStaticProp(ctx, WOOD_PILE_SPR, fx + 28, fy + 1, rimOpt);
  }

  // 奥の石 → 薪 → 炎
  paintStoneRing(ctx, fx, fy, B.hill, false);
  paintLogs(ctx, fx, fy);
  paintCampFlame(ctx, fx, fy, F.level, frame, blowing ? 2 : 0);

  // 人物（cook の場合は三脚・鍋の前壁と棒を正しい前後順で描画）
  if (B.pose === 'cook') {
    paintTripodBack(ctx, fx, fy);
    paintPoseCook(ctx, fx, fy, frame, rimOpt, flick);
  } else if (B.pose === 'eat') {
    paintPoseEat(ctx, fx, fy, frame, rimOpt);
  } else if (B.pose === 'crouch') {
    paintPoseCrouch(ctx, fx, fy, frame, rimOpt);
  } else if (B.pose === 'pack') {
    paintPosePack(ctx, fx, fy, frame, rimOpt);
  } else if (B.pose === 'situp') {
    paintPoseSitUp(ctx, fx, fy, frame, rimOpt);
  } else {
    paintPoseSleep(ctx, fx, fy, frame, rimOpt);
  }

  // 手前の石
  paintStoneRing(ctx, fx, fy, B.hill, true);

  // 焚き火の煙・火の粉
  const smokeCol = B.pose === 'cook' ? '#E4C8C4' : F.smoke === 'thin' ? '#B8B0CC' : '#7E8EB8';
  paintClusterSmoke(ctx, fx, fy - (B.pose === 'cook' ? 13 : 6), frame, F.smoke, smokeCol);
  if (F.sparks) paintSparks(ctx, fx, fy - 2, frame);
}

// ---------- 喫煙エフェクト（記録後9分間：口元の火種＋紫煙＋吐き出す煙） ----------
const SMOKE_MS = 540000;
function paintCigSmoke(ctx, Z, frame, smoke) {
  const { h, B, fx, fy } = Z;
  const fadeEnd = clamp((SMOKE_MS - smoke) / 60000, 0, 1);
  const fadeLong = 1 - 0.3 * clamp(smoke / SMOKE_MS, 0, 1);
  const life = fadeEnd * fadeLong;
  if (life <= 0.02) return;

  let ox, oy, dir = -1, tall = 26, suppressPuff = false;
  if (!Z.near) {
    const yf = Math.round(h * 0.675);
    const bob = ((Math.floor(frame / 3) % 4) & 1) === 1 ? -1 : 0;
    ox = Math.round(Z.roadX(yf)) - 3;
    oy = yf - 11 + bob;
    tall = 14;
  } else if (B.pose === 'cook') {
    ox = fx + 15;
    oy = fy - 14;
  } else if (B.pose === 'eat') {
    const step = Math.floor(frame / 7) % 6;
    if (step === 3 || step === 4) suppressPuff = true; // マグを口に当てている間は吐き出しを抑える
    ox = fx + 15;
    oy = fy - 14;
  } else if (B.pose === 'crouch') {
    const blowing = frame % 44 >= 30 && frame % 44 < 40;
    ox = fx + 13 + (blowing ? -1 : 0);
    oy = fy - 11;
    if (blowing) suppressPuff = true;
  } else if (B.pose === 'pack') {
    ox = fx + 23;
    oy = fy - 15;
    dir = 1;
  } else if (B.pose === 'situp') {
    ox = fx + 20;
    oy = fy - 12;
  } else {
    ox = fx + 36;
    oy = fy - 3;
    dir = 1;
    tall = 22;
  }

  // 約4秒周期（40フレーム）で赤く強まる火種
  const cyc = frame % 40;
  const inhaling = !suppressPuff && cyc >= 2 && cyc <= 9;
  fillR(ctx, inhaling ? '#FFB84D' : '#D93B18', ox, oy);
  if (inhaling && Z.near) fillR(ctx, '#FF521B', ox + dir, oy);

  // 常時ゆらゆら昇る細い紫煙
  const col = B.breath;
  for (let k = 1; k <= tall; k++) {
    const p = k / tall;
    if (Math.sin(p * 10 - frame * 0.4) > 0.68) continue;
    const x = Math.round(ox + dir * p * p * 6 + Math.sin(p * 5.2 - frame * 0.28) * (0.6 + p * 2.2));
    const y = oy - k;
    const d = (1 - p) * 0.72 * life;
    if (d > bayer(x, y)) fillR(ctx, col, x, y);
  }

  // 吸い込み後に吐き出すディザ煙クラウド
  if (!suppressPuff && cyc >= 12 && cyc < 34) {
    const t = (cyc - 12) / 22;
    const px = Math.round(ox + dir * (2 + t * (Z.near ? 11 : 6)));
    const py = Math.round(oy - 1 - t * (Z.near ? 14 : 8));
    const rx = Math.round(1 + t * (Z.near ? 4.2 : 2.2));
    const ry = Math.round(1 + t * (Z.near ? 2.4 : 1.4));
    drawDitherStamp(ctx, px, py, rx, ry, col, (1 - t) * 0.85 * life);
  }
}

// ---------- 静的レイヤーキャッシュ & 公開関数 ----------
const layerCache = new Map();
function getLayers(band, w, h) {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const key = `${band}|${w}|${h}`;
  let entry = layerCache.get(key);
  if (entry) return entry;
  try {
    const sky = new OffscreenCanvas(w, h);
    const land = new OffscreenCanvas(w, h);
    const Z = makeGeom(band, w, h);
    paintSky(sky.getContext('2d'), Z);
    if (Z.near) paintBasinAndHill(land.getContext('2d'), Z);
    else paintDesert(land.getContext('2d'), Z);
    entry = { sky, land, Z };
  } catch {
    return null;
  }
  if (layerCache.size >= 16) layerCache.clear();
  layerCache.set(key, entry);
  return entry;
}

export function drawScene(ctx, w, h, { band, frame, smoke } = {}) {
  if (!BANDS[band]) band = 'noon';
  frame = frame | 0;
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = false;
  const layers = getLayers(band, w, h);
  if (layers) {
    const Z = layers.Z;
    ctx.drawImage(layers.sky, 0, 0);
    paintStarsDyn(ctx, Z, frame);
    paintClouds(ctx, Z, frame);
    paintBirds(ctx, Z, frame);
    ctx.drawImage(layers.land, 0, 0);
    paintShimmer(ctx, Z, frame);
    if (Z.near) paintCamp(ctx, Z, frame);
    else paintTraveler(ctx, Z, frame);
    if (typeof smoke === 'number' && smoke >= 0 && smoke < SMOKE_MS) {
      paintCigSmoke(ctx, Z, frame, smoke);
    }
  } else {
    const Z = makeGeom(band, w, h);
    paintSky(ctx, Z);
    paintStarsDyn(ctx, Z, frame);
    paintClouds(ctx, Z, frame);
    paintBirds(ctx, Z, frame);
    if (Z.near) paintBasinAndHill(ctx, Z);
    else paintDesert(ctx, Z);
    paintShimmer(ctx, Z, frame);
    if (Z.near) paintCamp(ctx, Z, frame);
    else paintTraveler(ctx, Z, frame);
    if (typeof smoke === 'number' && smoke >= 0 && smoke < SMOKE_MS) {
      paintCigSmoke(ctx, Z, frame, smoke);
    }
  }
}
