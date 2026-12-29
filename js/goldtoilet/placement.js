// Where the traveling gold toilet stands this week (pure logic: no three.js, no DOM, so node tests import it).
//
// A local charity fundraiser puts a gold-painted toilet in front of a place and moves it now and then; the sim moves
// its (generic) one every week, for one month-long stretch each spring (SEASON; outside it the throne is in storage). The spot is a pure function of the sim date's ISO week (weeks start on Monday, so it
// moves at the Monday rollover), seeded by ISO year and week: everyone sees the same spot on the same day. About 70 % of
// weeks it is in the Town of Front Royal, 30 % out in the county. Candidates (spots.json, build/gold_toilet.py) are
// public and commercial frontages only: shops, restaurants, churches, schools, public buildings, parks; never a home.
// The hint gives only the general area, never the spot or the host. A few spots carry a weight (6th field): hosts the
// real one visited (docs/GOLD-TOILET.md), picked more often; still deterministic, never twice in a row.
import SPOTS from './spots.json' with { type: 'json' };

export const TOWN_SHARE = 0.7;
export { SPOTS };

// ISO 8601 week of a calendar date: { year, week } (the year is the ISO week-numbering year)
export function isoWeek(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = t.getUTCDay() || 7;                  // Monday 1 .. Sunday 7
  t.setUTCDate(t.getUTCDate() + 4 - dow);          // the Thursday of this week decides the year
  const y0 = Date.UTC(t.getUTCFullYear(), 0, 1);
  return { year: t.getUTCFullYear(), week: Math.ceil(((t - y0) / 86400000 + 1) / 7) };
}

export const weekKey = ({ year, week }) => `${year}-W${String(week).padStart(2, '0')}`;

// 'YYYY-Www' -> { year, week } or null (weeks 1..53; 53 only in years that have it)
export function parseWeekKey(s) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const year = +m[1], week = +m[2];
  if (week < 1 || week > weeksInYear(year)) return null;
  return { year, week };
}
export function weeksInYear(year) { return isoWeek(year, 12, 28).week; }

// the Monday that starts an ISO week, as 'YYYY-MM-DD'
export function weekMonday({ year, week }) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mon = new Date(jan4.getTime() - ((jan4.getUTCDay() || 7) - 1) * 86400000 + (week - 1) * 7 * 86400000);
  return mon.toISOString().slice(0, 10);
}

function prevWeek({ year, week }) { return week > 1 ? { year, week: week - 1 } : { year: year - 1, week: weeksInYear(year - 1) }; }

