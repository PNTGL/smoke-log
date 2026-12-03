// 遠景シーン（T15b）。DOM・localStorage・Date.now() は触らない。
// drawScene(ctx, w, h, { band, frame, smoke }) だけを公開する。
// 動かない部分（空・地形・近景の岩）は (band, w, h) ごとに一度だけ OffscreenCanvas に描いて使い回し、
// 毎フレームは動く部分（雲・星の瞬き・霞・人物・炎・煙）だけを描く。

// ---------- 小さな道具 ----------
let G = null; // いま描いている先
function R(c, x, y, w = 1, h = 1) {
  G.fillStyle = c;
  G.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}
const clampN = (v, a, b) => (v < a ? a : v > b ? b : v);
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hs(a, b = 0) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, s) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hs(i, s) * (1 - u) + hs(i + 1, s) * u;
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
  const q = (v) => Math.round(clampN(v, 0, 255));
  return '#' + ((1 << 24) | (q(r) << 16) | (q(g) << 8) | q(b)).toString(16).slice(1);
}
function mix(a, b, t) {
  const A = rgb(a);
  const B = rgb(b);
  return hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
}
function rgba(c, a) {
  const v = rgb(c);
  return `rgba(${v[0]},${v[1]},${v[2]},${Math.round(a * 1000) / 1000})`;
}
function ellipseRows(cx, cy, rx, ry, c) {
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
    R(c, cx - half, cy + dy, 2 * half + 1, 1);
  }
}
// 上下に並べた色の帯。境目は市松でなじませる。
function gradRows(cols, y0, y1, w) {
  const n = cols.length;
  const Hh = y1 - y0;
  const edge = (i) => y0 + Math.round((i * Hh) / n);
  for (let i = 0; i < n; i++) R(cols[i], 0, edge(i), w, edge(i + 1) - edge(i));
  for (let i = 1; i < n; i++) {
    const yb = edge(i);
    for (let x = 0; x < w; x++) {
      if (x % 4 === 0) R(cols[i], x, yb - 2, 1, 1);
      if ((x & 1) === 0) R(cols[i], x, yb - 1, 1, 1);
      if ((x & 1) === 1) R(cols[i - 1], x, yb, 1, 1);
      if (x % 4 === 2) R(cols[i - 1], x, yb + 1, 1, 1);
    }
  }
}

// ---------- 時間帯ごとの設定（11通り。描画関数はこの表を見て描く） ----------
// 色の停止点から n 本の帯の色を作る
function ramp(stops, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = (i / (n - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(p));
    out.push(mix(stops[k], stops[k + 1], p - k));
  }
  return out;
}
// 項目の意味：
//   near：構図（true=近景の岩棚 / false=引いた荒野）
//   dir：光の向き（-1=左から、1=右から）、k・a：地形の色味（掛ける・足す）、hm：霞の強さ、hzc：地平線の色
//   mist・mistA：霧の色と濃さ、fog：谷の朝霧、haze：[流れる霞の濃さ, 本数]、shimmer：陽炎のずれ幅（0=なし）
//   sky：空の色の帯、sun：太陽（x は幅比、dy は地平線からのずれ、yf は高さ比）、moon：月、stars：星の数、starY：星を置く高さ比、
//   starB：星の最低の明るさ、mw：天の川の濃さ（0=なし）、clouds：雲の種類、rim：稜線の縁の色、shLen・shA：メサの影
//   cast：人物の影 [向き, 長さ]（引いた荒野）、pose：人物の姿勢（近景）、fire：火の大きさ、hp：近景の丘の色、breath：人物の煙の色
const BANDS = {
  dawn: {
    near: true, dir: -1, k: [0.26, 0.26, 0.42], a: [16, 12, 34], hm: 0.7, hzc: '#8A6078', mist: '#6A5A88', mistA: 0.26, fog: 0.4,
    sky: ramp(['#141C3A', '#3A3A66', '#9A6A7A', '#E8A27A'], 8), rim: '#D88C70', shLen: 0.3, shA: 0.2,
    sun: { x: 0.26, dy: 2, rings: [[56, 12, 'rgba(255,150,110,0.10)'], [36, 9, 'rgba(255,170,120,0.12)'], [22, 6, 'rgba(255,190,130,0.16)']] },
    moon: null, stars: 18, starY: 0.55, starB: 0, mw: 0, clouds: 'dawn', haze: [0.12, 5], shimmer: 0,
    mesaDk: ['#0A0A1E', 0.3], pose: 'situp', fire: { glow: 0.42, flame: 0, wid: 0, smoke: 'thin', sparks: false }, hp: 'dawn', breath: '#E6E8F4',
  },
  early: {
    near: true, dir: -1, k: [0.74, 0.74, 0.86], a: [24, 10, 14], hm: 0.6, hzc: '#F0B890', mist: '#F0D0C8', mistA: 0.34, fog: 1,
    sky: ramp(['#4A6A9A', '#9AA8C0', '#F0C8A0', '#F6B07A'], 8), rim: '#FFC890', shLen: 0.8, shA: 0.22,
    sun: { x: 0.2, dy: -1, r: 6, c: '#FFF0C8', rings: [[30, 16, 'rgba(255,200,150,0.10)'], [20, 12, 'rgba(255,215,160,0.14)'], [12, 8, 'rgba(255,230,180,0.22)']] },
    moon: null, stars: 0, mw: 0, clouds: 'early', haze: [0.3, 8], shimmer: 0,
    mesaDk: null, pose: 'pack', fire: { glow: 0.34, flame: 0, wid: 0, smoke: 'thin', sparks: false }, hp: 'early', breath: '#F6F2EC',
  },
  morning: {
    near: false, dir: -1, k: [1.0, 0.93, 0.86], a: [0, 0, 0], hm: 1, hzc: '#F2C6A2', mist: '#F6D6BE', mistA: 0.34,
    sky: ['#6AA4D4', '#86B6DA', '#A6C8E0', '#D8D4C2', '#F1D0AA', '#F7BE92'], rim: null, shLen: 0.9, shA: 0.22,
    sun: { x: 0.22, dy: -7, r: 6, c: '#FFF2CC', rings: [[26, 20, 'rgba(255,225,170,0.10)'], [17, 13, 'rgba(255,225,170,0.14)'], [11, 9, 'rgba(255,235,190,0.22)']] },
    moon: null, stars: 0, mw: 0, clouds: 'morning', haze: [0.26, 9], shimmer: 0, cast: [1, 9], breath: '#F4F2EC',
  },
  forenoon: {
    near: false, dir: -1, k: [1, 0.98, 0.94], a: [0, 0, 0], hm: 0.85, hzc: '#CFE4EE', mist: '#DCEBF2', mistA: 0.2,
    sky: ramp(['#3E86C8', '#78B4E0', '#C6E2F0'], 6), rim: null, shLen: 0.45, shA: 0.2,
    sun: { x: 0.4, yf: 0.17, r: 6, c: '#FFF8D4', rings: [[17, 17, 'rgba(255,250,210,0.10)'], [11, 11, 'rgba(255,250,210,0.16)']] },
    moon: null, stars: 0, mw: 0, clouds: 'forenoon', haze: [0.12, 6], shimmer: 0, cast: [1, 5], breath: '#F8F8F2',
  },
  noon: {
    near: false, dir: 1, k: [1, 1, 1], a: [0, 0, 0], hm: 1, hzc: '#C6E0EE', mist: '#DCEBF2', mistA: 0.16,
    sky: ['#2E7EC4', '#4690D0', '#5FA3DB', '#7DB8E2', '#9ACDEB', '#C8E4F2'], rim: null, shLen: 0.12, shA: 0.18,
    sun: { x: 0.74, yf: 0.1, r: 6, c: '#FFF8D4', rings: [[17, 17, 'rgba(255,250,210,0.10)'], [11, 11, 'rgba(255,250,210,0.16)']] },
    moon: null, stars: 0, mw: 0, clouds: 'noon', haze: [0.07, 6], shimmer: 1, cast: [0, 5], breath: '#FAFAF6',
  },
  afternoon: {
    near: false, dir: 1, k: [1, 0.96, 0.87], a: [8, 3, 0], hm: 0.95, hzc: '#E8D8B8', mist: '#EEDCBE', mistA: 0.24,
    sky: ramp(['#3A7EC0', '#8AB8DA', '#E8D8B8'], 6), rim: null, shLen: 0.5, shA: 0.2,
    sun: { x: 0.86, yf: 0.2, r: 6, c: '#FFF4CC', rings: [[19, 19, 'rgba(255,240,190,0.10)'], [12, 12, 'rgba(255,240,190,0.17)']] },
    moon: null, stars: 0, mw: 0, clouds: 'afternoon', haze: [0.16, 8], shimmer: 2, cast: [-1, 7], breath: '#FAF8F0',
  },
  dusk: {
    near: true, dir: -1, k: [0.4, 0.3, 0.38], a: [30, 14, 26], hm: 0.4, hzc: '#E8A068', mist: '#9A72A0', mistA: 0.28, fog: 0,
    sky: ramp(['#5A4A7A', '#C07A6A', '#F0A860', '#F8D088'], 8), rim: '#F8B060', shLen: 0.6, shA: 0.25,
    sun: { x: 0.28, dy: -14, r: 7, c: '#FFE4A0', r2: 4, c2: '#FFF4C8', rings: [[40, 22, 'rgba(255,175,90,0.10)'], [26, 16, 'rgba(255,185,100,0.14)'], [16, 11, 'rgba(255,205,120,0.22)']] },
    moon: null, stars: 0, mw: 0, clouds: 'dusk', haze: [0.18, 6], shimmer: 0,
    mesaDk: ['#12081A', 0.3], pose: 'crouch', fire: { glow: 0.5, flame: 4, wid: 3, smoke: 'night', sparks: true }, hp: 'dusk', breath: '#FFEAD4',
  },
  sunset: {
    near: true, dir: -1, k: [0.28, 0.2, 0.3], a: [26, 10, 40], hm: 0.3, hzc: '#E49A62', mist: '#7A62A8', mistA: 0.3,
    sky: ['#2A2250', '#463062', '#6B3A66', '#A24A62', '#CC5A48', '#E8743C', '#F09444', '#F7C066'],
    rim: '#F4944A', shLen: 0.5, shA: 0.25,
    sun: { x: 0.34, dy: -3, r: 8, c: '#FFDD92', r2: 5, c2: '#FFF0B8', strip: 'rgba(255,210,120,0.22)', rings: [[46, 24, 'rgba(255,170,80,0.10)'], [30, 18, 'rgba(255,180,90,0.14)'], [19, 13, 'rgba(255,200,110,0.22)']] },
    moon: null, stars: 0, mw: 0, clouds: 'sunset', haze: [0.2, 6], shimmer: 0,
    mesaDk: ['#12081A', 0.42], pose: 'cook', fire: { glow: 1.15 }, hp: 'evening', breath: '#FFF0DA',
  },
  night: {
    near: true, dir: -1, k: [0.14, 0.16, 0.3], a: [10, 10, 30], hm: 0.7, hzc: '#5A3A5A', mist: '#40306A', mistA: 0.24, fog: 0,
    sky: ramp(['#141A3A', '#2A2A5A', '#5A3A5A'], 7), rim: '#7A5A8A', shLen: 0.3, shA: 0.25,
    sun: { x: 0.3, dy: 0, rings: [[60, 8, 'rgba(200,100,100,0.08)'], [38, 6, 'rgba(220,120,100,0.10)']] },
    moon: null, stars: 9, starY: 0.5, starB: 1, mw: 0, clouds: 'night', haze: [0.14, 6], shimmer: 0,
    mesaDk: ['#0A0818', 0.36], pose: 'eat', fire: { glow: 0.95, flame: 9, wid: 6, smoke: 'night', sparks: true }, hp: 'dim', breath: '#E8E6F4',
  },
  late: {
    near: true, dir: 1, k: [0.1, 0.14, 0.26], a: [8, 12, 30], hm: 0.8, hzc: '#2A3E66', mist: '#33497A', mistA: 0.22,
    sky: ['#060A1C', '#0A1226', '#0E1A38', '#142444', '#1C2C4E', '#2A3E66'],
    rim: '#4C6290', shLen: 0.3, shA: 0.25,
    sun: null, moon: { x: 0.74, yf: 0.355 }, stars: 100, starY: 1, starB: 0, mw: 1, clouds: 'late', haze: [0.13, 6], shimmer: 0,
    mesaDk: ['#050816', 0.3], pose: 'sleep', fire: { glow: 0.8, flame: 6, wid: 4, smoke: 'night', sparks: true }, hp: 'night', breath: '#E2EAF8',
  },
  midnight: {
    near: true, dir: 1, k: [0.07, 0.1, 0.2], a: [5, 8, 24], hm: 0.8, hzc: '#141E3A', mist: '#1E2C54', mistA: 0.2, fog: 0,
    sky: ramp(['#04060F', '#0A1028', '#141E3A'], 6), rim: '#3E5280', shLen: 0.3, shA: 0.25,
    sun: null, moon: null, stars: 190, starY: 1, starB: 0, mw: 2.4, clouds: 'none', haze: [0.1, 5], shimmer: 0,
    mesaDk: ['#03040C', 0.3], pose: 'sleep', fire: { glow: 0.34, flame: 0, wid: 0, smoke: 'none', sparks: false }, hp: 'deep', breath: '#DCE6F8',
  },
};
for (const b of Object.values(BANDS)) {
  b.T = (c) => {
    const v = rgb(c);
    return hex(v[0] * b.k[0] + b.a[0], v[1] * b.k[1] + b.a[1], v[2] * b.k[2] + b.a[2]);
  };
}

