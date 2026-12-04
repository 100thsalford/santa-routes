// Checks the admin Site Activity helpers in netlify/lib/site-activity.js.
// Plain Node, no deps:
//   node tests/site-activity.test.mjs
import assert from 'node:assert/strict';
import {
  rangeBounds, seasonStart, normalisePage, isTrackerPage, mergeByPage, nightWindow, nightTrackerStats, addDays
} from '../netlify/lib/site-activity.js';

// Page names merge
assert.equal(normalisePage('/'), '/');
assert.equal(normalisePage('/index.html'), '/');
assert.equal(normalisePage('/track.html'), '/track');
assert.equal(normalisePage('/track'), '/track');
assert.equal(normalisePage('/track/'), '/track');
assert.equal(normalisePage('/Map.html?x=1'), '/map');
assert.equal(normalisePage(null), '(unknown)');
assert.ok(isTrackerPage('/track.html'));
assert.ok(!isTrackerPage('/map'));
const merged = mergeByPage([{ page: '/track', views: 3 }, { page: '/track.html', views: '2' }, { page: '/', views: 1 }], ['views']);
assert.deepEqual(merged.find((p) => p.page === '/track'), { page: '/track', views: 5 });

// Seasons and ranges (London dates)
assert.equal(seasonStart('2026-12-04'), '2026-08-01');
assert.equal(seasonStart('2027-03-01'), '2026-08-01');
assert.equal(seasonStart('2027-08-01'), '2027-08-01');
assert.equal(addDays('2026-12-01', -6), '2026-11-25');
const now = new Date('2026-12-04T23:30:00Z'); // still 4 Dec in London (GMT)
assert.deepEqual(rangeBounds('today', now), { range: 'today', from: '2026-12-04', to: '2026-12-04', today: '2026-12-04', seasonFrom: '2026-08-01' });
assert.equal(rangeBounds('7d', now).from, '2026-11-28');
assert.equal(rangeBounds('30d', now).from, '2026-11-05');
assert.equal(rangeBounds('season', now).from, '2026-08-01');
assert.equal(rangeBounds('bogus', now).range, '7d');
// BST: 23:30Z on 1 Aug is already 2 Aug in London
assert.equal(rangeBounds('today', new Date('2026-08-01T23:30:00Z')).today, '2026-08-02');

// Tracking window fallbacks
assert.deepEqual(nightWindow({ tracking_window_start: '18:00', tracking_window_end: '21:30' }, '21:00'), { start: '18:00', end: '21:00' });
assert.deepEqual(nightWindow({ tracking_window_start: '18:00', tracking_window_end: '21:30' }, null), { start: '18:00', end: '21:30' });
assert.deepEqual(nightWindow({}, ''), { start: '17:00', end: '22:00' });

// Night stats
const bins = [{ slot: '17:45', views: 9 }, { slot: '18:00', views: 4 }, { slot: '19:15', views: 7 }, { slot: '21:30', views: 2 }];
const s = nightTrackerStats(bins, { start: '18:00', end: '21:30' });
assert.equal(s.inWindow, 11);
assert.deepEqual(s.busiest, { slot: '17:45', views: 9 });
assert.equal(nightTrackerStats([], { start: '18:00', end: '21:30' }).busiest, null);

console.log('site-activity tests passed');