// small deterministic PRNG (mulberry32) seeded from year and week
function hashWeek(year, week) {
  let h = 0x9e3779b9 ^ Math.imul(year, 0x85ebca6b) ^ Math.imul(week + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// weighted index: spot weight = 6th field (default 1)
const weightOf = (s) => (s.length > 5 && s[5] > 1 ? s[5] : 1);
const _cum = new WeakMap();
function weightedIndex(list, u) {
  let c = _cum.get(list);
  if (!c) { c = []; let t = 0; for (const s of list) c.push((t += weightOf(s))); _cum.set(list, c); }
  const x = u * c[c.length - 1];
  let lo = 0, hi = c.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (c[mid] > x) hi = mid; else lo = mid + 1; }
  return lo;
}

function rawPick(spots, wk) {
  const r = mulberry32(hashWeek(wk.year, wk.week));
  let inTown = r() < TOWN_SHARE;
  let list = inTown ? spots.town : spots.county;
  if (!list.length) { inTown = !inTown; list = inTown ? spots.town : spots.county; }
  const index = weightedIndex(list, r());
  const lidUp = r() < 0.35;
  const window = r() < 0.25;     // about 1 week in 4 the notice is taped to the host's window (when a wall is near)
  return { inTown, index, lidUp, window };
}

// this week's spot: { key, year, week, monday, inTown, index, lat, lon, face (deg, compass, the way it faces = toward
// the street), area, hint, lidUp }. Never the same spot two weeks running.
export function pickSpot(wk, spots = SPOTS) {
  const p = rawPick(spots, wk);
  const prev = rawPick(spots, prevWeek(wk));
  const list = p.inTown ? spots.town : spots.county;
  if (prev.inTown === p.inTown && prev.index === p.index && list.length > 1) p.index = (p.index + 1) % list.length;
  const s = list[p.index];
  const area = spots.areas[s[3]];
  return {
    key: weekKey(wk), year: wk.year, week: wk.week, monday: weekMonday(wk), inTown: p.inTown, index: p.index,
    lat: s[0], lon: s[1], face: s[2], area, hint: hintFor(area, p.inTown), lidUp: p.lidUp, window: p.window,
    preferred: weightOf(s) > 1,
  };
}

export function spotForDate(y, m, d, spots = SPOTS) { return pickSpot(isoWeek(y, m, d), spots); }

// the general area only: 'somewhere in downtown Front Royal', 'somewhere on the north side of Front Royal',
// 'out in the county, near Linden'
export function hintFor(area, inTown) {
  if (!inTown) return `out in the county, ${area}`;
  const m = /^Front Royal, (\w+) side$/.exec(area);
  return m ? `somewhere on the ${m[1]} side of Front Royal` : `somewhere in ${area}`;
}



// ---------------------------------------------------------------- the season
// Lewis: "march to june is fine. i think its more sparadic, maybe a month long." The window (SEASON, estimated) is
// the Monday on or after March 1 through June 30; inside it, each year the throne is out for ONE stretch of
// SEASON.weeks weeks (4 Monday moves), starting on a Monday picked from the year (seeded, the same for everyone):
// any Monday from the first one in the window to the last one whose stretch still ends by June 30. Outside the
// stretch it is in storage. Weekly moves and spots inside the stretch are unchanged (ISO weeks, Monday rollover).
// Data points: 2021, traveling on 2021-04-20 "through the end of April"; 2022, June 12 to June 25.
export const SEASON = { start: [3, 1], end: [6, 30], startWeekday: 1, weeks: 4, estimated: true };
const isoDate = (t) => t.toISOString().slice(0, 10);
const DAY = 86400000;
// the whole March-June window a stretch may fall in: { start (first Monday), end ('YYYY-06-30') }
export function windowFor(year) {
  const t = new Date(Date.UTC(year, SEASON.start[0] - 1, SEASON.start[1]));
  t.setUTCDate(t.getUTCDate() + ((SEASON.startWeekday - t.getUTCDay() + 7) % 7));   // Monday on or after
  return { start: isoDate(t), end: isoDate(new Date(Date.UTC(year, SEASON.end[0] - 1, SEASON.end[1]))) };
}
// this year's stretch: { start (a Monday), end (the Sunday SEASON.weeks weeks later), window }
export function seasonFor(year) {
  const w = windowFor(year), first = Date.parse(w.start + 'T00:00:00Z'), last = Date.parse(w.end + 'T00:00:00Z');
  const len = SEASON.weeks * 7 * DAY;
  const n = Math.floor((last + DAY - len - first) / (7 * DAY)) + 1;     // possible start Mondays
  const k = Math.floor(mulberry32(hashWeek(year, 0) ^ 0x5eed)() * n);
  const s = first + k * 7 * DAY;
  return { start: isoDate(new Date(s)), end: isoDate(new Date(s + len - DAY)), window: w };
}
export function inSeason(y, m, d) {
  const iso = isoDate(new Date(Date.UTC(y, m - 1, d))), s = seasonFor(y);
  return iso >= s.start && iso <= s.end;
}
// the first day of the next stretch on or after y-m-d (today's if it is out)
export function nextSeasonStart(y, m, d) {
  const iso = isoDate(new Date(Date.UTC(y, m - 1, d))), s = seasonFor(y);
  return iso <= s.end ? s.start : seasonFor(y + 1).start;
}

// ?toiletWeek=YYYY-Www (testing): pin the week, whatever the sim date. Returns { year, week } or null.
export function weekOverride(search = typeof location !== 'undefined' ? location.search + location.hash : '') {
  const m = /[?&#]toiletWeek=([0-9]{4}-W[0-9]{2})/.exec(search || '');
  return m ? parseWeekKey(m[1]) : null;
}
// ?event=golden-throne or ?goldenThrone=1 (testing / showing it off season): bring it out of storage
export function forceOverride(search = typeof location !== 'undefined' ? location.search + location.hash : '') {
  return /[?&#](event=golden-throne\b|goldenThrone=1\b)/.test(search || '');
}