const M = {
  lit: '#C9693C', shade: '#8E4A30', top: '#DDA878', talusL: '#B9774C', talusS: '#85553C',
  strata: ['#E0A468', '#A24E34', '#E6C494', '#8A3E2C'],
};

// 人物の色（4つの場面で共通）
const P = {
  H: '#5A3E2A', h: '#3E2A1C', R: '#6E7F5A', r: '#55643F', K: '#6E5A3A', k: '#574729',
  E: '#A8744C', C: '#8A5A3A', c: '#6A4228', P: '#4A4038', B: '#2E2620', S: '#D59A6E',
};
function sprite(rowsArr, x, y, outline, flip) {
  if (flip) rowsArr = rowsArr.map((r) => [...r].reverse().join(''));
  if (outline) {
    const occ = (i, j) => j >= 0 && j < rowsArr.length && i >= 0 && i < rowsArr[j].length && rowsArr[j][i] !== '.' && P[rowsArr[j][i]];
    for (let j = -1; j <= rowsArr.length; j++) {
      for (let i = -1; i <= 40; i++) {
        if (occ(i, j)) continue;
        if (occ(i - 1, j) || occ(i + 1, j) || occ(i, j - 1) || occ(i, j + 1)) R(outline, x + i, y + j, 1, 1);
      }
    }
  }
  for (let j = 0; j < rowsArr.length; j++) {
    const row = rowsArr[j];
    let i = 0;
    while (i < row.length) {
      const ch = row[i];
      if (ch === '.' || !P[ch]) { i++; continue; }
      let k = i;
      while (k < row.length && row[k] === ch) k++;
      R(P[ch], x + i, y + j, k - i, 1);
      i = k;
    }
  }
}


// 近景の丘の色（遠景より濃く、彩度も高い）
const HP = {
  evening: {
    base: '#6E2E42', mid: '#85394A', hi: '#B8604E', rim: '#F4944A', dk: '#431F3A', ol: '#2A1030',
    crack: '#22102A', soil: '#8E4C46', soilHi: '#AA6258', pebble: '#A66E60', g1: '#C48C46', g2: '#8E5C30',
  },
  night: {
    base: '#25335A', mid: '#2F4170', hi: '#4E6698', rim: '#92AADC', dk: '#172240', ol: '#0A1230',
    crack: '#080E26', soil: '#34436E', soilHi: '#475A8C', pebble: '#5C6E9C', g1: '#8E8F6C', g2: '#5C5C48',
  },
};

const palMix = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], typeof b === 'string' ? b : b[k], t)]));
HP.early = {
  base: '#7A4A52', mid: '#9A5E5A', hi: '#D08A68', rim: '#FFC890', dk: '#52303E', ol: '#34182E',
  crack: '#2A1428', soil: '#A0625A', soilHi: '#BC7A68', pebble: '#BC8070', g1: '#D0A050', g2: '#9A6C3A',
};
HP.dawn = { ...palMix(HP.night, HP.evening, 0.3), rim: '#D8906E' };
HP.dusk = { ...palMix(HP.evening, HP.early, 0.22), rim: '#F8B060' };
HP.dim = { ...palMix(HP.night, HP.evening, 0.25), rim: '#8A6A9A' };
HP.deep = { ...palMix(HP.night, '#04060F', 0.4), rim: '#5A6E9A' };

