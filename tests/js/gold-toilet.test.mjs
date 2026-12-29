// Traveling gold toilet placement tests (no browser):  node --test tests/js/gold-toilet.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const P = await import(new URL('web/js/goldtoilet/placement.js', ROOT).href);
const RAW = readFileSync(new URL('web/js/goldtoilet/spots.json', ROOT), 'utf8');

function allWeeks(y0 = 2024, y1 = 2032) {
  const out = [];
  for (let y = y0; y <= y1; y++) for (let w = 1; w <= P.weeksInYear(y); w++) out.push({ year: y, week: w });
  return out;
}

test('ISO weeks: Monday rollover, week-numbering year at the year end', () => {
  assert.deepEqual(P.isoWeek(2026, 12, 26), { year: 2026, week: 52 });   // Saturday
  assert.deepEqual(P.isoWeek(2026, 12, 27), { year: 2026, week: 52 });   // Sunday: same week
  assert.deepEqual(P.isoWeek(2026, 12, 28), { year: 2026, week: 53 });   // Monday: next week
  assert.deepEqual(P.isoWeek(2027, 1, 3), { year: 2026, week: 53 });
  assert.deepEqual(P.isoWeek(2027, 1, 4), { year: 2027, week: 1 });
  assert.deepEqual(P.isoWeek(2021, 1, 1), { year: 2020, week: 53 });
  assert.equal(P.weekMonday({ year: 2026, week: 52 }), '2026-12-21');
  assert.deepEqual(P.parseWeekKey('2026-W53'), { year: 2026, week: 53 });
  assert.equal(P.parseWeekKey('2027-W53'), null);   // 2027 has 52 weeks
  assert.equal(P.parseWeekKey('2026-52'), null);
  assert.deepEqual(P.weekOverride('?toiletWeek=2027-W05&x=1'), { year: 2027, week: 5 });
  assert.deepEqual(P.weekOverride('#vehicle=car&toiletWeek=2026-W01'), { year: 2026, week: 1 });
  assert.equal(P.weekOverride('?toiletweek=2027-W05'), null);
  assert.equal(P.weekOverride('?date=2026-12-26'), null);
});

