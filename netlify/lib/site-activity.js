// Pure helpers for the admin Site Activity dashboard (admin-site-activity.js).
// No database access here, so they can be checked with plain Node:
//   node tests/site-activity.test.mjs

import { londonDateString } from './tracking-window.js';

export const RANGES = ['today', '7d', '30d', 'season'];

// visible_time replaced the old running-total time_on_page event on this
// date, so time-on-page figures only use data from here on.
export const VISIBLE_TIME_FROM = '2026-11-26';

const DAY_MS = 86400000;

export function addDays(isoDay, n) {
  const d = new Date(isoDay + 'T00:00:00Z');
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

// Campaign season runs 1 Aug - 31 Jul, named by its starting year.
export function seasonStart(today) {
  const y = parseInt(today.slice(0, 4), 10);
  const m = parseInt(today.slice(5, 7), 10);
  return (m >= 8 ? y : y - 1) + '-08-01';
}

// London-date bounds (inclusive) for a range preset.
export function rangeBounds(range, now) {
  const today = londonDateString(now);
  const r = RANGES.includes(range) ? range : '7d';
  const from = r === 'today' ? today
    : r === '7d' ? addDays(today, -6)
    : r === '30d' ? addDays(today, -29)
    : seasonStart(today);
  return { range: r, from, to: today, today, seasonFrom: seasonStart(today) };
}

// One name per page: /track, /track.html and /track/ are the same page,
// and / and /index.html are both Home.
export function normalisePage(raw) {
  let p = String(raw || '').split('?')[0].split('#')[0].trim().toLowerCase();
  if (!p) return '(unknown)';
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

export function isTrackerPage(raw) {
  return normalisePage(raw) === '/track';
}

// Merge rows of {page, ...numeric fields} whose pages normalise to the same name.
export function mergeByPage(rows, fields) {
  const out = new Map();
  rows.forEach((r) => {
    const page = normalisePage(r.page);
    const cur = out.get(page) || Object.fromEntries([['page', page]].concat(fields.map((f) => [f, 0])));
    fields.forEach((f) => { cur[f] += Number(r[f]) || 0; });
    out.set(page, cur);
  });
  return Array.from(out.values());
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// The tracking window for one route night ("HH:MM" strings), using the same
// fallbacks as tracking-window.js.
export function nightWindow(settings, trackingEndTime) {
  const pick = (...vals) => vals.find((v) => v && TIME_RE.test(String(v).trim()));
  return {
    start: pick(settings.tracking_window_start, settings.sightings_window_start) || '17:00',
    end: pick(trackingEndTime, settings.tracking_window_end, settings.sightings_window_end) || '22:00'
  };
}

// bins: [{slot: 'HH:MM', views}] for one night's tracker page views in
// 15-minute slots. Returns views in the window and the busiest slots.
export function nightTrackerStats(bins, window) {
  const inWindow = bins
    .filter((b) => b.slot >= window.start && b.slot < window.end)
    .reduce((n, b) => n + b.views, 0);
  const busiest = bins.slice().sort((a, b) => b.views - a.views || a.slot.localeCompare(b.slot))[0] || null;
  return { inWindow, busiest: busiest && busiest.views > 0 ? busiest : null };
}