// ---------- 画面の寸法 ----------
function pchip(xs, ys) {
  const n = xs.length;
  const d = [];
  const m = new Array(n);
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const hh = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / hh;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hh * m[i + 1];
  };
}
function vn2(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hs(xi * 7 + s, yi), b = hs(xi * 7 + 7 + s, yi), c = hs(xi * 7 + s, yi + 1), d = hs(xi * 7 + 7 + s, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
// 丘の稜線（列ごとの y）。左下 (35%,95%) から右上 (100%,66%) へなだらかに盛り上がる。
function ridgeArr(w, h) {
  const K = [[0.2, 1.03], [0.3, 0.985], [0.36, 0.945], [0.44, 0.86], [0.52, 0.78], [0.6, 0.735], [0.7, 0.7], [0.82, 0.676], [1.0, 0.66]];
  const f = pchip(K.map((k) => k[0] * w), K.map((k) => k[1] * h));
  const arr = [];
  for (let x = 0; x < w; x++) arr.push(Math.round(f(x) + (vnoise(x / 10, 31) - 0.5) * 3 + (vnoise(x / 3, 32) - 0.5) * 1.2));
  return arr;
}

function geom(band, w, h) {
  const B = BANDS[band];
  const hz = Math.round(h * 0.4);
  const Z = { band, B, w, h, hz, u: hz / 165, near: B.near };
  Z.H = (c, t) => mix(B.T(c), B.hzc, clampN(t * B.hm, 0, 1));
  Z.roadX = (y) => {
    const t = clampN((y - hz) / (h - hz), 0, 1);
    return w * (0.64 - 0.34 * t) + Math.sin(t * 6.5 + 0.4) * w * 0.07 * Math.min(1, t * 1.3);
  };
  Z.roadHalf = (y) => 0.4 + 11 * Math.pow(clampN((y - hz) / (h - hz), 0, 1), 1.3);
  Z.groundAt = (y) => {
    const uu = clampN((y - hz) / (h - hz), 0, 1);
    return mix(mix(B.T('#D6AC78'), B.T('#AA7644'), Math.min(1, uu * 1.3)), B.hzc, 0.55 * B.hm * Math.pow(1 - uu, 1.8));
  };
  Z.sunX = Math.round(w * (B.sun ? B.sun.x : 0.5));
  if (Z.near) {
    Z.ry = ridgeArr(w, h);
    Z.pal = HP[B.hp];
    Z.fx = Math.round(w * 0.56);
    Z.fy = Math.round(h * 0.785);
  }
  return Z;
}

// ---------- 空（動かない部分） ----------
function disc(cx, cy, r, c) {
  ellipseRows(cx, cy, r, r, c);
}
function paintSky(Z) {
  const { w, h, hz, B } = Z;
  gradRows(B.sky, 0, hz + 8, w);
  const S = B.sun;
  if (S) {
    const sx = Z.sunX;
    const sy = S.yf != null ? Math.round(h * S.yf) : hz + S.dy;
    for (const [rx, ry, c] of S.rings) ellipseRows(sx, sy, rx, ry, c);
    if (S.r) disc(sx, sy, S.r, S.c);
    if (S.r2) disc(sx, sy, S.r2, S.c2);
    if (S.strip) R(S.strip, 0, hz - 3, w, 3);
  }
  if (B.mw) {
    // 天の川（mw が大きいほど幅広く、濃く、はっきり）
    const hw = Math.round(22 * (B.mw > 1 ? 1.5 : 1));
    for (let y = 0; y < hz - 2; y++) {
      const cx = w * (0.1 + 0.6 * (y / hz)) + Math.sin(y / 9) * 5;
      for (let x = Math.round(cx - hw); x < cx + hw; x++) {
        const d = Math.abs(x - cx) / hw;
        const pr = (1 - d) * 0.5 * B.mw;
        if (hs(x, y + 500) < pr) R(`rgba(150,170,225,${((d < 0.45 ? 0.1 : 0.05) * Math.min(B.mw, 2.2)).toFixed(3)})`, x, y, 1, 1);
      }
    }
  }
  if (B.stars) {
    // 星（3段階の明るさ）
    for (const s of stars(Z)) {
      R(['#5A6A90', '#A8B8D8', '#F0F4FF'][s.b], s.x, s.y, 1, 1);
      if (s.b === 2 && s.i % 3 === 0) {
        R('#7A8AB0', s.x - 1, s.y, 1, 1);
        R('#7A8AB0', s.x + 1, s.y, 1, 1);
        R('#7A8AB0', s.x, s.y - 1, 1, 1);
        R('#7A8AB0', s.x, s.y + 1, 1, 1);
      }
    }
  }
  if (B.moon) {
    const mx = Math.round(w * B.moon.x);
    const my = Math.round(h * B.moon.yf);
    ellipseRows(mx, my, 18, 18, 'rgba(190,210,255,0.08)');
    ellipseRows(mx, my, 11, 11, 'rgba(200,220,255,0.12)');
    disc(mx, my, 6, '#E8ECD8');
    R('#C8CCB8', mx - 2, my - 2, 2, 2);
    R('#C8CCB8', mx + 1, my + 1, 2, 2);
    R('#D4D8C4', mx - 3, my + 2, 1, 1);
  }
}
function stars(Z) {
  if (Z.stars) return Z.stars;
  const B = Z.B;
  const rnd = mulberry32(4242);
  const out = [];
  const mx = B.moon ? Math.round(Z.w * B.moon.x) : -99;
  const my = B.moon ? Math.round(Z.h * B.moon.yf) : -99;
  const ymax = Math.round((Z.hz - 6) * (B.starY || 1));
  for (let i = 0; i < B.stars; i++) {
    const x = Math.floor(rnd() * Z.w);
    const y = Math.floor(rnd() * ymax);
    if (Math.abs(x - mx) < 12 && Math.abs(y - my) < 12) continue;
    const r = rnd();
    out.push({ x, y, b: Math.max(B.starB || 0, r < 0.55 ? 0 : r < 0.88 ? 1 : 2), i });
  }
  Z.stars = out;
  return out;
}

// ---------- 地形（動かない部分） ----------
function mist(Z, y, hgt, a) {
  const { w, B } = Z;
  for (let r = 0; r < hgt; r++) {
    const f = (r + 1) / hgt;
    R(rgba(B.mist, a * B.mistA * f * 1.6), 0, y - hgt + r + 1, w, 1);
  }
}
function ridge(Z, amp, t, seed, base) {
  const { w } = Z;
  const c = Z.H('#7A4E46', t);
  const c2 = Z.H('#B4705A', t);
  for (let x = 0; x < w; x++) {
    const n = vnoise(x / 11 + seed, seed) * 0.7 + vnoise(x / 4 + seed, seed + 1) * 0.3;
    const y = Math.round(base - amp * (0.2 + 0.8 * n));
    R(c, x, y, 1, base - y + 2);
    if (hs(x, seed) < 0.3) R(c2, x, y, 1, 1);
  }
}

// メサ。[x0,x1) は崖の幅、base は裾の y、hgt は高さ。
// 頂は平らだが少しでこぼこ、崖は列ごとに高さが揺れ、縦の溝と途切れる地層があり、
// 下は裾の広がる崩れた斜面（テイラス）で地面になじむ。
function mesa(Z, x0, x1, base, hgt, t, seed, d) {
  const { B } = Z;
  hgt = Math.round(hgt);
  const n = x1 - x0;
  if (hgt < 3 || n < 4) return;
  const dkc = B.mesaDk ? B.mesaDk[0] : null;
  const mk = dkc ? B.mesaDk[1] * (1 - t) : 0;
  const H = (c) => (dkc ? mix(Z.H(c, t), dkc, mk) : Z.H(c, t));
  const top = base - hgt;
  const tw = Math.max(2, Math.round(hgt * 0.55));
  const tf = Z.near ? clampN(Math.round(hgt * 0.14), 1, 4) : hgt > 14 ? 2 : 1;
  const Lc = H(M.lit), Mc = H(mix(M.lit, M.shade, 0.5)), Sc = H(M.shade);
  const Tc = H(M.top), TL = H(M.talusL), TS = H(M.talusS);
  const ST = M.strata.map(H);
  const gC = Z.groundAt(base);
  const rimC = B.rim ? mix(B.rim, B.hzc, t * 0.5) : null;
  const dir = B.dir;
  const rough = hgt > 12 ? 1 : 0.6;
  const notch = Math.floor(hs(seed, 3) * (n - 8)) + 3;
  const nl = 2 + Math.floor(hs(seed, 4) * 4);
  // 列ごとの頂と崖の下端
  const ty = [], cb = [];
  const ch = Math.max(3, Math.round(hgt * 0.7));
  for (let i = 0; i < n; i++) {
    const e = Math.min(i, n - 1 - i);
    const sh = e === 0 ? (hgt > 10 ? 2 : 1) : e === 1 && hgt > 10 ? 1 : 0;
    let y = top + sh + Math.round((vnoise(i / 5 + seed * 3, seed) * 2.4 + (hs(i, seed) < 0.15 ? 1 : 0)) * rough) - 1;
    if (i >= notch && i < notch + nl && hgt > 8) y += 2;
    ty.push(y);
    const cn = vnoise(i / 3.5 + seed, seed + 7);
    cb.push(clampN(top + Math.round(ch * (0.74 + 0.5 * cn)), y + 2, base - 2));
  }
  const bands = hgt > 20 ? 4 : hgt > 12 ? 3 : 2;
  const litOf = (i) => (dir < 0 ? 1 - i / (n - 1) : i / (n - 1));
  for (let i = 0; i < n; i++) {
    const x = x0 + i;
    const lit = litOf(i);
    const face = lit > 0.66 ? Lc : lit > 0.33 ? Mc : Sc;
    const y0 = ty[i], y1 = cb[i];
    R(face, x, y0, 1, y1 - y0);
    // 端の縁
    if (i === 0 || i === n - 1) R(lit > 0.5 ? mix(face, '#ffffff', 0.12) : mix(face, '#000000', 0.25), x, y0 + 1, 1, y1 - y0 - 1);
    // 地層（崖の面にだけ、ところどころ途切れる）
    if (d > 0.25) {
      for (let k = 0; k < bands; k++) {
        if (hs((i >> 2) + k * 17, seed) < 0.3) continue;
        const yy = y0 + 2 + Math.round(((y1 - y0 - 3) * (k + 0.7)) / (bands + 0.3)) + Math.round(vnoise(i / 7, seed + k) * 1.6);
        if (yy >= y1 - 1) continue;
        const c = mix(face, ST[(k + seed) % 4], 0.55);
        R(k % 2 ? mix(c, '#000000', 0.18) : c, x, yy, 1, d > 0.6 && k % 2 === 0 ? 2 : 1);
      }
    }
    // 縦の溝
    if (d > 0.45 && i > 0 && i < n - 1 && hs(x, seed + 99) < 0.1) {
      const len = Math.round((y1 - y0) * (0.35 + 0.6 * hs(x, seed + 5)));
      R(mix(face, '#000000', 0.2), x, y0 + tf + 1, 1, len);
      if (lit > 0.5 && d > 0.6) R(mix(face, '#ffffff', 0.1), x + 1, y0 + 2, 1, Math.max(1, len - 2));
    }
    // 崖下のテイラス
    const tc = lit > 0.5 ? TL : TS;
    R(tc, x, y1, 1, base - y1);
    if (d > 0.3) for (let y = y1; y < base; y++) if (hs(x, y + seed) < 0.25) R(lit > 0.5 ? TS : TL, x, y, 1, 1);
    if (hs(x, seed + 55) < 0.1) R(mix(tc, '#000000', 0.2), x, y1 + 1, 1, Math.max(1, (base - y1) >> 1));
    R(mix(tc, gC, 0.5), x, base - 1, 1, 1);
    // 頂
    R(Tc, x, y0, 1, tf);
    if (tf > 2) R(mix(Tc, face, 0.4), x, y0 + tf - 1, 1, 1);
    if (rimC) R(rimC, x, y0, 1, 1);
  }
  // 裾の斜面（崖の左右に広がる）
  for (let k = 1; k <= tw; k++) {
    for (const side of [-1, 1]) {
      const x = side < 0 ? x0 - k : x1 - 1 + k;
      const eb = side < 0 ? cb[0] : cb[n - 1];
      let y = base - Math.round((base - eb) * Math.pow(1 - (k - 1) / tw, 1.8));
      if (hs(x, seed + 3) < 0.3) y -= 1;
      y = Math.min(y, base - 1);
      const litS = (side < 0) === (dir < 0);
      const tc = litS ? TL : TS;
      R(tc, x, y, 1, base - y);
      if (d > 0.3) for (let yy = y; yy < base; yy++) if (hs(x, yy + seed) < 0.25) R(litS ? TS : TL, x, yy, 1, 1);
      R(mix(tc, gC, 0.5), x, base - 1, 1, 1);
      if (rimC && litS) R(rimC, x, y, 1, 1);
    }
  }
  // 地面に落ちる影
  const ext = Math.round(hgt * B.shLen);
  const sx0 = dir < 0 ? x0 : x0 - ext;
  const sa = B.shA * (1 - Math.min(0.8, t));
  R(`rgba(24,12,10,${sa})`, sx0, base, n + ext, 1);
  if (ext > 5) R(`rgba(24,12,10,${sa * 0.8})`, sx0 + 2, base + 1, n + ext - 3, 1);
}

// 遠景のメサの列。行は [裾の y のずれ, 霞, 描き込み, [[中心, 幅, 高さ], ...]]
function mesaRows(Z, rows) {
  const { w, hz, u } = Z;
  rows.forEach(([off, t, d, list, seed, mistA]) => {
    const base = hz + off;
    list.forEach(([cx, wf, hk], i) => {
      const x0 = Math.round((cx - wf / 2) * w);
      const x1 = Math.round((cx + wf / 2) * w);
      if (Z.riverX) {
        const rx = Z.riverX(base);
        if (rx >= x0 - 3 && rx <= x1 + 3) return;
      }
      mesa(Z, x0, x1, base, hk * u, t, i + seed, d);
    });
    if (mistA) mist(Z, base + 2, 6, mistA);
  });
}

// 地面の色むら（遠いほど横に長く）
function groundPatches(Z, y0, y1, tone) {
  const { w, h, hz, B } = Z;
  for (let y = y0; y < y1; y++) {
    const uu = clampN((y - hz) / (h - hz), 0, 1);
    const sx = 22 - 10 * uu;
    const base = Z.groundAt(y);
    const lc = mix(base, tone || B.mist, 0.2);
    const dc = mix(base, '#000000', 0.13);
    let cls = 0, rx0 = 0;
    for (let x = 0; x <= w; x++) {
      let c = 0;
      if (x < w) {
        const nz = vn2(x / sx, y / 2.4, 5);
        c = nz > 0.64 ? 1 : nz < 0.3 ? 2 : 0;
      }
      if (c !== cls) {
        if (cls) R(cls === 1 ? lc : dc, rx0, y, x - rx0, 1);
        cls = c;
        rx0 = x;
      }
    }
  }
}

function shrub(Z, x, y, depth) {
  const s = Math.floor(depth * 6);
  const t = 0.5 * (1 - depth) ** 2;
  const dk = Z.H('#4F5A2C', t);
  const lt = Z.H('#7E8A42', t);
  if (s < 1) {
    R(dk, x, y, 2, 1);
    return;
  }
  R('rgba(30,15,10,0.2)', x - s, y + Math.ceil(s * 0.3), 2 * s + 2, 1);
  ellipseRows(x, y - Math.floor(s * 0.4), s + 1, Math.ceil(s * 0.6), dk);
  R(lt, x - Math.floor(s * 0.6), y - Math.floor(s * 0.9), Math.max(1, s - 1), 1);
  if (s > 2) {
    R(lt, x - s, y - Math.floor(s * 0.4), 1, 1);
    R(lt, x + 1, y - s, 1, 1);
    R(dk, x - 1, y - s - 1, 1, 1);
    R(dk, x + s - 1, y - s, 1, 1);
  }
}
function rock(Z, x, y, depth) {
  const s = Math.max(1, Math.floor(depth * 5));
  const t = 0.5 * (1 - depth) ** 2;
  const lt = Z.H('#B6A28C', t);
  const dk = Z.H('#7A6652', t);
  R('rgba(30,15,10,0.22)', x - 1, y + 1, 2 * s + 2, 1);
  ellipseRows(x, y - Math.floor(s / 2), s + 1, Math.ceil(s / 2), dk);
  R(lt, x - s + 1, y - s, Math.max(1, s), 1);
}
function crack(Z, x, y, depth) {
  const len = 2 + Math.round(depth * 12);
  const c = mix(Z.H('#B07A48', 0.2), '#000000', 0.32);
  let yy = y;
  for (let i = 0; i < len; i++) {
    R(c, x + i, yy, 1, 1);
    if (hs(x + i, y) < 0.3) yy += hs(x, i) < 0.5 ? -1 : 1;
  }
}
function tuft(Z, x, y, n, c1, c2) {
  for (let i = 0; i < n; i++) {
    const hh = 2 + Math.floor(hs(x + i, y) * 3);
    R(i % 2 ? c1 : c2, x + i - Math.floor(n / 2), y - hh, 1, hh);
    if (hh > 3) R(c1, x + i - Math.floor(n / 2) + (i % 2 ? 1 : -1), y - hh, 1, 1);
  }
}
// 低木・小石・割れ目の散らばり。k は遠近の倍率（小さいほど小さく描く）。
function vegetation(Z, yMax, k, skipRoad) {
  const { w, h, hz } = Z;
  const rnd = mulberry32(99);
  const n = Math.round((w * (yMax - hz)) / (k < 1 ? 230 : 300));
  for (let i = 0; i < n; i++) {
    const y = Math.round(hz + 9 + (yMax - hz - 10) * rnd());
    const depth = ((y - hz) / (h - hz)) * k;
    const x = Math.round(rnd() * w);
    const kind = rnd();
    if (skipRoad && Math.abs(x - Z.roadX(y)) < Z.roadHalf(y) + 3) continue;
    if (kind < 0.55) shrub(Z, x, y, depth);
    else if (kind < 0.75) rock(Z, x, y, depth);
    else if (kind < 0.92) crack(Z, x, y, depth);
    else if (depth > 0.4) tuft(Z, x, y, 3 + Math.round(depth * 2), Z.H('#B09850', 0.1), Z.H('#80703A', 0.1));
  }
}

function groundBase(Z) {
  const { w, h, hz } = Z;
  const gcols = [];
  for (let i = 0; i < 12; i++) gcols.push(Z.groundAt(hz + 1 + ((h - hz - 1) * (i + 0.5)) / 12));
  gradRows(gcols, hz + 1, h, w);
}

// 朝・昼の荒野
function paintFarLand(Z) {
  const { hz, u } = Z;
  ridge(Z, 7 * u, 0.88, 11, hz);
  ridge(Z, 5 * u, 0.8, 23, hz + 1);
  groundBase(Z);
  groundPatches(Z, hz + 2, Z.h, '#FFF0D0');
  vegetation(Z, Z.h, 1, false);
  mesaRows(Z, [
    [1, 0.85, 0.1, [[0.12, 0.1, 6], [0.3, 0.07, 5], [0.55, 0.09, 8], [0.77, 0.08, 6], [0.93, 0.06, 5]], 40, 0.6],
    [2, 0.62, 0.4, [[0.03, 0.1, 15], [0.47, 0.035, 19], [0.53, 0.08, 10], [0.67, 0.15, 18], [0.86, 0.07, 24], [0.97, 0.1, 14]], 1, 1],
    [11, 0.36, 0.9, [[0.0, 0.18, 26], [0.57, 0.1, 13], [0.8, 0.22, 30]], 11, 0.9],
  ]);
}

function paintRoad(Z) {
  const { h, hz } = Z;
  for (let y = hz + 1; y < h; y++) {
    const uu = (y - hz) / (h - hz);
    const cx = Z.roadX(y);
    const half = Z.roadHalf(y);
    const t = 0.6 * (1 - uu) ** 2;
    const c = Z.H('#E2C28E', t);
    const x0 = Math.round(cx - half);
    const wd = Math.max(1, Math.round(2 * half));
    R(c, x0, y, wd, 1);
    if (uu > 0.3 && wd > 6) {
      R(Z.H('#B48A58', t), x0, y, 1, 1);
      R(Z.H('#B48A58', t), x0 + wd - 1, y, 1, 1);
      if (y % 3 !== 0) {
        R(Z.H('#C8A070', t), x0 + Math.round(wd * 0.3), y, 1, 1);
        R(Z.H('#C8A070', t), x0 + Math.round(wd * 0.7), y, 1, 1);
      }
    }
    if (uu > 0.1 && hs(y, 9) < 0.07) R(Z.H('#8A7A66', t), x0 - 2, y, 1, 1);
  }
}

// 手前の岩の縁（朝昼の右下）
function paintCornerRock(Z) {
  const { w, h } = Z;
  const x0 = Math.round(w * 0.82);
  const lit = Z.H('#A88868', 0);
  const mid = Z.H('#7A5C46', 0);
  const dk = Z.H('#4E382C', 0);
  for (let x = x0; x < w; x++) {
    const f = (x - x0) / (w - x0);
    const top = Math.round(h - (0.03 + 0.1 * Math.pow(f, 0.6)) * h - (hs(x >> 1, 6) < 0.3 ? 1 : 0));
    R(mid, x, top, 1, h - top);
    R(lit, x, top, 1, 2);
    if (hs(x >> 1, 8) > 0.4) R(dk, x, top + 5 + Math.floor(hs(x, 3) * 3), 1, 1);
    for (let y = top + 6; y < h; y += 6) if (hs(x >> 2, y) > 0.2) R(dk, x, y, 1, 1);
  }
  R(dk, x0 + 4, h - Math.round(h * 0.07), 1, Math.round(h * 0.07));
  tuft(Z, x0 + 3, Math.round(h * 0.9), 4, '#8A7A40', '#5E5428');
}

// ---------- 夕・夜：丘の向こうに広がる盆地 ----------
function basinRiver(Z) {
  const { w, h, hz, B } = Z;
  const bed = mix(B.T('#D8B888'), B.mist, 0.35);
  const bank = mix(B.T('#6A4830'), B.mist, 0.3);
  const y0 = hz + 3;
  Z.riverX = (y) => {
    const s = clampN((y - y0) / (h - y0), 0, 1);
    return w * (0.5 - 0.44 * Math.pow(s, 1.15)) + Math.sin(s * 10 + 0.6) * w * 0.045 * Math.min(1, s * 2.2);
  };
  for (let y = y0; y < h; y++) {
    const s = (y - y0) / (h - y0);
    const half = 0.5 + 2.4 * Math.pow(s, 1.2);
    const cx = Z.riverX(y);
    const wd = Math.max(1, Math.round(2 * half));
    const xa = Math.round(cx - half);
    if (s > 0.08) {
      R(bank, xa - 1, y, 1, 1);
      R(bank, xa + wd, y, 1, 1);
    }
    R(bed, xa, y, wd, 1);
    if (wd > 3 && hs(y, 4) < 0.4) R(mix(bed, '#ffffff', 0.12), xa + 1, y, 1, 1);
  }
  // 枝分かれした細い涸れ沢
  for (let y = hz + 30; y < hz + 120; y++) {
    const s = (y - hz - 30) / 90;
    const cx = Z.riverX(hz + 120) - 4 - s * 34 + Math.sin(s * 8) * 3;
    const wd = s < 0.2 ? 1 : 1 + Math.round(s);
    if (hs(y, 6) < 0.92) R(bed, cx, y, wd, 1);
  }
}

function paintBasin(Z) {
  const { w, h, hz, u } = Z;
  ridge(Z, 5 * u, 0.88, 11, hz);
  ridge(Z, 4 * u, 0.8, 23, hz + 1);
  groundBase(Z);
  groundPatches(Z, hz + 2, h, null);
  basinRiver(Z);
  vegetation(Z, h, 0.5, false);
  // メサの層。遠いほど小さく低く、霞む。近い列は頂も地平線より下に見える。
  mesaRows(Z, [
    [1, 0.85, 0.1, [[0.04, 0.06, 5], [0.15, 0.05, 4], [0.31, 0.08, 6], [0.5, 0.05, 4], [0.62, 0.07, 6], [0.78, 0.09, 7], [0.93, 0.07, 5]], 40, 0.7],
    [9, 0.7, 0.2, [[0.1, 0.1, 13], [0.28, 0.06, 9], [0.45, 0.08, 14], [0.7, 0.1, 15], [0.9, 0.07, 11]], 50, 0.7],
    [24, 0.55, 0.4, [[0.03, 0.1, 20], [0.22, 0.07, 14], [0.55, 0.12, 22], [0.85, 0.1, 18]], 60, 0.55],
    [46, 0.4, 0.7, [[0.12, 0.14, 28], [0.62, 0.1, 17], [0.88, 0.1, 22]], 70, 0.4],
    [78, 0.24, 1, [[0.06, 0.16, 34], [0.56, 0.12, 20]], 80, 0],
  ]);
  mist(Z, hz + 120, 14, 0.4);
  if (Z.B.fog) {
    // 朝霧：谷にたまる
    const f = Z.B.fog;
    mist(Z, hz + 58, 14, f * 0.9);
    mist(Z, hz + 100, 18, f);
    mist(Z, hz + 134, 16, f * 0.8);
  }
}

// ---------- 近景の岩の丘（右下） ----------
function rowRuns(y, xa, xb, colorAt) {
  let cur = null, rx0 = xa;
  for (let x = xa; x <= xb; x++) {
    const c = x < xb ? colorAt(x) : null;
    if (c !== cur) {
      if (cur) R(cur, rx0, y, x - rx0, 1);
      cur = c;
      rx0 = x;
    }
  }
}

// 丸みのある大きな岩のかたまり。輪郭はくっきり、光の側（夕は左、夜は右）に明るい面。
function boulder(Z, cx, cy, rx, ry2, seed, blocky) {
  const pal = Z.pal;
  const left = Z.B.dir < 0;
  const lean = (hs(seed, 11) - 0.5) * rx * 0.5;
  for (let dy = -ry2; dy <= ry2; dy++) {
    const q = dy / (ry2 + 0.6);
    let half = blocky ? rx * (1 - 0.3 * Math.pow(Math.abs(q), 3)) * Math.sqrt(1 - Math.pow(q, 8)) : rx * Math.sqrt(1 - q * q);
    half = Math.max(1, Math.round(half + (hs(dy + seed, seed) - 0.5) * 1.6));
    const y = cy + dy;
    const xa = cx - half + Math.round(lean * (dy / ry2));
    const wd = 2 * half + 1;
    const c = dy === -ry2 ? pal.hi : dy < -ry2 * 0.4 ? pal.mid : dy > ry2 * 0.3 ? pal.dk : pal.base;
    R(c, xa, y, wd, 1);
    const lw = Math.max(2, Math.round(wd * 0.26));
    if (dy > -ry2 && dy < ry2 * 0.4) R(pal.hi, left ? xa : xa + wd - lw, y, lw, 1);
    if (dy > -ry2 && dy < ry2 * 0.2 && lw > 3) R(pal.mid, left ? xa + lw : xa + wd - lw - 2, y, 2, 1);
    R(pal.ol, left ? xa + wd - 1 : xa, y, 1, 1);
    if (dy === ry2) R(pal.ol, xa, y, wd, 1);
    else R(pal.ol, left ? xa : xa + wd - 1, y, 1, 1);
  }
  // 割れ目と欠け
  let x = cx + Math.round((hs(seed, 2) - 0.5) * rx * 0.8);
  let y = cy - ry2 + 2;
  for (let i = 0; i < ry2 * 1.2; i++) {
    R(pal.crack, x, y, 1, 1);
    y++;
    if (hs(seed + i, 5) < 0.45) x += hs(seed, i) < 0.5 ? -1 : 1;
    if (y > cy + ry2 - 1) break;
  }
  R(pal.hi, left ? cx - Math.round(rx * 0.5) : cx + Math.round(rx * 0.3), cy - Math.round(ry2 * 0.2), 2, 1);
  R(pal.rim, left ? cx - Math.round(rx * 0.6) : cx + Math.round(rx * 0.4), cy - ry2, Math.max(2, Math.round(rx * 0.3)), 1);
  R('rgba(10,4,20,0.4)', cx - half0(rx) + 1, cy + ry2 + 1, 2 * half0(rx) - 1, 1);
}
const half0 = (rx) => Math.max(1, Math.round(rx * 0.8));

function paintHill(Z) {
  const { w, h, ry, pal, B } = Z;
  const s = w / 195;
  const rnd = mulberry32(31);
  const left = B.dir < 0;
  const minY = Math.min(...ry);
  const tx0 = Math.round(w * 0.5);
  const tx1 = Math.round(w * 0.8);
  const lipY = (x) => Math.round(h * 0.822 + (vnoise(x / 9, 41) - 0.5) * 3);
  Z.lipY = lipY;
  // 1. 岩の面（色むら）
  for (let y = Math.max(0, minY); y < h; y++) {
    rowRuns(y, 0, w, (x) => {
      const dy = y - ry[x];
      if (dy < 0) return null;
      if (dy < 2) return pal.mid;
      const nz = vn2(x / 6, y / 4.2, 9) + (y > h * 0.93 ? -0.12 : 0);
      return nz > 0.7 ? pal.mid : nz < 0.3 ? pal.dk : pal.base;
    });
  }
  // 稜線の光の縁
  for (let x = 0; x < w; x++) {
    if (ry[x] >= h || hs(x, 77) > 0.75) continue;
    R(pal.rim, x, ry[x], 1, 1);
  }
  // 2. 平らな座り場所（乾いた土）。右へ向かって岩になじむ。
  for (let x = tx0; x < Math.round(w * 0.96); x++) {
    const pSoil = x < tx1 ? 1 : 1 - (x - tx1) / (w * 0.16);
    const ly = lipY(x);
    for (let y = ry[x] + 2; y < ly; y++) {
      if (hs(x, y + 7) > pSoil) continue;
      const nz = vn2(x / 5, y / 2.2, 17);
      let c = nz > 0.62 ? pal.soilHi : pal.soil;
      if (y < ry[x] + 6) c = mix(c, pal.dk, 0.35);
      R(c, x, y, 1, 1);
    }
  }
  // 3. 稜線の岩と右の盛り上がり
  const back = [];
  for (const fx of [0.37, 0.42, 0.47]) {
    const x = Math.round(w * fx);
    const rx = Math.round((7 + rnd() * 6) * s);
    const r2 = Math.round(rx * 0.62);
    back.push([x, ry[x] + Math.round(r2 * 0.4), rx, r2, rnd() < 0.4]);
  }
  for (const fx of [0.84, 0.91, 0.97]) {
    const x = Math.round(w * fx);
    const rx = Math.round((9 + rnd() * 5) * s);
    const r2 = Math.round(rx * 0.66);
    back.push([x, ry[x] + Math.round(r2 * 0.5), rx, r2, rnd() < 0.4]);
  }
  for (const [fx, fy, rx, r2] of [[0.86, 0.765, 12, 8], [0.94, 0.79, 14, 9], [0.8, 0.77, 7, 5]]) back.push([Math.round(w * fx), Math.round(h * fy), Math.round(rx * s), Math.round(r2 * s), true]);
  // 小さな岩片（座り場所の奥）
  for (const fx of [0.53, 0.58, 0.64, 0.7, 0.75]) {
    const x = Math.round(w * fx);
    const rx = Math.round((3 + rnd() * 2) * s);
    back.push([x, ry[x] + 3, rx, Math.max(2, Math.round(rx * 0.6)), false]);
  }
  back.sort((a, b) => a[1] - b[1]).forEach(([x, y, rx, r2, bk], i) => boulder(Z, x, y, rx, r2, i + 3, bk));
  // 4. 座り場所の前の縁（崖）
  for (let x = tx0 - 4; x < Math.round(w * 0.84); x++) {
    const e = Math.min(x - (tx0 - 4), Math.round(w * 0.84) - 1 - x);
    const ly = lipY(x);
    if (ly <= ry[x] + 3) continue;
    const hh = Math.min(Math.round((5 + hs(x >> 1, 12) * 4) * s), 2 + e);
    R(pal.hi, x, ly, 1, 1);
    R(pal.base, x, ly + 1, 1, Math.max(1, hh - 2));
    R(pal.dk, x, ly + hh - 1, 1, 2);
    if (hs(x, 13) < 0.2) R(pal.ol, x, ly + 1, 1, hh);
    if (hs(x, 14) < 0.12) R(pal.mid, x, ly + 1, 1, 2);
  }
  // 5. 丘の面の大きな岩（手前ほど大きい）
  const bl = [];
  for (let yy = 0.84; yy < 1.08; yy += 0.04) {
    for (let xx = 0.28 + rnd() * 0.05; xx < 1.05; ) {
      const rx = Math.round((9 + rnd() * 18 + (yy - 0.8) * 40) * s);
      const r2 = Math.round(rx * (0.42 + 0.3 * rnd()));
      const cx = Math.round(w * xx);
      const cy = Math.round(h * yy + (rnd() - 0.5) * 8);
      xx += (rx * 1.7) / w;
      const cxc = clampN(cx, 0, w - 1);
      const inT = cxc >= tx0 - rx * 0.5 && cxc <= Math.round(w * 0.84) + rx * 0.5;
      const lim = inT ? lipY(cxc) + 5 : ry[cxc] + 2;
      if (cy - r2 < lim) continue;
      bl.push([cx, cy, rx, r2, rnd() < 0.45]);
    }
  }
  bl.sort((a, b) => a[1] - b[1]).forEach(([x, y, rx, r2, bk], i) => boulder(Z, x, y, rx, r2, i + 40, bk));
  // 6. 割れ目
  for (let i = 0; i < 12; i++) {
    let x = Math.round(w * (0.3 + 0.7 * rnd()));
    let y = Math.round(h * (0.86 + 0.14 * rnd()));
    if (y < ry[clampN(x, 0, w - 1)] + 4) continue;
    const len = 6 + Math.floor(rnd() * 12);
    for (let k = 0; k < len; k++) {
      R(pal.crack, x, y, 1, 1);
      x += rnd() < 0.5 ? 1 : 0;
      y += rnd() < 0.7 ? 1 : 0;
      if (rnd() < 0.15) x += rnd() < 0.5 ? -1 : 1;
    }
  }
  // 7. 座り場所の小石と風の筋
  for (let i = 0; i < 70; i++) {
    const x = Math.round(w * (0.5 + 0.33 * rnd()));
    const ly = lipY(clampN(x, 0, w - 1));
    const y = ry[clampN(x, 0, w - 1)] + 4 + Math.floor(rnd() * Math.max(1, ly - ry[clampN(x, 0, w - 1)] - 5));
    if (y >= ly - 1) continue;
    const sz = rnd() < 0.3 ? 2 : 1;
    R('rgba(10,4,20,0.35)', x, y + 1, sz + 1, 1);
    R(pal.pebble, x, y, sz + (rnd() < 0.3 ? 1 : 0), 1);
    if (sz > 1) R(pal.hi, x, y - 1, 1, 1);
  }
  // 8. 乾いた草の房
  const sp = [[0.5, 0.835], [0.6, 0.826], [0.79, 0.826], [0.83, 0.74], [0.52, 0.78], [0.72, 0.745], [0.46, 0.9], [0.62, 0.95], [0.9, 0.9]];
  for (const [fx, fy] of sp) tuft(Z, Math.round(w * fx), Math.round(h * fy), 4 + Math.floor(rnd() * 3), pal.g1, pal.g2);
}

// ---------- 静的な絵全体 ----------
function paintStaticSky(Z) {
  paintSky(Z);
}
function paintStaticLand(Z) {
  if (!Z.near) {
    paintFarLand(Z);
    paintRoad(Z);
    paintCornerRock(Z);
  } else {
    paintBasin(Z);
    paintHill(Z);
  }
}

// ---------- 動く部分 ----------
function cloudPuff(x, y, s, body, edge, edgeDy) {
  const puffs = [[0, 0, 9, 3], [-8, 1, 6, 2], [8, 1, 7, 2], [-3, -3, 6, 3], [4, -4, 5, 3]];
  for (const [dx, dy, rx, ry] of puffs) ellipseRows(Math.round(x + dx * s), Math.round(y + dy * s + edgeDy), Math.round(rx * s), Math.max(1, Math.round(ry * s)), edge);
  for (const [dx, dy, rx, ry] of puffs) ellipseRows(Math.round(x + dx * s), Math.round(y + dy * s), Math.round(rx * s), Math.max(1, Math.round(ry * s)), body);
}
function stratus(x, y, rx, ry, body, edge, seed) {
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
    const c = dy === ry ? edge : body;
    for (let i = -half; i <= half; i += 1) {
      if (Math.abs(i) > half * 0.7 && hs(i + seed, dy + 9) < 0.35) continue;
      R(c, x + i, y + dy, 1, 1);
    }
  }
}
function paintCloudsDyn(Z, frame) {
  const { w, h, hz, B } = Z;
  const span = w + 90;
  const at = (f, sp) => ((Math.round(f * span + frame * sp) % span) + span) % span - 45;
  const puffs = (list, body, edge) => list.forEach(([f, y, s, sp], i) => {
    const x = at(f, sp);
    cloudPuff(x, y, s, body, edge, 1);
    // 雲が地面に落とす影
    const sy = hz + 22 + i * 26;
    ellipseRows(Math.round(x * 0.9 + 14), sy, Math.round(20 * s), 3 + Math.round(s * 2), 'rgba(60,40,20,0.12)');
  });
  switch (B.clouds) {
    case 'noon':
      puffs([[0.1, hz - 40, 1.1, 0.08], [0.55, hz - 26, 0.8, 0.06], [0.85, hz - 62, 1.3, 0.05], [0.3, hz - 70, 0.9, 0.07]], '#F6FAFC', '#BCD2E0');
      stratus(at(0.7, 0.03), hz - 14, 38, 2, 'rgba(255,255,255,0.7)', 'rgba(200,220,235,0.7)', 3);
      break;
    case 'forenoon':
      puffs([[0.2, hz - 34, 0.9, 0.07], [0.7, hz - 58, 1.1, 0.05], [0.45, hz - 20, 0.7, 0.06]], '#F8FBFC', '#C4D8E6');
      stratus(at(0.1, 0.03), hz - 12, 34, 2, 'rgba(255,255,255,0.65)', 'rgba(210,225,238,0.65)', 5);
      break;
    case 'afternoon':
      puffs([[0.15, hz - 44, 1.2, 0.07], [0.6, hz - 30, 0.9, 0.05], [0.9, hz - 64, 1.0, 0.06]], '#FBF6EA', '#D8CCB0');
      stratus(at(0.4, 0.03), hz - 16, 40, 2, 'rgba(255,248,230,0.7)', 'rgba(232,216,184,0.7)', 7);
      break;
    case 'morning':
      stratus(at(0.25, 0.05), hz - 22, 34, 2, '#EBD8D6', '#F8C4A0', 1);
      stratus(at(0.7, 0.04), hz - 36, 44, 2, '#E6D8DC', '#F6C0A4', 2);
      stratus(at(0.5, 0.03), hz - 52, 36, 2, '#DDD8E2', '#F0D0BC', 3);
      cloudPuff(at(0.9, 0.04), hz - 12, 0.7, '#F2E2D8', '#F4B898', 1);
      break;
    case 'early':
      stratus(at(0.3, 0.04), hz - 20, 36, 2, '#E8D0D4', '#F8B890', 11);
      stratus(at(0.75, 0.03), hz - 38, 44, 2, '#D6D0DE', '#F2C4A8', 12);
      break;
    case 'dawn':
      stratus(at(0.35, 0.03), hz - 18, 40, 2, '#3A3058', '#C88478', 13);
      stratus(at(0.8, 0.02), hz - 40, 34, 2, '#22284A', '#7A5A78', 14);
      break;
    case 'dusk':
      stratus(at(0.25, 0.04), hz - 14, 44, 3, '#8A5A78', '#F4A868', 15);
      stratus(at(0.7, 0.05), hz - 30, 48, 2, '#6E4C78', '#F09A64', 16);
      stratus(at(0.45, 0.04), hz - 52, 40, 2, '#4E3C70', '#C06A6A', 17);
      break;
    case 'sunset':
      stratus(at(0.2, 0.04), hz - 12, 46, 4, '#6A3E68', '#F29A58', 1);
      stratus(at(0.62, 0.05), hz - 24, 52, 3, '#5A3866', '#EE8452', 2);
      stratus(at(0.9, 0.03), hz - 40, 40, 3, '#4A3260', '#D8685A', 3);
      stratus(at(0.4, 0.04), hz - 56, 50, 3, '#3A2A5A', '#B24E62', 4);
      cloudPuff(at(0.78, 0.04), hz - 15, 0.9, '#6E4070', '#F4A060', 1);
      break;
    case 'night':
      stratus(at(0.3, 0.03), hz - 16, 44, 2, '#2A2650', '#7A4A6A', 18);
      stratus(at(0.75, 0.02), hz - 36, 36, 2, '#1C2244', '#4A3A62', 19);
      break;
    case 'late':
      stratus(at(0.3, 0.03), hz - 26, 44, 2, '#16223E', '#34486E', 1);
      stratus(at(0.75, 0.02), hz - 46, 36, 2, '#152038', '#2E4066', 2);
      break;
    default:
  }
}

function paintStarsDyn(Z, frame) {
  if (!Z.B.stars) return;
  for (const s of stars(Z)) {
    if (s.i % 6 !== 0) continue;
    const ph = (frame + s.i * 17) % 70;
    if (ph < 3) R('#1A2644', s.x, s.y, 1, 1);
    else if (ph >= 40 && ph < 43) {
      R('#CFE0FF', s.x, s.y, 1, 1);
      R('#8AA0D0', s.x - 1, s.y, 1, 1);
      R('#8AA0D0', s.x + 1, s.y, 1, 1);
      R('#8AA0D0', s.x, s.y - 1, 1, 1);
      R('#8AA0D0', s.x, s.y + 1, 1, 1);
    }
  }
}

function paintHazeDyn(Z, frame) {
  const { w, h, hz, B } = Z;
  const [a, n] = B.haze;
  const span = w + 90;
  for (let i = 0; i < n; i++) {
    const y = Math.round(hz + 5 + hs(i, 1) * h * (Z.near ? 0.3 : 0.16));
    const len = 28 + Math.round(hs(i, 3) * 40);
    const sp = 0.05 + hs(i, 4) * 0.06;
    const x = ((Math.round(hs(i, 2) * span + frame * sp) % span) + span) % span - 45;
    R(rgba(B.mist, a * 0.5), x + 4, y - 1, len - 8, 1);
    R(rgba(B.mist, a), x, y, len, 1);
    R(rgba(B.mist, a * 0.5), x + 6, y + 1, len - 12, 1);
  }
}

const WALK_LEGS = [['.P..P.', '.B...B'], ['..PP..', '..BB..'], ['.P..P.', 'B...B.'], ['..PP..', '..BB..']];
function paintTraveler(Z, frame) {
  const { h } = Z;
  const yf = Math.round(h * 0.645);
  const x = Math.round(Z.roadX(yf)) - 3;
  const k = Math.floor(frame / 3) % 4;
  // 影（向きと長さは時間帯の表の cast）。向き 0 は足元に短く。
  const [cd, cl] = Z.B.cast;
  if (cd > 0) {
    R('rgba(70,40,20,0.35)', x + 4, yf, cl, 1);
    R('rgba(70,40,20,0.25)', x + 4 + Math.round(cl * 0.45), yf - 1, Math.round(cl * 0.67), 1);
  } else if (cd < 0) {
    R('rgba(70,40,20,0.35)', x + 2 - cl, yf, cl, 1);
    R('rgba(70,40,20,0.25)', x + 2 - Math.round(cl * 0.67), yf - 1, Math.round(cl * 0.67), 1);
  } else {
    R('rgba(70,40,20,0.3)', x + 1, yf, cl, 1);
  }
  sprite(
    ['..HH..', 'hHHHHh', '..SS..', '.RRRR.', 'EKKKKc', '.KkkK.', '.CCCc.', WALK_LEGS[k][0], WALK_LEGS[k][1]],
    x, yf - 9,
  );
  // 足元の土ぼこり
  const q = frame % 12;
  if (q < 4) {
    const dx = Math.floor(frame / 12) % 2 ? 0 : 5;
    R('rgba(228,200,150,0.8)', x + dx, yf, 1, 1);
    if (q > 0) R('rgba(228,200,150,0.6)', x + dx + (q > 1 ? 1 : -1), yf - 1, 1, 1);
  }
}

// ---------- 焚き火 ----------
function glowRings(fx, fy, scale, flick) {
  const rings = [[48, 32, 0.05], [36, 24, 0.08], [25, 16, 0.11], [14, 9, 0.15]];
  for (const [rx, ry, al] of rings) {
    ellipseRows(fx, fy - 4, Math.round(rx * scale), Math.round(ry * scale), `rgba(255,150,60,${(al + flick).toFixed(3)})`);
  }
}
function flame(fx, fy, hgt, wid, frame) {
  const f = Math.floor(frame / 2) % 4;
  for (let i = 0; i < hgt; i++) {
    const wi = Math.max(1, Math.round(wid * (1 - Math.pow(i / hgt, 1.4))));
    const off = Math.round(Math.sin(f * 1.7 + i * 0.8) * i * 0.2);
    const y = fy - i;
    R('#C8641E', fx - Math.floor(wi / 2) + off, y, wi, 1);
    if (i < hgt * 0.85 && wi > 2) R('#F07A28', fx - Math.floor((wi - 2) / 2) + off, y, wi - 2, 1);
    if (i < hgt * 0.6 && wi > 4) R('#FFC24A', fx - Math.floor((wi - 4) / 2) + off, y, wi - 4, 1);
    if (i < hgt * 0.3 && wi > 5) R('#FFF2B0', fx - Math.floor((wi - 5) / 2) + off, y, wi - 5, 1);
  }
}
function logLine(x0, y0, x1, y1) {
  const n = Math.max(Math.abs(x1 - x0), 1);
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const y = y0 + ((y1 - y0) * i) / n;
    R('#3A2410', x, y, 1, 2);
    R('#5E3C22', x, y, 1, 1);
    if (i % 4 === 2) R('#2A180A', x, y + 1, 1, 1);
  }
  R('#C89A60', x1, y1, 1, 2);
  R('#E2BC84', x1, y1, 1, 1);
}
// 石の輪。前半分は炎と人物より手前に描く。
function stoneRing(Z, fx, fy, front) {
  const T = Z.B.T;
  const sl = mix(T('#B8AC9C'), '#A09080', 0.3);
  const sd = T('#5A4E44');
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const sx = Math.round(fx + Math.cos(a) * 12);
    const sy = Math.round(fy + Math.sin(a) * 3.6);
    const isFront = Math.sin(a) >= 0;
    if (isFront !== front) continue;
    const big = isFront ? 1 : 0;
    R(sd, sx - 2, sy - 1 + (1 - big), 4 + big, 2 + big);
    R(sl, sx - 2, sy - 1 + (1 - big), 4 + big, 1);
    if (isFront) R(Z.B.T('#2A2018'), sx - 1, sy + 2, 4, 1);
  }
}
function fireBedEvening(Z, fx, fy) {
  R('rgba(10,4,10,0.35)', fx - 12, fy + 1, 25, 2);
  R('#2A1810', fx - 8, fy - 1, 17, 2);
  logLine(fx - 8, fy - 1, fx + 3, fy - 5);
  logLine(fx + 8, fy - 1, fx - 3, fy - 5);
  logLine(fx - 5, fy, fx + 6, fy - 2);
}
function tripodAndPot(fx, fy) {
  const wood = '#3E2A1C';
  const top = fy - 30;
  // 奥の脚
  for (let i = 0; i <= 26; i++) R('#2A1C12', fx + 2 - Math.round((i * 2) / 26), top + i + 2, 1, 1);
  for (let i = 0; i <= 31; i++) {
    R(wood, fx - 10 + Math.round((i * 10) / 31), fy + 1 - i, 1, 1);
    R(wood, fx + 10 - Math.round((i * 10) / 31), fy + 1 - i, 1, 1);
    if (i % 5 < 3) {
      R('#5A4028', fx - 10 + Math.round((i * 10) / 31) + 1, fy + 1 - i, 1, 1);
    }
  }
  R(wood, fx - 1, top - 1, 3, 2);
  // 鎖と鍋
  for (let i = 0; i < 7; i++) R(i % 2 ? '#8A8A8A' : '#5A5A5A', fx, top + 1 + i, 1, 1);
  R('#6A6A6A', fx - 3, top + 7, 7, 1);
  R('#8A8A8A', fx - 6, top + 8, 13, 1);      // 縁
  R('#3A3A3A', fx - 5, top + 9, 11, 7);
  R('#2A2A2A', fx - 4, top + 15, 9, 2);
  R('#5E5E5E', fx - 5, top + 9, 1, 6);
  R('#4A4A4A', fx - 3, top + 10, 1, 4);
  R('#1E1E1E', fx + 2, top + 11, 4, 4);
  R('#6A6A6A', fx - 7, top + 9, 1, 2);
  R('#6A6A6A', fx + 7, top + 9, 1, 2);
}
function steamSmoke(fx, fy, frame, night) {
  const n = night ? 7 : 16;
  for (let i = 0; i < n; i++) {
    const L = night ? 50 : 66;
    const p = (frame * 0.7 + (i * L) / n) % L;
    const f = p / L;
    const x = fx + (night ? 2 : 8) - p * 0.5 + Math.sin(p * 0.22 + i * 2) * 1.8;
    const y = (night ? fy - 7 : fy - 14) - p * 1.05;
    const a = (1 - f) * (night ? 0.22 : 0.4);
    const col = night ? `rgba(80,96,140,${a.toFixed(3)})` : i % 2 ? `rgba(220,200,200,${a.toFixed(3)})` : `rgba(160,130,150,${a.toFixed(3)})`;
    const s = f > 0.5 ? 3 : f > 0.2 ? 2 : 1;
    R(col, x, y, s, s);
  }
  if (!night) {
    // 鍋の湯気
    for (let i = 0; i < 5; i++) {
      const p = (frame * 0.9 + i * 6) % 30;
      R(`rgba(255,250,245,${(0.6 * (1 - p / 30)).toFixed(3)})`, fx - 3 + Math.sin(p * 0.4 + i) * 1.6 - p * 0.25, fy - 23 - p * 0.65, 1 + (p > 12 ? 1 : 0), 1);
    }
  }
}
function sparks(fx, fy, frame, many) {
  const n = many ? 5 : 4;
  for (let i = 0; i < n; i++) {
    const per = 70 + i * 11;
    const ph = (frame + i * 29) % per;
    if (ph > 22) continue;
    const seed = Math.floor((frame + i * 29) / per);
    const dx = (hs(i, seed) - 0.5) * 10;
    const x = fx + dx + ph * (hs(i + 9, seed) - 0.5) * 0.3;
    const y = fy - 5 - ph * 0.75;
    R(ph < 14 ? '#FFB040' : '#C8641E', x, y, 1, 1);
  }
}

