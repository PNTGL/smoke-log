import {
  dayKey, countInMonth, countOnDay, countBeforeDay, remaining, todayTarget,
  formatTarget, paceDiff, formatPaceDiff, currentPack, activePack, elapsedText,
  formatDayLabel, formatTime, jstInputToTs, tsToJstInput, timeBand, packLeft,
} from './calc.js';
import { drawScene } from './scene.js';
import { drawHand } from './hand.js';

// 画面の切り替え（T1）。
const tabs = document.querySelectorAll('.tabbar button');

function showScreen(targetId) {
  if (targetId === 'screen-settings' && typeof fillSettings === 'function') fillSettings();
  if (targetId === 'screen-history' && typeof renderHistory === 'function') renderHistory();
  for (const tab of tabs) {
    const selected = tab.dataset.target === targetId;
    tab.setAttribute('aria-selected', String(selected));
    document.getElementById(tab.dataset.target).hidden = !selected;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => showScreen(tab.dataset.target));
}

// ---- データの保存（T3） ----
const STORAGE_KEY = 'smoke-log';

function defaultState() {
  return {
    app: 'smoke-log',
    version: 1,
    settings: {
      monthlyLimit: 140,
      dayStartHour: 6,
      packs: [{ from: '2026-07-01', size: 14, price: 440 }],
      animation: true,
      sound: false,
    },
    records: [],
  };
}

let state = defaultState();
let saveBlocked = false; // 読み込みに失敗したら true。以後は保存しない（記録を失わないため）
const listeners = [];

function showError(message) {
  let el = document.getElementById('app-error');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-error';
    el.setAttribute('role', 'alert');
    el.style.cssText =
      'position:sticky;top:0;z-index:10;padding:12px 16px;background:#B3261E;color:#fff;font-weight:bold;';
    document.body.prepend(el);
  }
  el.textContent = message;
}

// 保存データと読み込みファイルの共通の検査。問題があれば理由の文字列、なければ null。
export function validateData(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'JSON の最上位がオブジェクトではありません';
  if (d.app !== 'smoke-log') return 'app が "smoke-log" ではありません';
  if (d.version !== 1) return 'version が 1 ではありません';
  const s = d.settings;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'settings がありません';
  if (!Array.isArray(d.records)) return 'records が配列ではありません';
  const ids = new Set();
  for (const r of d.records) {
    if (!r || typeof r.id !== 'string' || !Number.isFinite(r.ts)) {
      return 'records に、文字列の id と数値の ts を持たない要素があります';
    }
    if (ids.has(r.id)) return `records の id が重複しています（${r.id}）`;
    ids.add(r.id);
  }
  if (s.monthlyLimit !== undefined &&
      !(Number.isFinite(s.monthlyLimit) && s.monthlyLimit >= 1 && s.monthlyLimit <= 999)) {
    return 'settings.monthlyLimit が 1〜999 の数値ではありません';
  }
  if (s.dayStartHour !== undefined &&
      !(Number.isInteger(s.dayStartHour) && s.dayStartHour >= 0 && s.dayStartHour <= 23)) {
    return 'settings.dayStartHour が 0〜23 の整数ではありません';
  }
  if (s.packs !== undefined) {
    if (!Array.isArray(s.packs)) return 'settings.packs が配列ではありません';
    for (const p of s.packs) {
      if (!p || typeof p.from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.from) ||
          !Number.isInteger(p.size) || p.size < 1 || !Number.isFinite(p.price) || p.price < 0) {
        return 'settings.packs に、from（YYYY-MM-DD）・size（1以上の整数）・price（0以上）がそろわない要素があります';
      }
    }
  }
  for (const key of ['animation', 'sound']) {
    if (s[key] !== undefined && typeof s[key] !== 'boolean') {
      return `settings.${key} が true / false ではありません`;
    }
  }
  return null;
}

function isValidShape(d) {
  return validateData(d) === null;
}

function normalize(d) {
  const def = defaultState().settings;
  const s = d.settings;
  const settings = {
    monthlyLimit: s.monthlyLimit ?? def.monthlyLimit,
    dayStartHour: s.dayStartHour ?? def.dayStartHour,
    packs: Array.isArray(s.packs) && s.packs.length ? s.packs : def.packs,
    animation: s.animation ?? def.animation,
    sound: s.sound ?? def.sound,
  };
  const records = d.records.map((r) => ({ id: r.id, ts: r.ts })).sort((a, b) => a.ts - b.ts);
  return { app: 'smoke-log', version: 1, settings, records };
}

