// 計算ロジック（DOM・localStorage・Date.now() を使わない純粋な ES モジュール）。
// 日付は日本時間（UTC+9 固定）で決める。

const HOUR = 3600000;
const MINUTE = 60000;
const JST_OFFSET = 9 * HOUR;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const pad2 = (n) => String(n).padStart(2, "0");

/**
 * 記録の日付（日本時間、区切り時刻を引いた時点の日付）。
 * @param {number} ts ミリ秒の UNIX 時刻
 * @param {number} dayStartHour 日付の区切り時刻（0〜23）
 * @returns {string} "YYYY-MM-DD"
 */
export function dayKey(ts, dayStartHour) {
  return new Date(ts + JST_OFFSET - dayStartHour * HOUR).toISOString().slice(0, 10);
}

/**
 * 記録日付から月の情報を得る。
 * @param {string} todayKey "YYYY-MM-DD"
 * @returns {{month: string, days: number, day: number}} month は "YYYY-MM"
 */
export function monthInfo(todayKey) {
  const [y, m, d] = todayKey.split("-").map(Number);
  return {
    month: todayKey.slice(0, 7),
    days: new Date(Date.UTC(y, m, 0)).getUTCDate(),
    day: d,
  };
}

/**
 * 今月（todayKey の月）の本数。
 * @param {{id: string, ts: number}[]} records
 * @param {string} todayKey
 * @param {number} dayStartHour
 * @returns {number}
 */
export function countInMonth(records, todayKey, dayStartHour) {
  const month = todayKey.slice(0, 7);
  return records.filter((r) => dayKey(r.ts, dayStartHour).slice(0, 7) === month).length;
}

/**
 * ある記録日付の本数。
 * @param {{id: string, ts: number}[]} records
 * @param {string} key "YYYY-MM-DD"
 * @param {number} dayStartHour
 * @returns {number}
 */
export function countOnDay(records, key, dayStartHour) {
  return records.filter((r) => dayKey(r.ts, dayStartHour) === key).length;
}

/**
 * 今月のうち、今日より前（昨日まで）の本数。
 * @param {{id: string, ts: number}[]} records
 * @param {string} todayKey
 * @param {number} dayStartHour
 * @returns {number}
 */
export function countBeforeDay(records, todayKey, dayStartHour) {
  const month = todayKey.slice(0, 7);
  return records.filter((r) => {
    const k = dayKey(r.ts, dayStartHour);
    return k.slice(0, 7) === month && k < todayKey;
  }).length;
}

/**
 * 残り本数（上限を超えるとマイナス）。
 * @param {number} limit
 * @param {number} monthCount
 * @returns {number}
 */
export function remaining(limit, monthCount) {
  return limit - monthCount;
}

/**
 * 今日の目安（小数1桁、0 未満は 0）。
 * @param {number} limit 月の上限
 * @param {number} beforeCount 昨日までの今月本数
 * @param {string} todayKey
 * @returns {number}
 */
export function todayTarget(limit, beforeCount, todayKey) {
  const { days, day } = monthInfo(todayKey);
  const v = (limit - beforeCount) / (days - day + 1);
  return Math.max(0, Math.round(v * 10) / 10);
}

/**
 * 今日の目安の表示用文字列。
 * @param {number} target
 * @returns {string} 例 "4.5"
 */
export function formatTarget(target) {
  return target.toFixed(1);
}

/**
 * ペース差（今月本数 − 上限 × 今日までの日数 ÷ 月の日数）。符号対称に四捨五入。
 * @param {number} monthCount
 * @param {number} limit
 * @param {string} todayKey
 * @returns {number} 整数（-0 は 0）
 */
export function paceDiff(monthCount, limit, todayKey) {
  const { days, day } = monthInfo(todayKey);
  const x = monthCount - limit * (day / days);
  const r = Math.sign(x) * Math.round(Math.abs(x));
  return r === 0 ? 0 : r;
}

/**
 * ペース差の表示用文字列。
 * @param {number} diff
 * @returns {string} "+3" / "−2"（U+2212）/ "±0"
 */
export function formatPaceDiff(diff) {
  if (diff > 0) return "+" + diff;
  if (diff < 0) return "−" + Math.abs(diff);
  return "±0";
}

