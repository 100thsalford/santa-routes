// Checks the homepage total visibility + season phase logic in
// netlify/lib/homepage-total.js. Plain Node, no deps:
//   node tests/homepage-total.test.mjs
import assert from 'node:assert/strict';
import { normaliseVisibility, seasonPhase, nextSeasonYear, totalVisible } from '../netlify/lib/homepage-total.js';

// Unknown / unset settings fall back to showing it
assert.equal(normaliseVisibility(undefined), 'show');
assert.equal(normaliseVisibility('nonsense'), 'show');
assert.equal(normaliseVisibility('hide-in-season'), 'hide-in-season');

// Season phase (start = first night - lead days, end = last night + trail days)
const season = { start: '2026-11-23', end: '2026-12-24', active: false };
assert.equal(seasonPhase({ start: null, end: null }, '2026-12-01'), 'none');
assert.equal(seasonPhase(season, '2026-11-22'), 'pre');
assert.equal(seasonPhase(season, '2026-11-23'), 'active');
assert.equal(seasonPhase(season, '2026-12-23'), 'active');
assert.equal(seasonPhase(season, '2026-12-24'), 'post'); // switches off at midnight on the end date

// "We'll be back in December YYYY"
assert.equal(nextSeasonYear('pre', '2026-11-30', '2026-12-23'), 2026);
assert.equal(nextSeasonYear('post', '2026-11-30', '2026-12-23'), 2027);
assert.equal(nextSeasonYear('post', '2026-11-30', '2027-01-02'), 2027); // last night in January
assert.equal(nextSeasonYear('active', '2026-11-30', '2026-12-23'), null);
assert.equal(nextSeasonYear('none', null, null), null);

// Visibility by setting and phase
for (const phase of ['none', 'pre', 'active', 'post']) {
  assert.equal(totalVisible('show', phase), true);
  assert.equal(totalVisible(undefined, phase), true);
  assert.equal(totalVisible('hide', phase), false);
}
assert.equal(totalVisible('hide-in-season', 'active'), false);
assert.equal(totalVisible('hide-in-season', 'post'), true);
assert.equal(totalVisible('hide-in-season', 'pre'), true);

console.log('homepage-total: all checks passed');
