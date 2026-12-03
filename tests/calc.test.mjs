import test from "node:test";
import assert from "node:assert/strict";
import {
  dayKey, monthInfo, countInMonth, countOnDay, countBeforeDay, remaining,
  todayTarget, formatTarget, paceDiff, formatPaceDiff, currentPack, activePack,
  elapsedText, formatTime, jstInputToTs, tsToJstInput, formatDayLabel, timeBand, packLeft,
} from "../calc.js";

// 日本時間の年月日時分から ts を作る（JST − 9時間）
const jst = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);
const recs = (...tss) => tss.map((ts, i) => ({ id: String(i), ts }));

test("dayKey: 区切り6:00で5時は前日、6時は当日", () => {
  assert.equal(dayKey(jst(2026, 12, 2, 5, 0), 6), "2026-12-01");
  assert.equal(dayKey(jst(2026, 12, 2, 5, 59), 6), "2026-12-01");
  assert.equal(dayKey(jst(2026, 12, 2, 6, 0), 6), "2026-12-02");
  assert.equal(dayKey(jst(2026, 12, 2, 0, 0), 0), "2026-12-02");
});

test("dayKey: 12月1日05:59 JST は11月", () => {
  assert.equal(dayKey(jst(2026, 12, 1, 5, 59), 6), "2026-11-30");
  assert.equal(dayKey(jst(2026, 12, 1, 6, 0), 6), "2026-12-01");
});

test("monthInfo", () => {
  assert.deepEqual(monthInfo("2026-12-01"), { month: "2026-12", days: 31, day: 1 });
  assert.deepEqual(monthInfo("2026-11-30"), { month: "2026-11", days: 30, day: 30 });
  assert.equal(monthInfo("2027-02-10").days, 28);
  assert.equal(monthInfo("2028-02-10").days, 29);
});

test("月替わりで今月0本・残り140に戻る", () => {
  const r = recs(jst(2026, 11, 20, 12), jst(2026, 11, 30, 23), jst(2026, 12, 1, 5, 59));
  assert.equal(countInMonth(r, "2026-11-30", 6), 3);
  assert.equal(remaining(140, countInMonth(r, "2026-11-30", 6)), 137);
  assert.equal(countInMonth(r, "2026-12-01", 6), 0);
  assert.equal(remaining(140, countInMonth(r, "2026-12-01", 6)), 140);
});

test("countOnDay / countBeforeDay", () => {
  const r = recs(
    jst(2026, 12, 1, 7), jst(2026, 12, 2, 5), // 12/1 に入る
    jst(2026, 12, 2, 6), jst(2026, 12, 2, 20), // 12/2
    jst(2026, 12, 3, 8),
  );
  assert.equal(countOnDay(r, "2026-12-01", 6), 2);
  assert.equal(countOnDay(r, "2026-12-02", 6), 2);
  assert.equal(countBeforeDay(r, "2026-12-02", 6), 2);
  assert.equal(countBeforeDay(r, "2026-12-01", 6), 0);
});

test("todayTarget: 12月初日は 140÷31 ≒ 4.5", () => {
  assert.equal(todayTarget(140, 0, "2026-12-01"), 4.5);
  assert.equal(formatTarget(4.5), "4.5");
});

test("todayTarget: 2月（28日）の月初は 5.0、30日の月は 4.7", () => {
  assert.equal(todayTarget(140, 0, "2027-02-01"), 5);
  assert.equal(formatTarget(todayTarget(140, 0, "2027-02-01")), "5.0");
  assert.equal(todayTarget(140, 0, "2026-11-01"), 4.7);
});

test("todayTarget: 吸いすぎた翌日は下がり、0 が下限", () => {
  assert.equal(todayTarget(140, 10, "2026-12-02"), 4.3); // 130/30
  assert.equal(todayTarget(140, 150, "2026-12-10"), 0);
  assert.equal(formatTarget(0), "0.0");
});

test("currentPack: 15本目は2箱目の1本目、14本目は1箱目の14本目、0本はnull", () => {
  assert.deepEqual(currentPack(15, 14), { pack: 2, nth: 1 });
  assert.deepEqual(currentPack(14, 14), { pack: 1, nth: 14 });
  assert.deepEqual(currentPack(1, 14), { pack: 1, nth: 1 });
  assert.deepEqual(currentPack(28, 14), { pack: 2, nth: 14 });
  assert.equal(currentPack(0, 14), null);
});