function notify() {
  for (const cb of listeners) cb(state);
}

export function onChange(callback) {
  listeners.push(callback);
}

export function load() {
  let raw;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    saveBlocked = true;
    showError('保存領域を使えません。記録は保存されません。');
    state = defaultState();
    return state;
  }
  if (raw === null) {
    state = defaultState();
    save();
    return state;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isValidShape(parsed)) throw new Error('shape');
    state = normalize(parsed);
  } catch {
    saveBlocked = true;
    state = defaultState();
    showError('保存データを読み込めませんでした。保存データは上書きしていません。');
  }
  return state;
}

export function save() {
  if (saveBlocked) return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    showError('保存できませんでした。');
    return false;
  }
}

function commit() {
  save();
  notify();
}

export function addRecord(ts) {
  const record = { id: crypto.randomUUID(), ts };
  state.records.push(record);
  state.records.sort((a, b) => a.ts - b.ts);
  commit();
  return record;
}

export function removeRecord(id) {
  const i = state.records.findIndex((r) => r.id === id);
  if (i < 0) return false;
  state.records.splice(i, 1);
  commit();
  return true;
}

export function updateRecordTs(id, ts) {
  const r = state.records.find((x) => x.id === id);
  if (!r) return false;
  r.ts = ts;
  state.records.sort((a, b) => a.ts - b.ts);
  commit();
  return true;
}

// 設定を部分的に更新して保存し、onChange を通知する（settings の変更は必ずここを通す）。
export function updateSettings(partial) {
  state.settings = { ...state.settings, ...partial };
  commit();
}

export function replaceAll(data) {
  if (!isValidShape(data)) throw new Error('invalid data');
  state = normalize(data);
  saveBlocked = false; // 明示的な置き換えは壊れたデータからの復旧として許す
  commit();
}

export function clearAll() {
  state = defaultState();
  saveBlocked = false;
  commit();
}

load();
try {
  navigator.storage?.persist?.()?.catch?.(() => {});
} catch {
  // 失敗は無視
}

// デバッグ用（開発者ツールから確認する）
window.smokeLog = {
  get state() { return state; },
  addRecord, removeRecord, updateRecordTs,
};

// ---- ホーム画面の表示（T4） ----
const $ = (id) => document.getElementById(id);

export function render(now = Date.now()) {
  const { settings, records } = state;
  const hour = settings.dayStartHour;
  const today = dayKey(now, hour);
  const monthCount = countInMonth(records, today, hour);
  const rem = remaining(settings.monthlyLimit, monthCount);
  const target = todayTarget(settings.monthlyLimit, countBeforeDay(records, today, hour), today);
  const diff = paceDiff(monthCount, settings.monthlyLimit, today);
  const size = activePack(settings.packs, today).size;
  const pack = currentPack(monthCount, size);

  const remEl = $('home-remaining');
  remEl.textContent = rem < 0 ? '\u2212' + Math.abs(rem) : String(rem);
  remEl.classList.toggle('is-over', rem < 0);

  $('home-today').textContent =
    `今日 ${countOnDay(records, today, hour)}本 / 目安 ${formatTarget(target)}本`;

  const paceEl = $('home-pace');
  paceEl.textContent = formatPaceDiff(diff);
  paceEl.classList.toggle('is-over', diff > 0);

  const slots = $('home-slots');
  slots.style.gridTemplateColumns = `repeat(${Math.ceil(size / 2)}, 1fr)`;
  if (slots.children.length !== size) {
    slots.replaceChildren(...Array.from({ length: size }, () => {
      const d = document.createElement('div');
      d.className = 'slot';
      return d;
    }));
  }
  const filled = pack ? pack.nth : 0;
  Array.from(slots.children).forEach((el, i) => el.classList.toggle('filled', i < filled));
  $('home-pack').textContent = pack ? `${pack.pack}箱目の${pack.nth}本目` : 'まだ0本';

  const last = records.length ? records[records.length - 1].ts : null;
  const el = elapsedText(last, now);
  $('home-elapsed').textContent = el === null ? 'まだ記録がありません' : `前回から ${el}`;
}

onChange(() => render());
render();
setInterval(() => render(), 60000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') render();
});

// ---- 1本記録と取り消し（T5） ----
const UNDO_MS = 5000;
let undoTimer = null;
let undoEl = null;

function hideUndo() {
  clearTimeout(undoTimer);
  undoTimer = null;
  if (undoEl) undoEl.hidden = true;
}