test('deterministic: same week -> same spot (every day of the week, every call); moves weekly', () => {
  for (const wk of allWeeks()) {
    const a = P.pickSpot(wk), b = P.pickSpot({ ...wk });
    assert.deepEqual(a, b);
    const mon = P.weekMonday(wk).split('-').map(Number);
    const t0 = Date.UTC(mon[0], mon[1] - 1, mon[2]);
    for (let d = 0; d < 7; d++) {
      const day = new Date(t0 + d * 86400000);
      const s = P.spotForDate(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
      assert.equal(s.key, a.key); assert.equal(s.lat, a.lat); assert.equal(s.lon, a.lon);
    }
  }
  // known value pins the seed: changing the hash or the spot list shows up here
  const now = P.spotForDate(2026, 12, 26);
  assert.equal(now.key, '2026-W52');
  assert.equal(now.hint, 'somewhere in downtown Front Royal');
  const weeks = allWeeks();
  let same = 0;
  for (let i = 1; i < weeks.length; i++) {
    const a = P.pickSpot(weeks[i - 1]), b = P.pickSpot(weeks[i]);
    if (a.lat === b.lat && a.lon === b.lon) same++;
  }
  assert.equal(same, 0, 'never the same spot two weeks running');
});

test('about 70 % of weeks in town, 30 % in the county; many different spots', () => {
  const weeks = allWeeks();
  const town = weeks.filter((w) => P.pickSpot(w).inTown).length / weeks.length;
  assert.ok(town > 0.64 && town < 0.76, `town share ${town}`);
  const distinct = new Set(weeks.map((w) => { const s = P.pickSpot(w); return `${s.lat},${s.lon}`; }));
  assert.ok(distinct.size > 150, `distinct spots ${distinct.size}`);
});

test('residential frontages are excluded: only public / commercial categories, no names or addresses shipped', () => {
  const S = P.SPOTS;
  const OK = new Set(['shop', 'food', 'church', 'school', 'public', 'park', 'lodging', 'business']);
  assert.ok(S.town.length > 50 && S.county.length > 30);
  for (const s of [...S.town, ...S.county]) {
    assert.ok(s.length === 5 || (s.length === 6 && Number.isInteger(s[5]) && s[5] > 1 && s[5] <= 10), `record ${s}`);
    assert.ok(OK.has(s[4]), `category ${s[4]}`);
    assert.ok(Number.isFinite(s[0]) && Number.isFinite(s[1]) && s[2] >= 0 && s[2] < 360);
    assert.ok(s[3] >= 0 && s[3] < S.areas.length);
  }
  assert.ok(!/house|residen|apartment|chalet|guest_house|"name"|addr|street/i.test(RAW.replace(S.note, '').replace(S.source, '')), 'no residential category, names or addresses in spots.json');
  // inside Warren County roughly, and town spots near Front Royal
  for (const s of S.town) assert.ok(Math.hypot(s[0] - 38.918, (s[1] + 78.19) * 0.78) < 0.06, `town spot ${s}`);
  for (const s of S.county) assert.ok(s[0] > 38.68 && s[0] < 39.07 && s[1] > -78.45 && s[1] < -77.98, `county spot ${s}`);
});

test('the hint never reveals the spot: general area only, no coordinates or numbers', () => {
  for (const wk of allWeeks()) {
    const s = P.pickSpot(wk);
    for (const text of [s.hint, s.area]) {
      assert.ok(!/\d/.test(text), `digits in hint "${text}"`);
      assert.ok(!text.includes(String(s.lat)) && !text.includes(String(s.lon)));
    }
    assert.ok(/^(somewhere in downtown Front Royal|somewhere on the (north|south|east|west) side of Front Royal|out in the county, near [A-Z][A-Za-z ]+)$/.test(s.hint), s.hint);
    assert.equal(s.inTown, !s.hint.startsWith('out in the county'));
  }
});

test('named real hosts are weighted: a few spots carry weight 6 and come up more often; still never twice running', { skip: !P.SPOTS.town.some((s) => s.length > 5) && 'public export: host weights are private' }, () => {
  const S = P.SPOTS, heavy = S.town.filter((s) => s.length === 6);
  assert.ok(heavy.length >= 3 && heavy.length <= 6, `weighted spots ${heavy.length}`);
  assert.ok(S.county.every((s) => s.length === 5), 'no weighted county spots');
  const weeks = allWeeks(2024, 2040).map((w) => P.pickSpot(w)).filter((s) => s.inTown);
  const pref = weeks.filter((s) => s.preferred).length / weeks.length;
  const total = S.town.reduce((t, s) => t + (s[5] || 1), 0), expect = heavy.reduce((t, s) => t + s[5], 0) / total;
  assert.ok(Math.abs(pref - expect) < 0.05 && pref > 4 * heavy.length / S.town.length, `preferred share ${pref} (expected ~${expect.toFixed(3)})`);
});

test('season: one 4-week stretch a year, a seeded start Monday inside March 1 - June 30 (estimated)', () => {
  assert.equal(P.SEASON.estimated, true);
  assert.equal(P.SEASON.weeks, 4);
  assert.deepEqual(P.windowFor(2021), { start: '2021-03-01', end: '2021-06-30' });   // March 1, 2021 was a Monday
  assert.deepEqual(P.windowFor(2022), { start: '2022-03-07', end: '2022-06-30' });
  const starts = new Set();
  for (let y = 2020; y <= 2080; y++) {
    const s = P.seasonFor(y), w = P.windowFor(y);
    const d0 = new Date(s.start + 'T00:00:00Z'), d1 = new Date(s.end + 'T00:00:00Z');
    assert.equal(d0.getUTCDay(), 1, `${y} starts on a Monday`);
    assert.equal(d1.getUTCDay(), 0, `${y} ends on a Sunday`);
    assert.equal((d1 - d0) / 86400000, 27, `${y}: 4 weeks`);
    assert.ok(s.start >= w.start && s.end <= w.end, `${y} ${s.start}..${s.end} inside ${w.start}..${w.end}`);
    assert.deepEqual(P.seasonFor(y), s, 'deterministic');
    starts.add(s.start.slice(5));
    // exactly 4 Monday moves out of storage, and 28 days out
    let mondays = 0, days = 0;
    for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 86400000) {
      const dt = new Date(t);
      if (P.inSeason(y, dt.getUTCMonth() + 1, dt.getUTCDate())) { days++; if (dt.getUTCDay() === 1) mondays++; }
    }
    assert.equal(mondays, 4, `${y} Monday moves`); assert.equal(days, 28, `${y} days out`);
  }
  assert.ok(starts.size > 8, `start Mondays vary by year (${starts.size} distinct)`);
  // known years (regression: the seeded pick must not drift)
  assert.deepEqual([2027, 2028].map((y) => P.seasonFor(y).start), ['2027-05-24', '2028-05-01']);
  assert.ok(!P.inSeason(2026, 12, 26) && !P.inSeason(2027, 7, 1) && !P.inSeason(2027, 3, 3));
  assert.ok(P.inSeason(2027, 5, 24) && P.inSeason(2027, 6, 20) && !P.inSeason(2027, 6, 21) && !P.inSeason(2027, 5, 23));
  assert.equal(P.nextSeasonStart(2026, 12, 26), '2027-05-24');
  assert.equal(P.nextSeasonStart(2027, 5, 30), '2027-05-24');
  assert.equal(P.nextSeasonStart(2027, 7, 1), '2028-05-01');
  // in-stretch weeks still move weekly on Mondays with the same spot all week
  const a = P.spotForDate(2027, 5, 24), b = P.spotForDate(2027, 5, 30), c = P.spotForDate(2027, 5, 31);
  assert.equal(a.key, b.key); assert.notEqual(a.key, c.key); assert.equal(a.monday, '2027-05-24');
});

test('forcing it out of storage: ?event=golden-throne or ?goldenThrone=1 only', () => {
  assert.equal(P.forceOverride('?event=golden-throne'), true);
  assert.equal(P.forceOverride('?paused=1&goldenThrone=1'), true);
  assert.equal(P.forceOverride('#x=1&event=golden-throne'), true);
  assert.equal(P.forceOverride('?event=golden-thrones'), false);
  assert.equal(P.forceOverride('?event=camping-for-hunger'), false);
  assert.equal(P.forceOverride('?goldenThrone=0'), false);
});

test('notice: taped to the host window about one week in four (deterministic per week)', () => {
  const weeks = allWeeks(2024, 2040);
  const share = weeks.filter((w) => P.pickSpot(w).window).length / weeks.length;
  assert.ok(share > 0.2 && share < 0.3, `window share ${share}`);
  for (const w of weeks.slice(0, 60)) assert.equal(P.pickSpot(w).window, P.pickSpot({ ...w }).window);
});