test("paceDiff: 丸めと符号", () => {
  // 12/1: 理想 140×1/31 ≒ 4.516
  assert.equal(paceDiff(8, 140, "2026-12-01"), 3); // +3.48
  assert.equal(paceDiff(2, 140, "2026-12-01"), -3); // -2.52
  assert.equal(paceDiff(5, 140, "2026-12-01"), 0); // +0.48
  // ちょうど ±2.5（上限5・30日の月の15日目、理想 2.5）は絶対値で切り上げ
  assert.equal(paceDiff(5, 5, "2026-11-15"), 3);
  assert.equal(paceDiff(0, 5, "2026-11-15"), -3);
  assert.equal(paceDiff(1, 5, "2026-11-15"), -2); // -1.5 → -2
  // -0 にならない
  assert.ok(Object.is(paceDiff(0, 1, "2026-11-01"), 0));
  assert.ok(Object.is(paceDiff(0, 9, "2026-11-01"), 0)); // -0.3 → -0 を 0 にする
  assert.equal(paceDiff(4, 140, "2026-12-01"), -1); // -0.52
});

test("formatPaceDiff", () => {
  assert.equal(formatPaceDiff(3), "+3");
  assert.equal(formatPaceDiff(-2), "−2");
  assert.equal(formatPaceDiff(0), "±0");
});

test("activePack", () => {
  const packs = [
    { from: "2026-07-01", size: 14, price: 440 },
    { from: "2027-01-10", size: 14, price: 480 },
  ];
  assert.equal(activePack(packs, "2026-12-31").price, 440);
  assert.equal(activePack(packs, "2027-01-10").price, 480);
  assert.equal(activePack(packs, "2027-03-01").price, 480);
  assert.equal(activePack(packs, "2026-01-01").price, 440); // 該当なしは最古
  assert.equal(activePack([packs[1], packs[0]], "2026-08-01").price, 440); // 順不同
});

test("elapsedText", () => {
  const now = jst(2026, 12, 1, 12, 0);
  const min = 60000;
  assert.equal(elapsedText(now - 12 * min, now), "12分");
  assert.equal(elapsedText(now, now), "0分");
  assert.equal(elapsedText(now - 59 * min, now), "59分");
  assert.equal(elapsedText(now - 60 * min, now), "1時間0分");
  assert.equal(elapsedText(now - 83 * min, now), "1時間23分");
  assert.equal(elapsedText(now - (26 * 60 + 5) * min, now), "26時間5分");
  assert.equal(elapsedText(now + 5 * min, now), "0分");
  assert.equal(elapsedText(null, now), null);
  assert.equal(elapsedText(undefined, now), null);
});

test("formatTime は日本時間", () => {
  assert.equal(formatTime(jst(2026, 12, 1, 5, 7)), "05:07");
  assert.equal(formatTime(jst(2026, 12, 1, 23, 59)), "23:59");
  assert.equal(formatTime(Date.UTC(2026, 11, 1, 0, 0)), "09:00");
});

test("jstInputToTs / tsToJstInput", () => {
  assert.equal(jstInputToTs("2026-12-01T05:00"), jst(2026, 12, 1, 5, 0));
  assert.equal(tsToJstInput(jst(2026, 12, 1, 5, 0)), "2026-12-01T05:00");
  const ts = jst(2027, 1, 1, 0, 30);
  assert.equal(jstInputToTs(tsToJstInput(ts)), ts);
  assert.ok(Number.isNaN(jstInputToTs("abc")));
});

test("formatDayLabel", () => {
  assert.equal(formatDayLabel("2026-12-01"), "12月1日（火）");
  assert.equal(formatDayLabel("2026-12-06"), "12月6日（日）");
  assert.equal(formatDayLabel("2027-02-28"), "2月28日（日）");
});

test("timeBand: 11の時間帯の境目", () => {
  const cases = [[3, "midnight"], [4, "dawn"], [5, "early"], [6, "early"], [7, "morning"], [8, "morning"],
    [9, "forenoon"], [10, "forenoon"], [11, "noon"], [12, "noon"], [13, "afternoon"], [15, "afternoon"],
    [16, "dusk"], [17, "sunset"], [18, "night"], [20, "night"], [21, "late"], [23, "late"], [0, "midnight"]];
  for (const [h, band] of cases) assert.equal(timeBand(h), band, String(h));
});

test("timeBand: 0〜23 のどの時刻も11の値のどれかになる", () => {
  const all = new Set(["dawn", "early", "morning", "forenoon", "noon", "afternoon", "dusk", "sunset", "night", "late", "midnight"]);
  const seen = new Set();
  for (let h = 0; h < 24; h++) { assert.ok(all.has(timeBand(h)), String(h)); seen.add(timeBand(h)); }
  assert.equal(seen.size, 11);
});

test("packLeft: 箱の残り", () => {
  assert.equal(packLeft(0, 14), 14);
  assert.equal(packLeft(1, 14), 13);
  assert.equal(packLeft(14, 14), 0);
  assert.equal(packLeft(15, 14), 13);
  assert.equal(packLeft(28, 14), 0);
});