/**
 * 今の箱。0 本のときは null。
 * @param {number} monthCount
 * @param {number} packSize
 * @returns {{pack: number, nth: number} | null}
 */
export function currentPack(monthCount, packSize) {
  if (monthCount <= 0) return null;
  return {
    pack: Math.ceil(monthCount / packSize),
    nth: ((monthCount - 1) % packSize) + 1,
  };
}

/**
 * その記録日付で有効な packs の項目（from が dayKey 以前で最大のもの。なければ最も古いもの）。
 * @param {{from: string, size: number, price: number}[]} packs
 * @param {string} key "YYYY-MM-DD"
 * @returns {{from: string, size: number, price: number} | undefined}
 */
export function activePack(packs, key) {
  let best;
  let oldest;
  for (const p of packs) {
    if (!oldest || p.from < oldest.from) oldest = p;
    if (p.from <= key && (!best || p.from > best.from)) best = p;
  }
  return best || oldest;
}

/**
 * 前回からの経過時間。
 * @param {number | null | undefined} fromTs 前回の ts
 * @param {number} now 現在のミリ秒時刻
 * @returns {string | null} "12分" / "1時間23分" / "26時間5分"。記録なしは null
 */
export function elapsedText(fromTs, now) {
  if (fromTs == null) return null;
  const min = Math.max(0, Math.floor((now - fromTs) / MINUTE));
  if (min < 60) return min + "分";
  return Math.floor(min / 60) + "時間" + (min % 60) + "分";
}

/**
 * 日本時間の "HH:MM"。
 * @param {number} ts
 * @returns {string}
 */
export function formatTime(ts) {
  return new Date(ts + JST_OFFSET).toISOString().slice(11, 16);
}

/**
 * 日本時間の datetime-local 文字列を ts に変換する。
 * @param {string} str 例 "2026-12-01T05:00"
 * @returns {number} ミリ秒の UNIX 時刻。形式が不正なら NaN
 */
export function jstInputToTs(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(str);
  if (!m) return NaN;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - JST_OFFSET;
}

/**
 * ts を日本時間の datetime-local 文字列に変換する。
 * @param {number} ts
 * @returns {string} "YYYY-MM-DDTHH:MM"
 */
export function tsToJstInput(ts) {
  return new Date(ts + JST_OFFSET).toISOString().slice(0, 16);
}

/**
 * 日付の表示用ラベル。
 * @param {string} key "YYYY-MM-DD"
 * @returns {string} 例 "12月1日（火）"
 */
export function formatDayLabel(key) {
  const [y, m, d] = key.split("-").map(Number);
  const w = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日（${w}）`;
}

/**
 * 時刻の時間帯（遠景シーンの場面。SPEC「起動演出」の11の時間帯の表）。
 * @param {number} hour 0〜23 の整数（端末の現在時刻）
 * @returns {"dawn" | "early" | "morning" | "forenoon" | "noon" | "afternoon" | "dusk" | "sunset" | "night" | "late" | "midnight"}
 *   夜明け 4 / 早朝 5〜6 / 朝 7〜8 / 昼前 9〜10 / 昼 11〜12 / 昼過ぎ 13〜15 / 夕暮れ 16 / 日没 17 / 夜 18〜20 / 夜更け 21〜23 / 深夜 0〜3
 */
export function timeBand(hour) {
  if (hour === 4) return "dawn";
  if (hour >= 5 && hour <= 6) return "early";
  if (hour >= 7 && hour <= 8) return "morning";
  if (hour >= 9 && hour <= 10) return "forenoon";
  if (hour >= 11 && hour <= 12) return "noon";
  if (hour >= 13 && hour <= 15) return "afternoon";
  if (hour === 16) return "dusk";
  if (hour === 17) return "sunset";
  if (hour >= 18 && hour <= 20) return "night";
  if (hour >= 21 && hour <= 23) return "late";
  return "midnight";
}

/**
 * 今の箱の残り本数。今月 0 本のときは 1 箱ぶん丸ごと。
 * @param {number} monthCount 今月の本数
 * @param {number} packSize 1箱の本数
 * @returns {number} 0〜packSize
 */
export function packLeft(monthCount, packSize) {
  const p = currentPack(monthCount, packSize);
  return p ? packSize - p.nth : packSize;
}