function showUndo(id) {
  if (!undoEl) {
    undoEl = document.createElement('div');
    undoEl.id = 'undo-toast';
    undoEl.className = 'undo-toast';
    undoEl.setAttribute('role', 'status');
    undoEl.setAttribute('aria-live', 'polite');
    const msg = document.createElement('span');
    msg.textContent = '1本記録しました';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'undo-button';
    btn.className = 'undo-button';
    btn.textContent = '取り消す';
    undoEl.append(msg, btn);
    $('home-record').prepend(undoEl);
  }
  // 取り消す対象は、いま表示している1件の id に固定する
  undoEl.querySelector('button').onclick = () => {
    removeRecord(id);
    hideUndo();
  };
  undoEl.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, UNDO_MS);
}

// 1本記録する。T10（?action=add）からも呼べるようにまとめてある。
export function recordOne(ts = Date.now()) {
  const record = addRecord(ts);
  try {
    // タップ以外（?action=add）で呼ぶと Chrome が警告を出すので、操作中だけ振動させる
    if (navigator.userActivation?.isActive ?? true) navigator.vibrate?.(30);
  } catch {
    // 振動できなくても記録には影響させない
  }
  showUndo(record.id);
  return record;
}

$('record-button').addEventListener('click', () => recordOne());

// 手元画面の演出で記録した1本。遠景に着いたときに、取り消しを改めて5秒出すために覚えておく。
let pendingUndoId = null;

// ---- ?action=add で開いたときの1本記録（T10） ----
// 先にアドレスから action を消し、そのあと記録する（記録後・置き換え前のリロードで二重記録しないため）。
const addedByAction = (function handleActionAdd() {
  const url = new URL(location.href);
  if (url.searchParams.get('action') !== 'add') return false;
  url.searchParams.delete('action');
  try {
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    return false; // 置き換えできないなら、リロードで二重記録になるので記録しない
  }
  showScreen('screen-home');
  if (saveBlocked) return false;
  pendingUndoId = recordOne().id;
  return true;
})();