// ---------- 人物（座って鍋をかき混ぜる。左向き。高さ28ドット） ----------
Object.assign(P, { p: '#352D27', L: '#A8714A', e: '#B5805A', T: '#8A9A6A', Q: '#B04A32', q: '#873824', N: '#3A4258', n: '#2A3042' });
const SIT = [
  '..........hhhh...........',
  '.........hHHHHh..........',
  '.........hHHHHHh.........',
  '........hHHhhhHHh........',
  '......hhhHHHHHHHhhh......',
  '....hhhhhhhhhhhhhhhhhh...',
  '....hHHHHHHHHHHHHHHhh....',
  '.....SSShhhhhhhhhh.......',
  '.....SSSSehh.hh..........',
  '.....SSSSeQQQqq..........',
  '......SSeQQQQQqRr........',
  '.......QQQQQqRRRRr.......',
  '......RRQQqRRRRRRRr......',
  '.....TRRRRRRRRRRRRRr.....',
  '.....TRRRRRRRRRRRRRRr....',
  '.....RRRRRRRRRRRRRRRr....',
  '.....RRRRRRRRRRRRRRRrr...',
  '....RRRRRRRRRRRRRRRRrr...',
  '....RRRRrRRRRRRRRRRRrr...',
  'NNN.RRRRRrRRRRRRRRRrr....',
  'NNNNNNNNRRRRRRRRRRRrr....',
  'NNNNNNNNNNNNNRRRRRRr.....',
  'NNNNNNNNNNNNNNNNRRr......',
  'NNNNNNNNNNnnnNNNNNN......',
  'NNNNNNNNNNNNNNNNNNN......',
  'NNnNNNNNNNNNNNNNnn.......',
  'NNNnNNNN.......NNN.......',
  'BBBBBN...................',
];
function paintCook(fx, fy, frame) {
  const px = fx + 12;
  const y0 = fy - 26;
  R('rgba(10,4,10,0.4)', px - 1, fy + 2, 22, 1);
  R('rgba(10,4,10,0.25)', px + 3, fy + 3, 18, 1);
  sprite(SIT, px, y0, '#1C120C');
  // 腕と棒（かき混ぜる）
  const s = Math.floor(frame / 3) % 4;
  const sw = [0, 1, 2, 1][s];
  const shx = px + 9, shy = y0 + 12;           // 肩
  const elx = px + 7, ely = y0 + 18;           // ひじ
  const hx = px + 2 + sw, hy = y0 + 14;        // 手
  const seg = (xa, ya, xb, yb, c, c2) => {
    const n = Math.max(Math.abs(xb - xa), Math.abs(yb - ya));
    for (let i = 0; i <= n; i++) {
      const x = xa + ((xb - xa) * i) / n, y = ya + ((yb - ya) * i) / n;
      R(c, x, y, 2, 2);
      R(c2, x, y, 2, 1);
    }
  };
  seg(shx, shy, elx, ely, P.r, P.R);
  seg(elx, ely, hx + 1, hy, P.R, P.T);
  R(P.S, hx - 1, hy - 1, 3, 3);
  R(P.e, hx - 1, hy + 1, 3, 1);
  // 棒
  const tipX = fx + 1 + sw, tipY = fy - 19;
  const len = hx - tipX;
  for (let i = 0; i <= len; i++) R('#7A5A38', hx - 1 - i, hy - Math.round(((hy - tipY) * i) / Math.max(1, len)), 1, 1);
}
function paintPackOnGround(bx, gy) {
  R('rgba(10,4,10,0.35)', bx - 2, gy, 15, 2);
  R(P.K, bx, gy - 12, 11, 12);
  R(P.k, bx, gy - 1, 11, 1);
  R(P.k, bx + 7, gy - 12, 4, 12);
  R(P.k, bx + 1, gy - 6, 7, 1);
  R('#8A7448', bx + 2, gy - 10, 5, 3);
  R('#B8A070', bx + 3, gy - 4, 3, 2);
  R(P.k, bx + 1, gy - 12, 1, 6);
  R(P.R, bx - 1, gy - 17, 13, 5);
  R(P.r, bx - 1, gy - 13, 13, 1);
  R(P.r, bx + 3, gy - 17, 1, 5);
  R(P.r, bx + 8, gy - 17, 1, 5);
  R(P.T, bx, gy - 17, 11, 1);
}
function paintBedroll(bx, gy) {
  R('rgba(10,4,10,0.35)', bx - 1, gy + 1, 19, 1);
  R(P.r, bx, gy - 6, 17, 7);
  R(P.R, bx + 1, gy - 6, 15, 5);
  R(P.T, bx + 1, gy - 6, 15, 1);
  R(P.r, bx + 4, gy - 6, 1, 7);
  R(P.r, bx + 12, gy - 6, 1, 7);
  R('#8A7448', bx + 4, gy - 4, 1, 3);
  R('#8A7448', bx + 12, gy - 4, 1, 3);
  R(P.T, bx - 1, gy - 5, 2, 5);
  R(P.r, bx, gy - 4, 1, 3);
  R(P.R, bx + 16, gy - 5, 2, 5);
}

