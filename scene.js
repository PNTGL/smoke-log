// 遠景シーン（T15b）。DOM・localStorage・Date.now() は触らない。
// drawScene(ctx, w, h, { band, frame }) だけを公開する。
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

// ---------- 時間帯ごとの設定 ----------
const BANDS = {
  morning: {
    dir: -1, k: [1.0, 0.93, 0.86], a: [0, 0, 0], hm: 1, hzc: '#F2C6A2', mist: '#F6D6BE', mistA: 0.34,
    sky: ['#6AA4D4', '#86B6DA', '#A6C8E0', '#D8D4C2', '#F1D0AA', '#F7BE92'], rim: null, shLen: 0.9, shA: 0.22,
  },
  day: {
    dir: 1, k: [1, 1, 1], a: [0, 0, 0], hm: 1, hzc: '#C6E0EE', mist: '#DCEBF2', mistA: 0.16,
    sky: ['#2E7EC4', '#4690D0', '#5FA3DB', '#7DB8E2', '#9ACDEB', '#C8E4F2'], rim: null, shLen: 0.12, shA: 0.18,
  },
  evening: {
    dir: -1, k: [0.28, 0.2, 0.3], a: [26, 10, 40], hm: 0.3, hzc: '#E49A62', mist: '#7A62A8', mistA: 0.3,
    sky: ['#2A2250', '#463062', '#6B3A66', '#A24A62', '#CC5A48', '#E8743C', '#F09444', '#F7C066'],
    rim: '#F4944A', shLen: 0.5, shA: 0.25,
  },
  night: {
    dir: 1, k: [0.1, 0.14, 0.26], a: [8, 12, 30], hm: 0.8, hzc: '#2A3E66', mist: '#33497A', mistA: 0.22,
    sky: ['#060A1C', '#0A1226', '#0E1A38', '#142444', '#1C2C4E', '#2A3E66'],
    rim: '#4C6290', shLen: 0.3, shA: 0.25,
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
function sprite(rowsArr, x, y) {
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

// ---------- 画面の寸法 ----------
function geom(band, w, h) {
  const B = BANDS[band];
  const hz = Math.round(h * 0.42);
  const Z = { band, B, w, h, hz, u: hz / 165, near: band === 'evening' || band === 'night' };
  Z.H = (c, t) => mix(B.T(c), B.hzc, clampN(t * B.hm, 0, 1));
  Z.roadX = (y) => {
    const t = clampN((y - hz) / (h - hz), 0, 1);
    return w * (0.64 - 0.34 * t) + Math.sin(t * 6.5 + 0.4) * w * 0.07 * Math.min(1, t * 1.3);
  };
  Z.roadHalf = (y) => 0.4 + 11 * Math.pow(clampN((y - hz) / (h - hz), 0, 1), 1.3);
  Z.yE = Z.near ? Math.round(h * 0.52) : Math.round(hz + h * 0.115);
  Z.sunX = Math.round(w * (band === 'morning' ? 0.22 : band === 'evening' ? 0.34 : 0.74));
  return Z;
}

// ---------- 空（動かない部分） ----------
function disc(cx, cy, r, c) {
  ellipseRows(cx, cy, r, r, c);
}
function paintSky(Z) {
  const { w, h, hz, B, band } = Z;
  gradRows(B.sky, 0, hz + 8, w);
  if (band === 'morning') {
    const sx = Z.sunX;
    const sy = hz - 7;
    ellipseRows(sx, sy, 26, 20, 'rgba(255,225,170,0.10)');
    ellipseRows(sx, sy, 17, 13, 'rgba(255,225,170,0.14)');
    ellipseRows(sx, sy, 11, 9, 'rgba(255,235,190,0.22)');
    disc(sx, sy, 6, '#FFF2CC');
  } else if (band === 'day') {
    const sx = Z.sunX;
    const sy = Math.round(h * 0.1);
    ellipseRows(sx, sy, 17, 17, 'rgba(255,250,210,0.10)');
    ellipseRows(sx, sy, 11, 11, 'rgba(255,250,210,0.16)');
    disc(sx, sy, 6, '#FFF8D4');
  } else if (band === 'evening') {
    const sx = Z.sunX;
    const sy = hz - 3;
    ellipseRows(sx, sy, 46, 24, 'rgba(255,170,80,0.10)');
    ellipseRows(sx, sy, 30, 18, 'rgba(255,180,90,0.14)');
    ellipseRows(sx, sy, 19, 13, 'rgba(255,200,110,0.22)');
    disc(sx, sy, 8, '#FFDD92');
    disc(sx, sy, 5, '#FFF0B8');
    // 地平線の光の帯
    R('rgba(255,210,120,0.22)', 0, hz - 3, w, 3);
  } else {
    // 淡い天の川
    for (let y = 0; y < hz - 2; y++) {
      const cx = w * (0.1 + 0.6 * (y / hz)) + Math.sin(y / 9) * 5;
      for (let x = Math.round(cx - 22); x < cx + 22; x++) {
        const d = Math.abs(x - cx) / 22;
        const pr = (1 - d) * 0.5;
        if (hs(x, y + 500) < pr) R(`rgba(150,170,225,${d < 0.45 ? 0.1 : 0.05})`, x, y, 1, 1);
      }
    }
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
    // 月
    const mx = Math.round(w * 0.74);
    const my = Math.round(h * 0.355);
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
  const rnd = mulberry32(4242);
  const out = [];
  const mx = Math.round(Z.w * 0.74);
  const my = Math.round(Z.h * 0.355);
  for (let i = 0; i < 100; i++) {
    const x = Math.floor(rnd() * Z.w);
    const y = Math.floor(rnd() * (Z.hz - 6));
    if (Math.abs(x - mx) < 12 && Math.abs(y - my) < 12) continue;
    const r = rnd();
    out.push({ x, y, b: r < 0.55 ? 0 : r < 0.88 ? 1 : 2, i });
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
  const { w, hz, B } = Z;
  const c = Z.H('#7A4E46', t);
  const c2 = Z.H('#B4705A', t);
  for (let x = 0; x < w; x++) {
    const n = vnoise(x / 11 + seed, seed) * 0.7 + vnoise(x / 4 + seed, seed + 1) * 0.3;
    let y = Math.round(base - amp * (0.2 + 0.8 * n));
    y = Math.round(y / 1) ;
    R(c, x, y, 1, base - y + 2);
    if (hs(x, seed) < 0.3) R(c2, x, y, 1, 1);
  }
}
function mesa(Z, x0, x1, base, top, t, seed, d) {
  const { B } = Z;
  const H = (c) => Z.H(c, t);
  const ht = base - top;
  if (ht < 3) return;
  const ch = Math.max(3, Math.round(ht * 0.7));
  const cb = top + ch;
  const tw = Math.max(2, Math.round((base - cb) * 1.4));
  const W = x1 - x0;
  if (W < 2 * tw + 3) return;
  const xc = Math.round(x0 + tw + (W - 2 * tw) * (B.dir < 0 ? 0.4 : 0.6));
  const Lc = H(M.lit), Sc = H(M.shade), Tc = H(M.top), TL = H(M.talusL), TS = H(M.talusS);
  const ST = M.strata.map(H);
  const STs = ST.map((c) => mix(c, '#000000', 0.28));
  const sFr = d > 0.6 ? [0.2, 0.42, 0.66, 0.84] : d > 0.3 ? [0.3, 0.62] : [0.5];
  const rimC = B.rim ? mix(B.rim, Z.B.hzc, t * 0.5) : null;
  for (let x = x0; x < x1; x++) {
    const e = Math.min(x - x0, x1 - 1 - x);
    const litSide = (x < xc) === (B.dir < 0);
    if (e < tw) {
      const ty = base - Math.round(((e + 1) / (tw + 1)) * (base - cb));
      R(litSide ? TL : TS, x, ty, 1, base - ty);
      if (d > 0.3) for (let y = ty; y < base; y++) if (hs(x, y + seed) < 0.22) R(litSide ? TS : TL, x, y, 1, 1);
      continue;
    }
    const ty = e === tw ? top + 1 : top;
    R(litSide ? Lc : Sc, x, ty, 1, cb - ty);
    // 地層（ところどころ途切れる）
    for (let k = 0; k < sFr.length; k++) {
      const r = top + Math.round(ch * sFr[k]);
      if (hs(x >> 2, seed * 7 + k) < 0.2) continue;
      const c = ST[(k + seed) % ST.length];
      const cs = STs[(k + seed) % ST.length];
      R(litSide ? c : cs, x, r, 1, d > 0.6 && k % 2 === 0 ? 2 : 1);
    }
    // 雨で削れた縦の溝
    if (d > 0.5 && e > tw + 1 && hs(x, seed + 99) < 0.13) {
      const len = 3 + Math.floor(hs(x, seed + 5) * (ch - 4));
      R(mix(litSide ? Lc : Sc, '#000000', 0.3), x, top + 2, 1, len);
    }
    // 崖下の崩れた岩の斜面
    R(litSide ? TL : TS, x, cb, 1, base - cb);
    if (d > 0.3) for (let y = cb; y < base; y++) if (hs(x, y + seed) < 0.25) R(litSide ? TS : TL, x, y, 1, 1);
    // 平らな頂
    R(Tc, x, top, 1, ht > 12 ? 2 : 1);
    if (rimC && litSide) R(rimC, x, top, 1, 1);
  }
  if (rimC) {
    const xe = B.dir < 0 ? x0 + tw : x1 - 1 - tw;
    R(rimC, xe, top + 1, 1, ch - 1);
  }
  // 地面に落ちる影
  const ext = Math.round(ht * B.shLen);
  const sx0 = B.dir < 0 ? x0 + tw : x0 + tw - ext;
  const sw = W - 2 * tw + ext;
  const sa = B.shA * (1 - Math.min(0.8, t));
  R(`rgba(24,12,10,${sa})`, sx0, base, sw, 1);
  if (ext > 5) R(`rgba(24,12,10,${sa * 0.8})`, sx0 + 2, base + 1, sw - 3, 1);
}

const L1 = [[0.03, 0.12, 20], [0.47, 0.04, 24], [0.53, 0.09, 12], [0.67, 0.19, 24], [0.86, 0.08, 32], [0.97, 0.12, 18]];
const L2 = [[0.0, 0.22, 34], [0.57, 0.13, 16], [0.8, 0.3, 42]];

function paintGround(Z) {
  const { w, h, hz, B } = Z;
  const gcols = [];
  for (let i = 0; i < 9; i++) {
    const uu = i / 8;
    gcols.push(mix(mix(B.T('#D6AC78'), B.T('#AA7644'), Math.min(1, uu * 1.3)), B.hzc, 0.55 * B.hm * Math.pow(1 - uu, 1.8)));
  }
  gradRows(gcols, hz + 1, h, w);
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
  ellipseRows(x, y - Math.floor(s / 2), s + 1, Math.ceil(s / 2) + 0, dk);
  R(lt, x - s + 1, y - s + (s > 1 ? 0 : 0), Math.max(1, s), 1);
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

function vegetation(Z, yMax, skipRoad) {
  const { w, h, hz } = Z;
  const rnd = mulberry32(99);
  const n = Math.round((w * (yMax - hz)) / 300);
  for (let i = 0; i < n; i++) {
    const y = Math.round(hz + 9 + (yMax - hz - 10) * rnd());
    const depth = (y - hz) / (h - hz);
    const x = Math.round(rnd() * w);
    const kind = rnd();
    if (skipRoad && Math.abs(x - Z.roadX(y)) < Z.roadHalf(y) + 3) continue;
    if (kind < 0.55) shrub(Z, x, y, depth);
    else if (kind < 0.75) rock(Z, x, y, depth);
    else if (kind < 0.92) crack(Z, x, y, depth);
    else if (depth > 0.4) tuft(Z, x, y, 3 + Math.round(depth * 2), Z.H('#B09850', 0.1), Z.H('#80703A', 0.1));
  }
}

// 台地の縁（崖）。roadRamp のときは道の所で崖が低くなる。
function plateauEdge(Z, chBase, roadRamp) {
  const { w, h, hz } = Z;
  for (let x = 0; x < w; x++) {
    const yE = Math.round(Z.yE + (vnoise(x / 16, 3) - 0.5) * 6);
    let ch = chBase + Math.round(vnoise(x / 7, 5) * chBase * 0.5);
    if (roadRamp) ch = Math.round(ch * clampN((Math.abs(x - Z.roadX(yE)) - 3) / 10, 0, 1));
    if (ch < 1) continue;
    const face = Z.H('#8A5A3E', 0.1);
    const lipC = Z.H('#D6AC7C', 0.1);
    const lt = Z.H('#B07850', 0.1);
    const dk = Z.H('#5E3A2A', 0.1);
    R(face, x, yE, 1, ch);
    R(lipC, x, yE, 1, 1);
    for (let r = 2; r < ch; r += 3) if (hs(x >> 1, r + 3) > 0.3) R(lt, x, yE + r, 1, 1);
    if (hs(x, 17) < 0.1) R(dk, x, yE + 1, 1, ch - 2);
    R('rgba(30,15,10,0.25)', x, yE + ch, 1, 2);
  }
}

function paintFarLand(Z) {
  const { w, h, hz, u, B } = Z;
  ridge(Z, 7 * u, 0.88, 11, hz);
  ridge(Z, 5 * u, 0.8, 23, hz + 1);
  paintGround(Z);
  const mesas = (list, base, t, d, seedOff) => {
    list.forEach(([cx, wf, hk], i) => {
      const x0 = Math.round((cx - wf / 2) * w);
      const x1 = Math.round((cx + wf / 2) * w);
      mesa(Z, x0, x1, base, base - Math.max(4, Math.round(hk * u)), t, i + seedOff, d);
    });
  };
  mesas(L1, hz + 2, 0.62, 0.4, 1);
  mist(Z, hz + 3, 6, 1);
  mesas(L2, hz + 11, 0.36, 0.9, 11);
  mist(Z, hz + 13, 5, 0.9);
}

function dryRiver(Z, x0f, x1f, y0, y1, wide) {
  const { w } = Z;
  const c = Z.H('#CDAE80', 0.25);
  const bank = Z.H('#8A6038', 0.2);
  for (let y = y0; y < y1; y++) {
    const uu = (y - y0) / (y1 - y0);
    const cx = w * (x0f + (x1f - x0f) * uu) + Math.sin(uu * 7.5 + 1) * w * 0.06 * (0.3 + uu);
    const half = 0.6 + wide * uu;
    R(bank, cx - half - 1, y, 1, 1);
    R(c, cx - half, y, 2 * half + 1, 1);
    if (hs(y, 4) < 0.5) R(Z.H('#C8AA78', 0.2), cx + half * 0.3, y, 1, 1);
  }
}

function paintRoad(Z) {
  const { w, h, hz } = Z;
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

// ---------- 夕・夜の谷と近景 ----------
function paintGorge(Z) {
  const { w, h, B } = Z;
  const top = Z.yE + 16;
  const cols = [];
  for (let i = 0; i < 8; i++) {
    const f = i / 7;
    cols.push(mix(mix(B.T('#9A7258'), B.mist, 0.35), B.T('#241816'), Math.pow(f, 0.8)));
  }
  gradRows(cols, top, h, w);
  // 谷底の涸れ川と低木
  const rnd = mulberry32(5);
  const c = mix(B.T('#C8A07A'), B.mist, 0.45);
  for (let y = top + 6; y < h; y += 1) {
    const uu = (y - top) / (h - top);
    const cx = w * (0.18 + 0.12 * Math.sin(uu * 5 + 0.5));
    if (hs(y, 12) < 0.85) R(c, cx, y, 1 + Math.round(uu * 3), 1);
  }
  for (let i = 0; i < 60; i++) {
    const x = Math.round(rnd() * w * 0.6);
    const y = Math.round(top + 4 + rnd() * (h - top - 4));
    R(mix(B.T('#3A4A24'), B.mist, 0.25), x, y, 2, 1);
  }
  // 谷の霞
  mist(Z, top + 18, 14, 1.0);
  mist(Z, top + 60, 18, 0.7);
  mist(Z, Math.round(h * 0.85), 16, 0.5);
}

function shelfGeom(Z) {
  const { w, h } = Z;
  const yb = Math.round(h * 0.6);
  const ym = Math.round(h * 0.665);
  const yt = Math.round(h * 0.8);
  const xl = (y) => {
    const f = clampN((y - yb) / (yt - yb), 0, 1);
    return Math.round(w * (0.5 - 0.1 * f) + (vnoise(y / 8, 21) - 0.5) * 6);
  };
  return { yb, ym, yt, xl };
}

function paintShelf(Z) {
  const { w, h, B } = Z;
  const { yb, ym, yt, xl } = shelfGeom(Z);
  const T = B.T;
  const rnd = mulberry32(77);
  const stone = [T('#C4A88C'), T('#AA9078'), T('#D6BA9E'), T('#8C7462')];
  const faceC = T('#7A6256');
  const faceD = T('#4E3E36');
  const faceL = T('#9A7E6C');
  const lip = T('#C0A88C');
  // 奥の岩の段差（右）
  const ledges = [[0.7, yb - 5, 6], [0.84, yb - 13, 8]];
  for (const [fx, ty, fh] of ledges) {
    const x0 = Math.round(w * fx);
    R(faceC, x0, ty, w - x0, fh);
    R(stone[0], x0, ty - 3, w - x0, 3);
    R(lip, x0, ty - 3, w - x0, 1);
    for (let x = x0; x < w; x += 2) {
      if (hs(x, ty) < 0.5) R(faceD, x, ty + 1 + Math.floor(hs(x, 3) * (fh - 2)), 1, 2);
    }
    R(faceD, x0, ty - 3, 1, fh + 3);
    R(stone[1], x0 + 3, ty - 2, 3, 1);
  }
  // 奥側の天面
  for (let y = yb; y < ym; y++) {
    const x0 = xl(y);
    R(stone[(y & 1) === 0 ? 0 : 1], x0, y, w - x0, 1);
  }
  // 段差の面
  for (let x = xl(ym); x < w; x++) {
    const hh = 3 + (hs(x >> 1, 31) < 0.3 ? 1 : 0);
    R(faceC, x, ym, 1, hh);
    R(lip, x, ym, 1, 1);
    if (hs(x, 32) < 0.12) R(faceD, x, ym + 1, 1, hh - 1);
  }
  // 手前の天面
  const yf = ym + 3;
  for (let y = yf; y < yt; y++) {
    const x0 = xl(y);
    R(stone[(y & 1) === 0 ? 2 : 0], x0, y, w - x0, 1);
  }
  // 天面のざらつき・小石・割れ目
  for (let i = 0; i < 520; i++) {
    const y = yb + Math.floor(rnd() * (yt - yb));
    const x0 = xl(y);
    const x = x0 + 2 + Math.floor(rnd() * (w - x0 - 2));
    const k = Math.floor(rnd() * 4);
    R(stone[k], x, y, 1 + (rnd() < 0.3 ? 1 : 0), 1);
  }
  for (let i = 0; i < 9; i++) {
    let y = yb + 3 + Math.floor(rnd() * (yt - yb - 6));
    if (y >= ym && y < yf + 1) y = yf + 3;
    let x = xl(y) + 6 + Math.floor(rnd() * (w * 0.4));
    const len = 8 + Math.floor(rnd() * 14);
    for (let k = 0; k < len; k++) {
      R(faceD, x, y, 1, 1);
      x++;
      if (rnd() < 0.35) y += rnd() < 0.5 ? -1 : 1;
      if (y < yb || y >= yt) break;
    }
  }
  for (let i = 0; i < 26; i++) {
    const y = yb + 2 + Math.floor(rnd() * (yt - yb - 4));
    if (y >= ym && y <= yf) continue;
    const x = xl(y) + 4 + Math.floor(rnd() * (w - xl(y) - 6));
    const s = 1 + Math.floor(rnd() * 2);
    R('rgba(20,10,10,0.3)', x, y + 1, s + 2, 1);
    R(stone[3], x, y, s + 1, 1);
    R(stone[2], x, y - 1, s, 1);
    if (s > 1) R(stone[2], x + 1, y - 2, 1, 1);
  }
  // 左の縁（崖の肩）
  for (let y = yb; y < yt; y++) {
    const x0 = xl(y);
    R(lip, x0, y, 1, 1);
    R(stone[3], x0 + 1, y, 1, 1);
    if (hs(y, 41) < 0.3) R(faceD, x0 - 1, y, 1, 1);
  }
  // 手前の縁と正面の崖
  for (let x = 0; x < w; x++) {
    // 正面は左端まで: 崖は左の縁から下へ落ちる
  }
  const xf = (y) => xl(yt) + Math.round((y - yt) * 0.04) + Math.round((vnoise(y / 6, 8) - 0.5) * 4);
  for (let y = yt; y < h; y++) {
    const x0 = xf(y);
    const lipRow = y === yt;
    R(lipRow ? lip : faceC, x0, y, w - x0, 1);
    R(faceD, x0, y, 1, 1);
    R(faceL, x0 + 1, y, 1, 1);
  }
  // 崖の地層と縦の割れ目
  const strata = [T('#8A6A58'), T('#6E5446'), T('#9C7C66')];
  const yts = [yt + 8, yt + 19, yt + 33, yt + 52, yt + 70];
  yts.forEach((ys, k) => {
    for (let x = xf(ys); x < w; x++) {
      if (ys >= h) break;
      if (hs(x >> 3, k + 60) < 0.25) continue;
      R(strata[k % 3], x, ys + Math.floor(vnoise(x / 9, k) * 2), 1, k % 2 ? 2 : 1);
    }
  });
  for (let i = 0; i < 14; i++) {
    const x = xf(yt + 30) + 6 + Math.floor(rnd() * (w - xf(yt + 30) - 8));
    const y0 = yt + 2 + Math.floor(rnd() * 30);
    const len = 6 + Math.floor(rnd() * 28);
    let xx = x;
    for (let k = 0; k < len && y0 + k < h; k++) {
      R(faceD, xx, y0 + k, 1, 1);
      if (rnd() < 0.2) xx += rnd() < 0.5 ? -1 : 1;
    }
  }
  // 手前の天面の縁の影
  R('rgba(10,5,10,0.3)', xl(yt - 1), yt - 1, w - xl(yt - 1), 1);
  // 乾いた草の房（縁・段差・奥）
  const g1 = T('#B09850');
  const g2 = T('#7E6C34');
  tuft(Z, xl(yb + 4) + 3, yb + 5, 5, g1, g2);
  tuft(Z, xl(ym + 8) + 5, ym + 9, 4, g1, g2);
  tuft(Z, xl(yt - 2) + 4, yt - 1, 6, g1, g2);
  tuft(Z, Math.round(w * 0.66), ym + 1, 3, g1, g2);
  tuft(Z, Math.round(w * 0.8), yf + 2, 4, g1, g2);
  tuft(Z, Math.round(w * 0.38 + 0), yt + 14, 0, g1, g2);
  // 崖の左の根元の岩
  tuft(Z, xf(yt + 3) + 2, yt + 1, 3, g1, g2);
}

// ---------- 静的な絵全体 ----------
function paintStaticSky(Z) {
  paintSky(Z);
}
function paintStaticLand(Z) {
  const { band } = Z;
  paintFarLand(Z);
  if (!Z.near) {
    plateauEdge(Z, 5, true);
    dryRiver(Z, 0.27, 0.13, Z.yE + 12, Z.h, 6);
    vegetation(Z, Z.h, false);
    paintRoad(Z);
    paintCornerRock(Z);
  } else {
    dryRiver(Z, 0.6, 0.5, Z.hz + 6, Z.yE - 2, 1.2);
    vegetation(Z, Z.yE - 3, false);
    plateauEdge(Z, 12, false);
    paintGorge(Z);
    paintShelf(Z);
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
  const { w, h, hz, band } = Z;
  const span = w + 90;
  const at = (f, sp) => ((Math.round(f * span + frame * sp) % span) + span) % span - 45;
  if (band === 'day') {
    const list = [[0.1, hz - 40, 1.1, 0.08], [0.55, hz - 26, 0.8, 0.06], [0.85, hz - 62, 1.3, 0.05], [0.3, hz - 70, 0.9, 0.07]];
    list.forEach(([f, y, s, sp], i) => {
      const x = at(f, sp);
      cloudPuff(x, y, s, '#F6FAFC', '#BCD2E0', 1);
      // 雲が地面に落とす影
      const sy = hz + 22 + i * 26;
      ellipseRows(Math.round(x * 0.9 + 14), sy, Math.round(20 * s), 3 + Math.round(s * 2), 'rgba(60,40,20,0.12)');
    });
    stratus(at(0.7, 0.03), hz - 14, 38, 2, 'rgba(255,255,255,0.7)', 'rgba(200,220,235,0.7)', 3);
  } else if (band === 'morning') {
    stratus(at(0.25, 0.05), hz - 22, 34, 2, '#EBD8D6', '#F8C4A0', 1);
    stratus(at(0.7, 0.04), hz - 36, 44, 2, '#E6D8DC', '#F6C0A4', 2);
    stratus(at(0.5, 0.03), hz - 52, 36, 2, '#DDD8E2', '#F0D0BC', 3);
    cloudPuff(at(0.9, 0.04), hz - 12, 0.7, '#F2E2D8', '#F4B898', 1);
  } else if (band === 'evening') {
    stratus(at(0.2, 0.04), hz - 12, 46, 4, '#6A3E68', '#F29A58', 1);
    stratus(at(0.62, 0.05), hz - 24, 52, 3, '#5A3866', '#EE8452', 2);
    stratus(at(0.9, 0.03), hz - 40, 40, 3, '#4A3260', '#D8685A', 3);
    stratus(at(0.4, 0.04), hz - 56, 50, 3, '#3A2A5A', '#B24E62', 4);
    cloudPuff(at(0.78, 0.04), hz - 15, 0.9, '#6E4070', '#F4A060', 1);
  } else {
    stratus(at(0.3, 0.03), hz - 26, 44, 2, '#16223E', '#34486E', 1);
    stratus(at(0.75, 0.02), hz - 46, 36, 2, '#152038', '#2E4066', 2);
  }
}

function paintStarsDyn(Z, frame) {
  if (Z.band !== 'night') return;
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
  const { w, h, hz, B, band } = Z;
  const a = { morning: 0.26, day: 0.07, evening: 0.2, night: 0.13 }[band];
  const span = w + 90;
  const n = band === 'morning' ? 9 : 6;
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
  const { w, h, band } = Z;
  const yf = Math.round(h * 0.645);
  const x = Math.round(Z.roadX(yf)) - 3;
  const k = Math.floor(frame / 3) % 4;
  // 影
  if (band === 'morning') {
    R('rgba(70,40,20,0.35)', x + 4, yf, 9, 1);
    R('rgba(70,40,20,0.25)', x + 8, yf - 1, 6, 1);
  } else {
    R('rgba(70,40,20,0.3)', x + 1, yf, 5, 1);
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
  const rings = [[40, 28, 0.06], [30, 21, 0.09], [21, 14, 0.12], [12, 8, 0.16]];
  for (const [rx, ry, al] of rings) {
    ellipseRows(fx, fy - 3, Math.round(rx * scale), Math.round(ry * scale), `rgba(255,150,60,${(al + flick).toFixed(3)})`);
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
function fireBase(Z, fx, fy, tripod) {
  const T = Z.B.T;
  const sl = T('#8A7E72');
  const sd = T('#4E443C');
  // 薪（交差）
  R('#3E2814', fx - 6, fy - 1, 7, 2);
  R('#5A3A22', fx - 6, fy - 1, 7, 1);
  R('#3E2814', fx - 1, fy - 2, 7, 2);
  R('#5A3A22', fx - 1, fy - 2, 7, 1);
  R('#8A5A30', fx + 5, fy - 2, 1, 2);
  R('#8A5A30', fx - 6, fy - 1, 1, 2);
  // 石の輪
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const sx = Math.round(fx + Math.cos(a) * 10);
    const sy = Math.round(fy + 1 + Math.sin(a) * 3);
    if (sy < fy + 1 && i % 2 === 0) continue;
    R(sd, sx - 1, sy, 3, 2);
    R(sl, sx - 1, sy, 3, 1);
  }
}
function tripodAndPot(fx, fy, frame) {
  const wood = '#3E2A1C';
  for (let i = 0; i <= 16; i++) {
    R(wood, fx - 7 + Math.round((i * 7) / 16), fy - i, 1, 1);
    R(wood, fx + 7 - Math.round((i * 7) / 16), fy - i, 1, 1);
  }
  R(wood, fx, fy - 17, 1, 3);
  R('#6A6A6A', fx, fy - 14, 1, 3);
  R('#8A8A8A', fx - 4, fy - 11, 9, 1);
  R('#3A3A3A', fx - 4, fy - 10, 9, 5);
  R('#2A2A2A', fx - 3, fy - 5, 7, 1);
  R('#5A5A5A', fx - 4, fy - 10, 1, 4);
  R('#5A5A5A', fx - 2, fy - 10, 1, 1);
}
function steamSmoke(Z, fx, fy, frame, night) {
  const n = night ? 7 : 16;
  for (let i = 0; i < n; i++) {
    const L = night ? 44 : 60;
    const p = (frame * 0.7 + (i * L) / n) % L;
    const f = p / L;
    const drift = night ? 0.5 : 0.45;
    const x = fx - 2 - p * drift + Math.sin(p * 0.22 + i * 2) * 1.6;
    const y = (night ? fy - 8 : fy - 18) - p * 1.05;
    const a = (1 - f) * (night ? 0.2 : 0.4);
    const col = night ? `rgba(80,96,140,${a.toFixed(3)})` : i % 2 ? `rgba(240,225,215,${a.toFixed(3)})` : `rgba(190,160,175,${a.toFixed(3)})`;
    const s = f > 0.5 ? 3 : f > 0.2 ? 2 : 1;
    R(col, x, y, s, s);
  }
  if (!night) {
    // 鍋の湯気（真上に細く）
    for (let i = 0; i < 4; i++) {
      const p = (frame * 0.9 + i * 6) % 24;
      R(`rgba(255,250,245,${(0.55 * (1 - p / 24)).toFixed(3)})`, fx - 1 + Math.sin(p * 0.4 + i) * 1.4, fy - 19 - p * 0.6, 1, 1);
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
    const dx = (hs(i, seed) - 0.5) * 8;
    const x = fx + dx + ph * (hs(i + 9, seed) - 0.5) * 0.3;
    const y = fy - 5 - ph * 0.75;
    R(ph < 14 ? '#FFB040' : '#C8641E', x, y, 1, 1);
  }
}

// 座って鍋をかき混ぜる人（左向き）
const SIT = [
  '....hHHHHh.....',
  '...hHHHHHHh....',
  '...hHHHHHHh....',
  '.hhhhHHHHHhh...',
  '..SSSShhhh.....',
  '..SSSS.cCCc....',
  '...SS..CCCCc...',
  '....ECCCCCCCc..',
  '....ECCCCCCCc..',
  '....ECCCCCCCc..',
  '....ECCCCCCCc..',
  '....ECCCCCCCc..',
  '...ECCCCCCCCCc.',
  '...ECCCCCCCCCc.',
  '..PPCCCCCCCCcc.',
  '.PPPPCCCCCCcc..',
  '.PP.PPPPPPPP...',
  '.PP...PPPPPP...',
  'BBB....PPP.....',
];
function paintCook(fx, fy, frame) {
  const px = fx + 9;
  const y0 = fy - 17;
  R('rgba(20,10,10,0.35)', px, fy + 2, 14, 1);
  sprite(SIT, px, y0);
  // 腕と棒（2コマで動く）
  const s = Math.floor(frame / 3) % 4;
  const sw = [0, 1, 2, 1][s];
  const ay = y0 + 10;
  R(P.C, px + 3, ay, 3, 2);
  R(P.E, px + 3, ay, 3, 1);
  const hx = px - 2 + sw;
  R(P.C, hx + 2, ay + 1, px + 3 - hx - 2, 2);
  R(P.S, hx, ay + 1, 2, 2);
  // 棒
  const tipX = fx + 2 + sw;
  const tipY = fy - 10;
  const len = hx - tipX;
  for (let i = 0; i <= len; i++) R('#7A5A38', hx - i, ay + 1 - Math.round(((ay + 1 - tipY) * i) / Math.max(1, len)), 1, 1);
}
function paintPackOnGround(bx, gy) {
  R('rgba(20,10,10,0.3)', bx - 1, gy, 11, 1);
  R(P.K, bx, gy - 9, 8, 9);
  R(P.k, bx, gy - 1, 8, 1);
  R(P.k, bx + 5, gy - 9, 3, 9);
  R(P.k, bx + 1, gy - 5, 5, 1);
  R('#8A7448', bx + 1, gy - 7, 4, 2);
  R(P.R, bx - 1, gy - 13, 10, 4);
  R(P.r, bx - 1, gy - 10, 10, 1);
  R(P.r, bx + 3, gy - 13, 1, 4);
  R(P.r, bx + 7, gy - 13, 1, 4);
}
// 寝袋で眠る人（右が頭、背負い袋を枕に）
function paintSleeper(fx, fy, frame) {
  const lx = fx + 14;
  const gy = fy + 3;
  const br = Math.floor(frame / 12) % 4; // 呼吸（約5秒）
  const up = br === 1 || br === 2 ? 1 : 0;
  R('rgba(10,10,30,0.4)', lx - 2, gy, 36, 1);
  // 枕の背負い袋
  R(P.K, lx + 24, gy - 8, 8, 8);
  R(P.k, lx + 24, gy - 1, 8, 1);
  R(P.k, lx + 29, gy - 8, 3, 8);
  R('#8A7448', lx + 25, gy - 6, 3, 2);
  // 寝袋に入った体
  R(P.R, lx, gy - 7 - up, 21, 7 + up);
  R(P.r, lx, gy - 2, 21, 2);
  R(P.r, lx + 7, gy - 7 - up, 1, 6 + up);
  R(P.r, lx + 14, gy - 7 - up, 1, 6 + up);
  R(P.R, lx + 1, gy - 8 - up, 19, 1);
  R('#7C8E66', lx + 2, gy - 7 - up, 4, 1);
  // 足先（ブーツ）
  R(P.B, lx - 3, gy - 3, 3, 3);
  R('#3E342C', lx - 3, gy - 3, 3, 1);
  // 肩のコートと頭
  R(P.C, lx + 19, gy - 8 - up, 4, 6 + up);
  R(P.E, lx + 19, gy - 8 - up, 4, 1);
  R(P.c, lx + 19, gy - 3, 4, 1);
  // 顔にのせた帽子
  R(P.S, lx + 22, gy - 4, 2, 1);
  R(P.H, lx + 20, gy - 10 - up, 7, 3);
  R(P.h, lx + 19, gy - 8 - up, 9, 1);
  R(P.H, lx + 22, gy - 12 - up, 3, 2);
  R(P.h, lx + 22, gy - 12 - up, 3, 1);
}

function paintCamp(Z, frame) {
  const { w, h, band } = Z;
  const fx = Math.round(w * 0.54);
  const fy = Math.round(h * 0.745);
  const flick = frame % 3 === 1 ? 0.02 : frame % 5 === 2 ? -0.01 : 0;
  if (band === 'evening') {
    glowRings(fx, fy, 1, flick);
    fireBase(Z, fx, fy, true);
    flame(fx, fy - 1, 9, 7, frame);
    tripodAndPot(fx, fy, frame);
    paintPackOnGround(fx + 36, fy - 1);
    paintCook(fx, fy, frame);
    R(`rgba(255,160,70,${0.1 + flick})`, fx + 8, fy - 12, 4, 12);
    steamSmoke(Z, fx, fy, frame, false);
    sparks(fx, fy - 6, frame, false);
  } else {
    glowRings(fx, fy, 0.55, flick * 0.6);
    fireBase(Z, fx, fy, false);
    // 熾火の明滅
    const pulse = [0, 1, 2, 1, 0, 1][Math.floor(frame / 2) % 6];
    const co = ['#7A2410', '#C04A1C', '#F07A28'];
    for (let i = 0; i < 5; i++) R(co[(pulse + i) % 3], fx - 4 + i * 2, fy - 2 - (i % 2), 2, 1);
    flame(fx, fy - 2, 3 + (frame % 8 < 4 ? 1 : 0), 3, frame);
    paintSleeper(fx, fy, frame);
    R('rgba(20,30,80,0.14)', fx + 11, fy - 10, 38, 13);
    steamSmoke(Z, fx, fy, frame, true);
    sparks(fx, fy - 3, frame, true);
  }
}

function paintDyn(Z, frame) {
  paintHazeDyn(Z, frame);
  if (Z.near) paintCamp(Z, frame);
  else paintTraveler(Z, frame);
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
  if (cache.size >= 12) cache.clear();
  cache.set(key, e);
  return e;
}

export function drawScene(ctx, w, h, { band, frame } = {}) {
  if (!BANDS[band]) band = 'day';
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
    if (band === 'day') {
      // 陽炎：遠景の帯が1ドットずれる
      const sh = (frame >> 2) & 1;
      ctx.drawImage(layers.land, 0, Z.hz - 2, w, 4, sh ? 1 : -1, Z.hz - 2, w, 4);
      ctx.drawImage(layers.land, 0, Z.hz + 8, w, 3, sh ? -1 : 1, Z.hz + 8, w, 3);
    }
    paintDyn(Z, frame);
  } else {
    const Z = geom(band, w, h);
    G = ctx;
    paintStaticSky(Z);
    paintStarsDyn(Z, frame);
    paintCloudsDyn(Z, frame);
    paintStaticLand(Z);
    paintDyn(Z, frame);
  }
}