// ---- 履歴画面（T6） ----
// 再描画は onChange とタブ表示時だけ（1分ごとのホーム更新とは分けて、編集中の行を消さない）。
let editingId = null;
let adding = false;

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label, className, onClick) {
  const b = el('button', 'hist-btn ' + className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function editRow(r) {
  const row = el('li', 'hist-row hist-editing');
  const input = el('input', 'hist-input');
  input.type = 'datetime-local';
  input.value = tsToJstInput(r.ts);
  input.setAttribute('aria-label', '記録の日時（日本時間）');
  const err = el('div', 'hist-error');
  err.setAttribute('role', 'alert');
  err.hidden = true;
  const actions = el('div', 'hist-actions');
  actions.append(
    button('保存', 'hist-btn-primary', () => {
      const ts = jstInputToTs(input.value);
      if (!Number.isFinite(ts)) {
        err.textContent = '日時を入力してください。';
        err.hidden = false;
      } else if (ts > Date.now()) {
        err.textContent = '未来の時刻にはできません。';
        err.hidden = false;
      } else {
        editingId = null;
        updateRecordTs(r.id, ts);
      }
    }),
    button('削除', 'hist-btn-danger', () => {
      if (confirm('この記録を削除しますか？')) {
        editingId = null;
        removeRecord(r.id);
      }
    }),
    button('やめる', '', () => {
      editingId = null;
      renderHistory();
    }),
  );
  row.append(input, err, actions);
  return row;
}

export function renderHistory() {
  const { settings, records } = state;
  const hour = settings.dayStartHour;
  const groups = new Map();
  for (const r of records) {
    const k = dayKey(r.ts, hour);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const keys = [...groups.keys()].sort().reverse();
  const list = $('hist-list');
  if (!keys.length) {
    list.replaceChildren(el('p', 'hist-empty', 'まだ記録がありません'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const k of keys) {
    const rs = groups.get(k); // 時刻の古い順
    const section = el('section', 'hist-day');
    const h = el('h2', 'hist-day-head');
    h.append(el('span', null, formatDayLabel(k)), el('span', 'hist-count', `${rs.length}本`));
    const ul = el('ul', 'hist-rows');
    for (const r of rs) {
      if (r.id === editingId) {
        ul.append(editRow(r));
        continue;
      }
      const li = el('li', 'hist-row');
      const b = el('button', 'hist-row-btn');
      b.type = 'button';
      b.setAttribute('aria-label', `${formatTime(r.ts)} の記録を修正`);
      b.append(el('span', 'hist-time', formatTime(r.ts)));
      if (tsToJstInput(r.ts).slice(0, 10) !== k) b.append(el('span', 'hist-next', '翌'));
      b.addEventListener('click', () => {
        editingId = r.id;
        renderHistory();
      });
      li.append(b);
      ul.append(li);
    }
    section.append(h, ul);
    frag.append(section);
  }
  list.replaceChildren(frag);
}

function setAdding(on) {
  adding = on;
  $('hist-add-form').hidden = !on;
  $('hist-add-open').hidden = on;
  $('hist-add-error').hidden = true;
  if (on) $('hist-add-input').value = tsToJstInput(Date.now());
}

$('hist-add-open').addEventListener('click', () => setAdding(true));
$('hist-add-cancel').addEventListener('click', () => setAdding(false));
$('hist-add-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const ts = jstInputToTs($('hist-add-input').value);
  const err = $('hist-add-error');
  if (!Number.isFinite(ts)) {
    err.textContent = '日時を入力してください。';
    err.hidden = false;
    return;
  }
  if (ts > Date.now()) {
    err.textContent = '未来の時刻は追加できません。';
    err.hidden = false;
    return;
  }
  addRecord(ts);
  setAdding(false);
});

onChange(() => renderHistory());
renderHistory();

// ---- 設定画面（T7） ----
const hourSelect = $('set-hour');
for (let h = 0; h < 24; h++) {
  const o = document.createElement('option');
  o.value = String(h);
  o.textContent = `${h}:00`;
  hourSelect.append(o);
}

const SET_FIELDS = [
  { id: 'set-limit', label: '月の上限', min: 1, max: 999 },
  { id: 'set-size', label: '1箱の本数', min: 1, max: 50 },
  { id: 'set-price', label: '1箱の価格', min: 0, max: 99999 },
];

function hideSaved() {
  $('set-saved').hidden = true;
}

function clearSettingsErrors() {
  for (const f of SET_FIELDS) {
    $(f.id + '-err').hidden = true;
    $(f.id).removeAttribute('aria-invalid');
  }
}

// フォームを現在の設定で埋め直す（設定タブを開くたびに呼ぶ）。
function fillSettings() {
  const { settings } = state;
  const pack = activePack(settings.packs, dayKey(Date.now(), settings.dayStartHour));
  $('set-limit').value = String(settings.monthlyLimit);
  $('set-size').value = String(pack.size);
  $('set-price').value = String(pack.price);
  hourSelect.value = String(settings.dayStartHour);
  $('set-animation').checked = settings.animation;
  $('set-sound').checked = settings.sound;
  clearSettingsErrors();
  hideSaved();
}

function parseIntField(text, min, max) {
  const t = text.trim().replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 48));
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

$('set-form').addEventListener('submit', (e) => {
  e.preventDefault();
  clearSettingsErrors();
  hideSaved();
  const v = {};
  let ok = true;
  for (const f of SET_FIELDS) {
    const n = parseIntField($(f.id).value, f.min, f.max);
    if (n === null) {
      ok = false;
      const err = $(f.id + '-err');
      err.textContent = `${f.label}は${f.min}〜${f.max}の整数で入力してください。`;
      err.hidden = false;
      $(f.id).setAttribute('aria-invalid', 'true');
    }
    v[f.id] = n;
  }
  if (!ok) {
    document.querySelector('#set-form [aria-invalid="true"]')?.focus();
    return;
  }

  const { settings } = state;
  // 「今日の記録日付」は変更前の区切り時刻で計算する
  const today = dayKey(Date.now(), settings.dayStartHour);
  const cur = activePack(settings.packs, today);
  const size = v['set-size'];
  const price = v['set-price'];
  let packs = settings.packs;
  if (size !== cur.size || price !== cur.price) {
    packs = settings.packs.filter((p) => p.from !== today);
    packs.push({ from: today, size, price });
    packs.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  }
  updateSettings({
    monthlyLimit: v['set-limit'],
    dayStartHour: Number(hourSelect.value),
    packs,
    animation: $('set-animation').checked,
    sound: $('set-sound').checked,
  });
  $('set-saved').hidden = false;
});

for (const id of ['set-limit', 'set-size', 'set-price', 'set-hour', 'set-animation', 'set-sound']) {
  $(id).addEventListener('input', hideSaved);
}

// ---- 書き出し・読み込み・全消去（T8） ----
const dataBox = $('set-data');
dataBox.className = 'data-box';
dataBox.innerHTML = `
  <h2 class="data-head">データ</h2>
  <div class="data-actions">
    <button type="button" id="data-export" class="hist-btn">書き出す</button>
    <label for="data-import" class="hist-btn data-file-label">読み込む</label>
    <input type="file" id="data-import" class="data-file">
  </div>
  <div id="data-msg" class="data-msg" role="status" aria-live="polite" hidden></div>
  <div class="data-actions">
    <button type="button" id="data-clear" class="hist-btn hist-btn-danger">全データを消去</button>
  </div>`;

function dataMessage(text, isError) {
  const m = $('data-msg');
  m.textContent = text;
  m.classList.toggle('is-error', Boolean(isError));
  m.hidden = false;
}

function exportJson() {
  let text = null;
  if (saveBlocked) {
    // 画面の state は既定値なので、読めるなら localStorage の生データを書き出す
    try {
      text = localStorage.getItem(STORAGE_KEY);
    } catch {
      text = null;
    }
  }
  if (text === null) text = JSON.stringify(state, null, 2);
  const name = `smoke-log-${tsToJstInput(Date.now()).slice(0, 10).replaceAll('-', '')}.json`;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  dataMessage(`${name} を書き出しました`, false);
}

$('data-export').addEventListener('click', exportJson);

$('data-import').addEventListener('change', async (e) => {
  const input = e.target;
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      dataMessage('このファイルは読み込めません（JSON として読めません）', true);
      return;
    }
    const problem = validateData(data);
    if (problem) {
      dataMessage(`このファイルは読み込めません（${problem}）`, true);
      return;
    }
    const n = data.records.length;
    if (!confirm(`いまの記録 ${state.records.length}件を、ファイルの ${n}件で置き換えます。よろしいですか？`)) {
      return;
    }
    replaceAll(data);
    fillSettings();
    dataMessage(`読み込みました（${n}件）`, false);
  } finally {
    input.value = ''; // 同じファイルを続けて選べるように
  }
});

$('data-clear').addEventListener('click', () => {
  if (!confirm('すべての記録と設定を消去します。よろしいですか？')) return;
  if (!confirm('本当に消去しますか？元に戻せません。')) return;
  clearAll();
  fillSettings();
  dataMessage('消去しました', false);
});

// ---- 起動演出（T13：画面遷移。遠景は scene.js、手元は hand3d.js / hand.js） ----
const IGNITE_MS = 1500;       // タップから遠景へ切り替えるまで
const SHORT_START_MS = 500;   // ?action=add：着火した瞬間から見せる
const SHORT_MS = 600;         // ?action=add：見せる長さ
const FADE_MS = 200;
const FADE_MS_3D = 700;      // 3D：煙が晴れるように
const FRAME_MS = 100;         // 約10fps
const RESUME_MS = 60000;

const handEl = $('hand');
const sceneWrap = $('scene-wrap');
const canvases = {
  hand: { el: $('hand-canvas'), parent: handEl, w: 0, h: 0 },
  scene: { el: $('scene'), parent: sceneWrap, w: 0, h: 0 },
};
const hand = { shown: false, phase: 'idle', startedAt: 0, offset: 0, duration: 0, token: 0 };
let hand3d = null;        // 3D の手元画面（T14c）。使えなければ null のまま 2D（hand.js）で描く
let hand3dTried = false;
let hand3dReady = null;   // tryHand3D の完了待ち
let hand3dFailed = false; // 3D が使えないと分かった（WebGL なし・import 失敗・コンテキスト喪失）
let hand3dStart = 0;      // 3D の読み込みを始めた時刻
let hand3dLate = null;    // 準備が1500ms より遅れて出来た 3D（一服の途中でなければ取り入れる）
const HAND3D_WAIT_MS = 1500; // 3D の準備を待つ上限。これを過ぎたら 2D で描く
let timeline = null;      // 3D のときの時間割（hand3d.js の TIMELINE）
let leaveTimer = 0;
let closeSoundTimer = 0;
let frameNo = 0;
let lastDraw = 0;
let rafId = 0;
let hiddenAt = null;
let animOn = false;
let audioCtx = null;

// 手元画面：CSS ピクセルで描き、端末の画素密度（最大3）の解像度の canvas を使う
function layoutHandCanvas(c) {
  const cw = c.parent.clientWidth;
  const ch = c.parent.clientHeight;
  if (!cw || !ch) return;
  if (hand3d) {
    c.w = cw;
    c.h = ch;
    hand3d.resize(cw, ch);
    return;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  c.w = cw;
  c.h = ch;
  c.dpr = dpr;
  c.el.width = Math.round(cw * dpr);
  c.el.height = Math.round(ch * dpr);
  c.el.style.width = `${cw}px`;
  c.el.style.height = `${ch}px`;
}

function layoutCanvas(c) {
  if (c === canvases.hand) {
    layoutHandCanvas(c);
    return;
  }
  const cw = c.parent.clientWidth;
  const ch = c.parent.clientHeight;
  if (!cw || !ch) return;
  // 遠景のドット絵：1ドット＝2 CSS px を基本にする（T15b。横 180〜200 ドット前後）
  const scale = Math.max(2, Math.floor(Math.min(cw / 180, ch / 300)));
  const w = Math.ceil(cw / scale);
  const h = Math.ceil(ch / scale);
  c.w = w;
  c.h = h;
  c.el.width = w;
  c.el.height = h;
  c.el.style.width = `${w * scale}px`;
  c.el.style.height = `${h * scale}px`;
}

function sceneVisible() {
  return animOn && !$('screen-home').hidden;
}

function currentLeft() {
  const { settings, records } = state;
  const hour = settings.dayStartHour;
  const today = dayKey(Date.now(), hour);
  const size = activePack(settings.packs, today).size;
  return { left: packLeft(countInMonth(records, today, hour), size), size };
}

function drawAll(now) {
  frameNo++;
  if (hand.shown) {
    const c = canvases.hand;
    if (!c.w) layoutCanvas(c);
    if (c.w) {
      const { left, size } = currentLeft();
      const t = hand.phase === 'igniting' ? hand.offset + (now - hand.startedAt) : null;
      if (hand3d) {
        hand3d.render({ t, phase: hand.phase, left, size, time: now });
      } else if (hand3dPending()) {
        // 3D の準備中は 2D を描かず、暗い背景だけ見せる
        if (c.drawn) {
          c.el.getContext('2d').clearRect(0, 0, c.el.width, c.el.height);
          c.drawn = false;
        }
      } else {
        c.drawn = true;
        const g = c.el.getContext('2d');
        g.setTransform(c.dpr, 0, 0, c.dpr, 0, 0);
        drawHand(g, c.w, c.h, { t, phase: hand.phase, left, size, time: now });
      }
    }
  } else if (sceneVisible()) {
    const c = canvases.scene;
    if (!c.w) layoutCanvas(c);
    if (c.w) {
      const last = state.records.length ? state.records[state.records.length - 1].ts : null;
      const since = last === null ? null : Date.now() - last;
      const smoke = since !== null && since >= 0 && since < 540000 ? since : null;
      drawScene(c.el.getContext('2d'), c.w, c.h, { band: timeBand(new Date().getHours()), frame: frameNo, smoke });
    }
  }
}

function loop(now) {
  rafId = 0;
  if (document.visibilityState !== 'visible' || !(hand.shown || sceneVisible())) return;
  if (hand.shown || now - lastDraw >= FRAME_MS) {
    lastDraw = now;
    drawAll(performance.now());
  }
  rafId = requestAnimationFrame(loop);
}

function ensureLoop() {
  if (rafId || document.visibilityState !== 'visible' || !(hand.shown || sceneVisible())) return;
  lastDraw = 0;
  rafId = requestAnimationFrame(loop);
}

function relayout() {
  canvases.hand.w = 0;
  canvases.scene.w = 0;
  drawAll(performance.now());
}

// 3D の準備中か（まだ失敗とも完了とも分からず、待つ上限の1500ms 以内）
function hand3dPending() {
  return !hand3d && !hand3dFailed && hand3dReady !== null && performance.now() - hand3dStart < HAND3D_WAIT_MS;
}

// 3D を試す。できたら 3D の canvas を #hand に入れて 2D の canvas を隠す。失敗したら 2D のまま
function tryHand3D() {
  if (!hand3dReady) {
    hand3dTried = true;
    hand3dStart = performance.now();
    hand3dReady = loadHand3D();
  }
  return hand3dReady;
}

async function loadHand3D() {
  let h3 = null;
  try {
    const mod = await import('./hand3d.js');
    h3 = await mod.createHand3D(handEl);
    h3.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (hand3d !== h3) return;
      hand3d = null;
      hand3dFailed = true;
      timeline = null;
      h3.canvas.remove();
      canvases.hand.el.style.display = '';
      canvases.hand.w = 0;
      drawAll(performance.now());
    });
    h3.canvas.style.display = 'block';
    h3.canvas.style.position = 'absolute';
    h3.canvas.style.left = '0';
    h3.canvas.style.top = '0';
    h3.canvas.style.opacity = '0';
    canvases.hand.el.after(h3.canvas);
    if (performance.now() - hand3dStart < HAND3D_WAIT_MS || hand.phase !== 'igniting') {
      adoptHand3D(h3, mod.TIMELINE);
    } else {
      hand3dLate = { h3, tl: mod.TIMELINE }; // 2D の演出の途中。次に手元画面を開くときに使う
    }
  } catch {
    if (h3) { try { h3.dispose(); } catch { /* 無視 */ } }
    hand3d = null;
    hand3dFailed = true;
    timeline = null;
    drawAll(performance.now());
  }
}

