// Site announcement banner (yellow bar at the top of index.html and
// track.html -- see /announcement.js). Posted and cleared from the admin
// Dashboard via admin-settings.js; served to the public by
// get-site-status.js. Stored in the settings table:
//
//   announcement_message     the text ('' = no banner)
//   announcement_until       ISO expiry; '' = until cleared in admin
//   announcement_posted_at   ISO time it was posted/edited -- also its id,
//                            so a visitor who closed one banner still sees
//                            the next one

import { londonMidnightAfter } from './tracking-window.js';

export const ANNOUNCEMENT_MAX_LENGTH = 300;

export const ANNOUNCEMENT_DURATIONS_MS = { '1h': 3600000, '4h': 14400000 };

// The banner currently in force, or null (none / cleared / expired).
export function activeAnnouncement(settings, now) {
  const message = String(settings.announcement_message || '').trim();
  if (!message) return null;
  const until = settings.announcement_until ? Date.parse(settings.announcement_until) : NaN;
  if (Number.isFinite(until) && now.getTime() >= until) return null;
  return {
    message,
    id: String(settings.announcement_posted_at || ''),
    until: Number.isFinite(until) ? new Date(until).toISOString() : null
  };
}

// Expiry for a duration picked in admin: 'none' | '1h' | '4h' | 'midnight'.
// Returns '' for none, an ISO string otherwise, or null if unrecognised.
export function announcementUntil(duration, now) {
  if (duration === 'none') return '';
  if (duration === 'midnight') return londonMidnightAfter(now).toISOString();
  if (ANNOUNCEMENT_DURATIONS_MS[duration]) return new Date(now.getTime() + ANNOUNCEMENT_DURATIONS_MS[duration]).toISOString();
  return null;
}