// 寝袋で眠る人（右が頭、背負い袋を枕に。長さ約30ドット）
function paintSleeper(fx, fy, frame) {
  const lx = fx + 12;
  const gy = fy + 3;
  const br = Math.floor(frame / 12) % 4;
  const up = br === 1 || br === 2 ? 1 : 0;
  R('rgba(4,6,20,0.45)', lx - 3, gy, 36, 2);
  // 枕の背負い袋
  R(P.K, lx + 21, gy - 10, 10, 10);
  R(P.k, lx + 21, gy - 1, 10, 1);
  R(P.k, lx + 27, gy - 10, 4, 10);
  R('#8A7448', lx + 22, gy - 8, 4, 3);
  R(P.k, lx + 22, gy - 4, 6, 1);
  R(P.R, lx + 20, gy - 12, 12, 2);
  // 寝袋に入った体
  R(P.R, lx, gy - 8 - up, 22, 8 + up);
  R(P.r, lx, gy - 2, 22, 2);
  R(P.r, lx + 7, gy - 8 - up, 1, 7 + up);
  R(P.r, lx + 14, gy - 8 - up, 1, 7 + up);
  R(P.R, lx + 1, gy - 9 - up, 20, 1);
  R(P.T, lx + 2, gy - 8 - up, 5, 1);
  R(P.T, lx + 9, gy - 8 - up, 4, 1);
  R('#7C8E66', lx + 16, gy - 8 - up, 4, 1);
  R(P.r, lx + 3, gy - 5, 3, 1);
  R(P.r, lx + 10, gy - 4, 3, 1);
  // 足先（ブーツ）
  R(P.B, lx - 4, gy - 4, 4, 4);
  R('#3E342C', lx - 4, gy - 4, 4, 1);
  R('#6A5A48', lx - 4, gy - 1, 4, 1);
  // 肩のコートと頭
  R(P.C, lx + 19, gy - 9 - up, 5, 7 + up);
  R(P.L, lx + 19, gy - 9 - up, 5, 1);
  R(P.c, lx + 19, gy - 3, 5, 1);
  // 顔にのせた帽子
  R(P.S, lx + 23, gy - 5, 2, 2);
  R(P.H, lx + 20, gy - 12 - up, 9, 4);
  R(P.h, lx + 19, gy - 9 - up, 11, 1);
  R(P.H, lx + 22, gy - 15 - up, 4, 3);
  R(P.h, lx + 22, gy - 15 - up, 4, 1);
}