// できた 3D を使い始める。canvas は暗い背景から 250ms でフェードインさせる
function adoptHand3D(h3, tl) {
  hand3dLate = null;
  canvases.hand.el.style.display = 'none';
  hand3d = h3;
  timeline = tl;
  canvases.hand.w = 0;
  drawAll(performance.now());
  ensureLoop();
  void h3.canvas.offsetWidth;
  h3.canvas.style.transition = 'opacity 250ms ease-out';
  h3.canvas.style.opacity = '1';
}

function showHand(phase, offset = 0, duration = 0) {
  tryHand3D();
  if (hand3dLate && phase !== 'igniting') adoptHand3D(hand3dLate.h3, hand3dLate.tl);
  hand.token++;
  hand.shown = true;
  hand.phase = phase;
  hand.offset = offset;
  hand.duration = duration;
  hand.startedAt = performance.now();
  handEl.classList.remove('is-fading');
  handEl.hidden = false;
  if (!canvases.hand.w) layoutCanvas(canvases.hand);
  if (phase === 'idle') hideUndo();
  drawAll(performance.now());
  ensureLoop();
}

function leaveHand(fade) {
  const token = ++hand.token;
  clearTimeout(leaveTimer);
  clearTimeout(closeSoundTimer);
  const fadeMs = hand3d && timeline ? FADE_MS_3D : FADE_MS;
  const done = () => {
    if (token !== hand.token) return;
    hand.shown = false;
    hand.phase = 'idle';
    handEl.hidden = true;
    handEl.classList.remove('is-fading');
    handEl.style.transitionDuration = '';
    showScreen('screen-home');
    // 演出で記録した1本の取り消しは、遠景に着いてから5秒間出す（SPEC「起動演出」4）
    if (pendingUndoId && state.records.some((r) => r.id === pendingUndoId)) showUndo(pendingUndoId);
    pendingUndoId = null;
    drawAll(performance.now());
    ensureLoop();
  };
  showScreen('screen-home');
  if (fade) {
    handEl.style.transitionDuration = `${fadeMs}ms`;
    handEl.classList.add('is-fading');
    setTimeout(done, fadeMs);
  } else {
    done();
  }
}

