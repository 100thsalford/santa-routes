// Checks the site announcement banner logic in netlify/lib/announcement.js.
// Plain Node, no deps:
//   node tests/announcement.test.mjs
import assert from 'node:assert/strict';
import { activeAnnouncement, announcementUntil } from '../netlify/lib/announcement.js';

const at = (iso) => new Date(iso);

// Nothing set / cleared
assert.equal(activeAnnouncement({}, at('2026-12-01T18:00:00Z')), null);
assert.equal(activeAnnouncement({ announcement_message: '   ' }, at('2026-12-01T18:00:00Z')), null);

// No expiry: shows until cleared
const open = { announcement_message: ' Sleigh cancelled tonight ', announcement_until: '', announcement_posted_at: '2026-12-01T17:00:00.000Z' };
assert.deepEqual(activeAnnouncement(open, at('2026-12-05T18:00:00Z')), {
  message: 'Sleigh cancelled tonight', id: '2026-12-01T17:00:00.000Z', until: null
});

// With expiry: shows before, gone at/after
const timed = { ...open, announcement_until: '2026-12-01T19:00:00.000Z' };
assert.equal(activeAnnouncement(timed, at('2026-12-01T18:59:59Z')).until, '2026-12-01T19:00:00.000Z');
assert.equal(activeAnnouncement(timed, at('2026-12-01T19:00:00Z')), null);

// Durations
const now = at('2026-12-01T18:30:00Z');
assert.equal(announcementUntil('none', now), '');
assert.equal(announcementUntil('1h', now), '2026-12-01T19:30:00.000Z');
assert.equal(announcementUntil('4h', now), '2026-12-01T22:30:00.000Z');
assert.equal(announcementUntil('midnight', now), '2026-12-02T00:00:00.000Z'); // GMT
assert.equal(announcementUntil('midnight', at('2026-07-01T20:00:00Z')), '2026-07-01T23:00:00.000Z'); // BST
assert.equal(announcementUntil('forever', now), null);

console.log('announcement tests passed');