// ---------- 新しい姿勢（頭と上半身は座った人物と同じ描き方。左向き） ----------
const HEAD = SIT.slice(0, 11);
const TORSO = [
  '.......QQQQQqRRRRr.......',
  '......RRQQqRRRRRRRr......',
  '.....TRRRRRRRRRRRRRr.....',
  '.....TRRRRRRRRRRRRRRr....',
  '.....RRRRRRRRRRRRRRRr....',
  '.....RRRRRRRRRRRRRRRr....',
  '.....RRRRrRRRRRRRRRrr....',
  '.....RRRRRRRRRRRRRRrr....',
  '.....rRRRRRRRRRRRRrr.....',
];
const HEM = '......rrrrrrrrrrrrr......';
// 立つ人（高さ30）
const STAND = [
  ...HEAD, ...TORSO, HEM,
  '......NNNNNNNNNNNNN......',
  '......NNNNNNNnNNNNN......',
  '......NNNNNN.NNNNNN......',
  '......NNNNN...NNNNN......',
  '......NNNNN...NNNNN......',
  '......NNNnN...NNnNN......',
  '......NNNNN...NNNNN......',
  '.....BBBBBB..BBBBBB......',
  '.....BBBBBB..BBBBBB......',
];
// しゃがむ人（高さ26）。ひざを前に出し、かかとを浮かせる。
const CROUCH = [
  ...HEAD, ...TORSO, HEM,
  '..NNNNNNNNNNNNNNNNNr.....',
  '.NNNNNNNNNNNNNNNNNN......',
  '.NNNNnNNNNNNNNNNNN.......',
  '.NNNNN.......NNNNNN......',
  'BBBBBB.......BBBBBBB.....',
];
// 腕（肩・ひじ・手の3点）
function armTo(sh, el, hd) {
  const seg = (xa, ya, xb, yb, c, c2) => {
    const n = Math.max(Math.abs(xb - xa), Math.abs(yb - ya), 1);
    for (let i = 0; i <= n; i++) {
      const x = xa + ((xb - xa) * i) / n, y = ya + ((yb - ya) * i) / n;
      R(c, x, y, 2, 2);
      R(c2, x, y, 2, 1);
    }
  };
  seg(sh[0], sh[1], el[0], el[1], P.r, P.R);
  seg(el[0], el[1], hd[0], hd[1], P.R, P.T);
  R(P.S, hd[0] - 1, hd[1] - 1, 3, 3);
  R(P.e, hd[0] - 1, hd[1] + 1, 3, 1);
}
const lerp = (a, b, t) => a + (b - a) * t;