// 遠景へ移るタイマーを、いまの演出位置（hand.offset + 経過）から組み直す
function scheduleLeave(fade) {
  clearTimeout(leaveTimer);
  const token = hand.token;
  const remain = hand.duration - (hand.offset + (performance.now() - hand.startedAt));
  leaveTimer = setTimeout(() => {
    if (token === hand.token) leaveHand(fade);
  }, Math.max(0, remain));
}

function startIgniting(offset, duration, fade) {
  showHand('igniting', offset, duration);
  hand.fade = fade;
  scheduleLeave(fade);
}

function playIgniteSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    audioCtx.resume?.();
    const noise = (start, dur, gain, decay, freq) => {
      const n = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
      const buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = freq;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(gain, start);
      if (decay) g.gain.exponentialRampToValueAtTime(0.001, start + dur);
      src.connect(filter).connect(g).connect(audioCtx.destination);
      src.start(start);
    };
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator(); // 蓋を開く金属音
    osc.type = 'square';
    osc.frequency.value = 2400;
    const og = audioCtx.createGain();
    og.gain.setValueAtTime(0.08, t0);
    og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.02);
    osc.connect(og).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.03);
    noise(t0 + 0.3, 0.15, 0.25, true, 1500); // 着火のシュッ
  } catch {
    // 音が出せなくても記録には影響させない
  }
}

