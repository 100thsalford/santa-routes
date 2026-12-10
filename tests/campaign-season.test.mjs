// Checks the campaign-season helpers in netlify/lib/campaign-season.js.
// Plain Node, no deps:
//   node tests/campaign-season.test.mjs
import assert from 'node:assert/strict';
import { campaignSeasonOf, latestSeason, rowsInLatestSeason } from '../netlify/lib/campaign-season.js';

// 1 Aug - 31 Jul, named by the starting year
assert.equal(campaignSeasonOf('2026-07-31'), 2025);
assert.equal(campaignSeasonOf('2026-08-01'), 2026);
assert.equal(campaignSeasonOf('2026-12-11'), 2026);
assert.equal(campaignSeasonOf('2027-01-02'), 2026); // a January night belongs to the December before
assert.equal(campaignSeasonOf('2027-07-31'), 2026);

assert.equal(latestSeason([]), null);
assert.equal(latestSeason(['2025-12-10', '2026-12-11', null]), 2026);

// Old seasons kept in the database never leak into the current one
const rows = [
  { date: '2025-08-30', cash: 5 },
  { date: '2025-12-10', cash: 100 },
  { date: '2026-11-30', cash: 150 },
  { date: '2026-12-11', cash: 200 },
  { date: '2027-01-02', cash: 10 }
];
const current = rowsInLatestSeason(rows, (r) => r.date);
assert.equal(current.season, 2026);
assert.deepEqual(current.rows.map((r) => r.date), ['2026-11-30', '2026-12-11', '2027-01-02']);
assert.equal(current.rows.reduce((s, r) => s + r.cash, 0), 360);

// Next season's first date switches everything over
const next = rowsInLatestSeason(rows.concat([{ date: '2027-12-01', cash: 0 }]), (r) => r.date);
assert.equal(next.season, 2027);
assert.deepEqual(next.rows.map((r) => r.date), ['2027-12-01']);

assert.deepEqual(rowsInLatestSeason([], (r) => r.date), { season: null, rows: [] });

console.log('campaign-season: all checks passed');