// 熾火（強さ strong のときは、ところどころ明るい火の粉が光る）
function embers(fx, fy, frame, strong) {
  const pulse = [0, 1, 2, 1, 0, 1][Math.floor(frame / 2) % 6];
  const co = ['#7A2410', '#C04A1C', '#F07A28'];
  for (let i = 0; i < 6; i++) R(co[(pulse + i) % 3], fx - 5 + i * 2, fy - 2 - (i % 2), 2, 1);
  if (strong) for (let i = 0; i < 4; i++) if (hs(i, Math.floor(frame / 5)) < 0.55) R('#FFB040', fx - 4 + i * 3 + (i % 2), fy - 3 - (i % 2), 1, 1);
}
// 熾火から立つ細い煙
function thinSmoke(fx, fy, frame) {
  for (let i = 0; i < 5; i++) {
    const L = 64;
    const p = (frame * 0.6 + i * 13) % L;
    const f = p / L;
    const x = fx + 1 + Math.sin(p * 0.2 + i * 1.7) * 1.8 + p * 0.1;
    const y = fy - 5 - p * 0.95;
    R(`rgba(176,168,196,${((1 - f) * 0.34).toFixed(3)})`, x, y, f > 0.6 ? 2 : 1, 1);
  }
}
function woodPile(bx, gy) {
  R('rgba(10,4,10,0.35)', bx - 1, gy + 1, 20, 1);
  logLine(bx, gy - 1, bx + 15, gy - 3);
  logLine(bx + 1, gy + 1, bx + 16, gy);
  logLine(bx + 2, gy - 4, bx + 13, gy - 6);
  R('#9A7A48', bx + 6, gy - 5, 1, 7);
  R('#9A7A48', bx + 7, gy - 5, 1, 7);
}

// 寝袋から上半身を起こす人（夜明け）。右の背負い袋にもたれ、ときどき腕を伸ばす。
function paintSitUp(Z, fx, fy, frame) {
  const lx = fx + 12;
  const gy = fy + 3;
  R('rgba(4,6,20,0.45)', lx - 3, gy, 36, 2);
  R(P.K, lx + 21, gy - 10, 10, 10);
  R(P.k, lx + 21, gy - 1, 10, 1);
  R(P.k, lx + 27, gy - 10, 4, 10);
  R('#8A7448', lx + 22, gy - 8, 4, 3);
  R(P.k, lx + 22, gy - 4, 6, 1);
  R(P.R, lx + 20, gy - 12, 12, 2);
  const sx = lx + 3;
  const sy = gy - 24;
  sprite([...HEAD, ...TORSO], sx, sy, '#1C120C');
  // 寝袋（腰から下）
  R(P.R, lx, gy - 8, 22, 8);
  R(P.r, lx, gy - 2, 22, 2);
  R(P.r, lx + 7, gy - 8, 1, 7);
  R(P.r, lx + 14, gy - 8, 1, 7);
  R(P.r, lx + 6, gy - 9, 14, 1);
  R(P.T, lx + 2, gy - 8, 5, 1);
  R(P.T, lx + 9, gy - 8, 4, 1);
  R(P.r, lx + 3, gy - 5, 3, 1);
  R(P.r, lx + 10, gy - 4, 3, 1);
  R(P.B, lx - 4, gy - 4, 4, 4);
  R('#3E342C', lx - 4, gy - 4, 4, 1);
  R('#6A5A48', lx - 4, gy - 1, 4, 1);
  // 腕を伸ばす（約3.5秒に1回、ゆっくり上がって下りる）
  const ph = frame % 50;
  const e = ph < 30 ? Math.sin((ph / 30) * Math.PI) : 0;
  armTo([sx + 9, sy + 12], [lerp(sx + 8, sx + 5, e), lerp(sy + 18, sy + 4, e)], [lerp(sx + 4, sx + 2, e), lerp(sy + 15, sy - 4, e)]);
}