// 蓋を閉じる「パチン」（短い金属音）
function playCloseSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = audioCtx || new AC();
    audioCtx.resume?.();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(3200, t0);
    osc.frequency.exponentialRampToValueAtTime(1800, t0 + 0.03);
    const og = audioCtx.createGain();
    og.gain.setValueAtTime(0.09, t0);
    og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.04);
    osc.connect(og).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.05);
  } catch {
    // 音が出せなくても記録には影響させない
  }
}

function handTap() {
  if (!hand.shown) return;
  if (hand.phase === 'igniting') {
    // 3D の一服の途中でタップしたら、吐く煙まで飛ばす（二重記録はしない）
    if (!hand3d || !timeline) return;
    const t = hand.offset + (performance.now() - hand.startedAt);
    if (t >= timeline.skipTo) return;
    hand.offset = timeline.skipTo;
    hand.startedAt = performance.now();
    clearTimeout(closeSoundTimer);
    scheduleLeave(hand.fade);
    return;
  }
  if (hand.phase !== 'idle') return;
  if (state.settings.sound) playIgniteSound();
  pendingUndoId = recordOne().id; // 記録はタップの瞬間に行う
  if (hand3dPending()) {
    // 3D の準備中：準備ができるのを（最大 1500ms）待ってから、一服を t=0 から流す。待つ間の 'wait' はタップを受けない
    showHand('wait');
    whenHand3DSettled(() => beginIgnite(0));
    return;
  }
  beginIgnite(0);
}

// 3D の準備ができる／だめと分かる／待つ上限に来る、のどれか早いほうで一度だけ cb を呼ぶ（演出が替わっていたら呼ばない）
function whenHand3DSettled(cb) {
  const token = hand.token;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (token !== hand.token || hand.phase !== 'wait') return;
    cb();
  };
  tryHand3D().then(go, go);
  setTimeout(go, Math.max(0, HAND3D_WAIT_MS - (performance.now() - hand3dStart)));
}

function beginIgnite(offset) {
  const long = !!(hand3d && timeline);
  if (long && state.settings.sound) {
    clearTimeout(closeSoundTimer);
    closeSoundTimer = setTimeout(playCloseSound, 3500);
  }
  startIgniting(long ? offset : 0, long ? timeline.total : IGNITE_MS, true);
}

let press = null;
handEl.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  press = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
handEl.addEventListener('pointercancel', () => { press = null; });
handEl.addEventListener('pointerup', (e) => {
  if (!press || press.id !== e.pointerId) return;
  const dx = e.clientX - press.x;
  const dy = e.clientY - press.y;
  press = null;
  if (!hand.shown) return;
  if (hand.phase === 'igniting') {
    if (Math.abs(dx) < 30 && Math.abs(dy) < 30) handTap(); // 一服の途中：吐く煙へ飛ばす（3D のみ）
    return;
  }
  if (hand.phase !== 'idle') return;
  if (dy >= 60 && dy > Math.abs(dx)) {
    leaveHand(false); // 記録せずに遠景へ
  } else if (Math.abs(dx) < 30 && Math.abs(dy) < 30) {
    handTap();
  }
});
handEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    handTap();
  }
});

$('lighter').addEventListener('click', () => showHand('idle'));

function applyAnimation() {
  const on = state.settings.animation;
  if (on === animOn) return;
  animOn = on;
  document.body.classList.toggle('anim-on', on);
  if (!on) {
    hand.token++;
    hand.shown = false;
    handEl.hidden = true;
    handEl.classList.remove('is-fading');
  } else {
    canvases.scene.w = 0;
  }
  drawAll(performance.now());
  ensureLoop();
}

onChange(applyAnimation);

for (const tab of tabs) tab.addEventListener('click', () => { drawAll(performance.now()); ensureLoop(); });

window.addEventListener('resize', relayout);
window.addEventListener('orientationchange', relayout);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    return;
  }
  const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
  hiddenAt = null;
  if (animOn && away >= RESUME_MS && !$('screen-home').hidden && !hand.shown) showHand('idle');
  ensureLoop();
});

// 起動
animOn = state.settings.animation;
document.body.classList.toggle('anim-on', animOn);
if (animOn) {
  tryHand3D(); // 3D の読み込みは、手元画面を出すより前に始める
  if (addedByAction) {
    // 3D が使えるか分かってから、短縮版の長さを決める（待つ間はタップを受けない 'wait'）
    showHand('wait');
    whenHand3DSettled(() => {
      if (hand3d && timeline) startIgniting(timeline.shortStart, timeline.total, true);
      else startIgniting(SHORT_START_MS, SHORT_MS, true);
    });
  } else {
    showHand('idle');
  }
}
ensureLoop();