// 立って寝袋を背負い袋にくくる人（早朝）。右向き。
function paintPacker(Z, fx, fy, frame) {
  const px = fx + 10;
  const y0 = fy + 2 - 30;
  const bx = fx + 34;
  R('rgba(10,4,10,0.35)', px + 3, fy + 2, 22, 1);
  paintPackOnGround(bx, fy + 1);
  R(P.R, bx + 11, fy - 15, 3, 9);
  R(P.r, bx + 13, fy - 15, 1, 9);
  R(P.T, bx + 11, fy - 15, 2, 1);
  sprite(STAND, px, y0, '#1C120C', true);
  const k = Math.floor(frame / 5) % 4;
  const hx = bx + 3 + [0, 1, 0, -1][k];
  const hy = fy - 12 + [0, 1, 2, 1][k];
  armTo([px + 15, y0 + 12], [px + 19, y0 + 18], [hx, hy]);
  // 引いているひも
  R(P.k, hx + 1, hy + 2, 1, 3);
}

// しゃがんで火をおこす人（夕暮れ）。左向き。火に手を伸ばして息を吹きかける。
function paintFireStarter(Z, fx, fy, frame) {
  const px = fx + 10;
  const y0 = fy + 2 - 26;
  paintPackOnGround(fx + 38, fy);
  woodPile(fx + 30, fy + 9);
  R('rgba(10,4,10,0.4)', px - 1, fy + 2, 22, 1);
  sprite(CROUCH, px, y0, '#1C120C');
  const s = Math.floor(frame / 4) % 3;
  const hx = fx + 5 + [0, 1, 0][s];
  const hy = fy - 4 + [0, 0, 1][s];
  armTo([px + 9, y0 + 12], [px + 4, y0 + 19], [hx, hy]);
  // 手にした細い枝
  for (let i = 0; i < 5; i++) R('#7A5A38', hx - 1 - i, hy + 1 - (i > 2 ? 1 : 0), 1, 1);
}

// 器を手にして食べる人（夜）。座った人物と同じ姿で、鍋の代わりに器を口へ運ぶ。
function paintEater(Z, fx, fy, frame) {
  const px = fx + 12;
  const y0 = fy - 26;
  R('rgba(10,4,10,0.4)', px - 1, fy + 2, 22, 1);
  R('rgba(10,4,10,0.25)', px + 3, fy + 3, 18, 1);
  sprite(SIT, px, y0, '#1C120C');
  const k = Math.floor(frame / 9) % 6;
  const up = [0, 0, 0.5, 1, 1, 0.5][k];
  const hx = Math.round(lerp(px + 2, px + 4, up));
  const hy = Math.round(lerp(y0 + 16, y0 + 12, up));
  armTo([px + 9, y0 + 12], [px + 8, y0 + 18], [hx, hy]);
  // 器
  R('#8A8A8A', hx - 3, hy + 1, 7, 1);
  R('#5A5A5A', hx - 2, hy + 2, 5, 1);
  R('#3A3A3A', hx - 1, hy + 3, 3, 1);
  if (up < 0.6) R('#C8641E', hx - 2, hy, 4, 1);
  R(P.S, hx - 1, hy - 1, 3, 2);
}

function paintCamp(Z, frame) {
  const { band, fx, fy, B } = Z;
  const flick = frame % 3 === 1 ? 0.02 : frame % 5 === 2 ? -0.01 : 0;
  const pose = B.pose;
  if (pose === 'cook') {
    glowRings(fx, fy, 1.15, flick);
    paintPackOnGround(fx + 37, fy - 1);
    paintBedroll(fx + 33, fy + 8);
    stoneRing(Z, fx, fy, false);
    fireBedEvening(Z, fx, fy);
    flame(fx, fy - 3, 13, 9, frame);
    tripodAndPot(fx, fy);
    paintCook(fx, fy, frame);
    stoneRing(Z, fx, fy, true);
    R(`rgba(255,160,70,${0.1 + flick})`, fx + 10, fy - 14, 5, 14);
    steamSmoke(fx, fy, frame, false);
    sparks(fx, fy - 8, frame, false);
    return;
  }
  const F = B.fire;
  glowRings(fx, fy, F.glow, flick * 0.6);
  if (pose === 'eat') {
    paintPackOnGround(fx + 37, fy - 1);
    paintBedroll(fx + 33, fy + 8);
  }
  stoneRing(Z, fx, fy, false);
  if (F.flame >= 9) {
    fireBedEvening(Z, fx, fy);
  } else {
    R('rgba(4,4,12,0.35)', fx - 12, fy + 1, 25, 2);
    R('#2A1810', fx - 8, fy - 1, 17, 2);
    logLine(fx - 8, fy - 1, fx + 2, fy - 3);
    logLine(fx + 8, fy - 1, fx - 2, fy - 3);
  }
  if (F.flame === 0) embers(fx, fy, frame, true);
  else {
    embers(fx, fy, frame, false);
    flame(fx, fy - 3, F.flame + (frame % 8 < 4 ? 1 : 0), F.wid, frame);
  }
  stoneRing(Z, fx, fy, true);
  if (pose === 'situp') paintSitUp(Z, fx, fy, frame);
  else if (pose === 'pack') paintPacker(Z, fx, fy, frame);
  else if (pose === 'crouch') paintFireStarter(Z, fx, fy, frame);
  else if (pose === 'eat') paintEater(Z, fx, fy, frame);
  else paintSleeper(fx, fy, frame);
  if (pose === 'sleep') R('rgba(20,30,80,0.14)', fx + 12, fy - 12, 40, 15);
  if (pose === 'eat' || pose === 'crouch') R(`rgba(255,160,70,${0.1 + flick})`, fx + 10, fy - 14, 5, 14);
  if (F.smoke === 'night') steamSmoke(fx, fy, frame, true);
  else if (F.smoke === 'thin') thinSmoke(fx, fy, frame);
  if (F.sparks) sparks(fx, fy - 3, frame, true);
}

// ---------- 人物の煙（最後の記録から9分間） ----------
const SMOKE_MS = 540000;
// (ox, oy) は口元。hgt は筋の高さ。smoke は経過ミリ秒。
function breathSmoke(col, frame, smoke, ox, oy, hgt, dir = 1) {
  const rem = SMOKE_MS - smoke;
  const f = clampN(rem / 60000, 0, 1); // 最後の1分でゆっくり消える
  const g = 1 - 0.3 * clampN(smoke / SMOKE_MS, 0, 1); // 9分かけて少しずつ薄く
  const n = Math.round(14 * g * f);
  const big = hgt > 12;
  const amp = big ? 2.2 : 1.0;
  const drift = big ? 5 : 1.5;
  const life = 0.5 + 0.5 * g * f;
  if (n > 0) {
    // つながった細い筋（ゆらゆら揺れながら昇る）。ところどころ途切れて、たなびいて見える。
    for (let strand = 0; strand < (big ? 2 : 1); strand++) {
      const ph = strand * 2.1;
      const base = (big ? 0.72 : 0.6) * (strand ? 0.55 : 1);
      for (let k = 1; k <= hgt; k++) {
        const p = k / hgt;
        const gap = Math.sin(p * 9 - frame * 0.45 + ph * 3);
        if (gap > 0.72) continue;
        const x = ox + dir * drift * p * p + Math.sin(p * 4.5 - frame * 0.3 + ph) * amp * (0.15 + p);
        const y = oy - k;
        const a = base * Math.pow(1 - p, 1.1) * life * (p < 0.06 ? p / 0.06 : 1);
        if (a < 0.03) continue;
        R(rgba(col, a), x, y, p < 0.35 && big ? 2 : 1, 1); // 口元に近いところは2ドット幅
      }
    }
  }
  if (big && n > 0) {
    // 吐いた一息：約4秒に1回、小さなかたまりが昇りながら広がって消える
    const q = frame % 40;
    if (q < 18) {
      const t = q / 18;
      const a = 0.75 * (1 - t) * life;
      const pw = 3 + Math.round(t * 3);
      const ph2 = 2 + Math.round(t * 1.5);
      const px = ox + dir * (2 + t * 6) - (dir < 0 ? pw : 0);
      const py = oy - 2 - t * hgt * 0.55;
      R(rgba(col, a), px, py, pw, ph2);
      R(rgba(col, a * 0.6), px + 1, py - 1, pw - 2, 1);
    }
  }
}
function paintBreath(Z, frame, smoke) {
  const { h, B, fx, fy } = Z;
  const col = B.breath;
  if (!Z.near) {
    const yf = Math.round(h * 0.645);
    const x = Math.round(Z.roadX(yf)) - 3;
    breathSmoke(col, frame, smoke, x + 4, yf - 7, 10);
  } else if (B.pose === 'cook' || B.pose === 'eat') {
    breathSmoke(col, frame, smoke, fx + 12 + 4, fy - 26 + 9, 24, -1);
  } else if (B.pose === 'crouch') {
    breathSmoke(col, frame, smoke, fx + 10 + 4, fy - 24 + 9, 24, -1);
  } else if (B.pose === 'pack') {
    breathSmoke(col, frame, smoke, fx + 10 + 20, fy - 28 + 9, 24, 1);
  } else if (B.pose === 'situp') {
    breathSmoke(col, frame, smoke, fx + 12 + 3 + 4, fy + 3 - 24 + 9, 24, -1);
  } else {
    const br = Math.floor(frame / 12) % 4;
    const u = br === 1 || br === 2 ? 1 : 0;
    breathSmoke(col, frame, smoke, fx + 12 + 29, fy + 3 - 8 - u, 24);
  }
}

function paintDyn(Z, frame, smoke) {
  paintHazeDyn(Z, frame);
  if (Z.near) paintCamp(Z, frame);
  else paintTraveler(Z, frame);
  if (typeof smoke === 'number' && smoke >= 0 && smoke < SMOKE_MS) paintBreath(Z, frame, smoke);
}

// ---------- キャッシュと公開関数 ----------
const cache = new Map();
function getLayers(band, w, h) {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const key = `${band}|${w}|${h}`;
  let e = cache.get(key);
  if (e) return e;
  try {
    const sky = new OffscreenCanvas(w, h);
    const land = new OffscreenCanvas(w, h);
    const Z = geom(band, w, h);
    G = sky.getContext('2d');
    paintStaticSky(Z);
    G = land.getContext('2d');
    paintStaticLand(Z);
    e = { sky, land, Z };
  } catch (_) {
    return null;
  }
  if (cache.size >= 24) cache.clear();
  cache.set(key, e);
  return e;
}

export function drawScene(ctx, w, h, { band, frame, smoke } = {}) {
  if (!BANDS[band]) band = 'noon';
  frame = frame | 0;
  ctx.globalAlpha = 1;
  const layers = getLayers(band, w, h);
  if (layers) {
    const Z = layers.Z;
    ctx.drawImage(layers.sky, 0, 0);
    G = ctx;
    paintStarsDyn(Z, frame);
    paintCloudsDyn(Z, frame);
    ctx.drawImage(layers.land, 0, 0);
    const m = Z.B.shimmer;
    if (m) {
      // 陽炎：遠景の帯が左右にずれる（m が大きいほど強く、帯も多い）
      const sh = (frame >> 2) & 1;
      ctx.drawImage(layers.land, 0, Z.hz - 2, w, 4, sh ? m : -m, Z.hz - 2, w, 4);
      ctx.drawImage(layers.land, 0, Z.hz + 8, w, 3, sh ? -m : m, Z.hz + 8, w, 3);
      if (m > 1) {
        const sh2 = (frame >> 3) & 1;
        ctx.drawImage(layers.land, 0, Z.hz + 3, w, 3, sh2 ? -m : m, Z.hz + 3, w, 3);
        ctx.drawImage(layers.land, 0, Z.hz + 16, w, 3, sh2 ? m : -m, Z.hz + 16, w, 3);
        ctx.drawImage(layers.land, 0, Z.hz + 28, w, 2, sh ? m : -m, Z.hz + 28, w, 2);
      }
    }
    paintDyn(Z, frame, smoke);
  } else {
    const Z = geom(band, w, h);
    G = ctx;
    paintStaticSky(Z);
    paintStarsDyn(Z, frame);
    paintCloudsDyn(Z, frame);
    paintStaticLand(Z);
    paintDyn(Z, frame, smoke);
  }
}
