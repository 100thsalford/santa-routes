// Netlify Function (v2, fetch-style) that computes the site's current
// "is the season live / are sightings active right now" status from the
// database. This is the single source of truth that replaces the old
// scattered hardcoded date/time checks in index.html and script.js.
//
// On non-production deploys (branch deploys, deploy previews, local dev),
// an ?asOf=<ISO datetime> query param overrides "now" for testing
// date/time-gated features without waiting for the real calendar. This is
// ignored in production so real visitors can never see a faked date.

import { getDatabase } from '@netlify/database';
import { cdnCacheHeaders, CACHE_TAGS } from '../lib/cdn-cache.js';
import { trackingWindow } from '../lib/tracking-window.js';
import { cacheSecondsFor } from '../lib/site-status-cache.js';
import { activeAnnouncement } from '../lib/announcement.js';
import { readSummary } from '../lib/square-takings.js';
import { pollStore, pollContext, readCurrentPoll, publicPoll } from '../lib/poll.js';
import { rowsInLatestSeason } from '../lib/campaign-season.js';
import { seasonPhase, nextSeasonYear, totalVisible, TOTAL_VISIBILITY_KEY } from '../lib/homepage-total.js';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json'
};

// Polled every 60s by every open page that loads script.js, plus once per
// index.html load -- so the CDN answers repeats. The database sleeps after
// 5 minutes without a query (and is billed while awake), so a short cache
// here kept it awake whenever anyone had the site open. Instead the CDN
// keeps each answer until the next moment it could change on its own --
// midnight, or today's sightings/tracking window start or end, or an
// admin override expiring -- capped at 15 minutes (lib/site-status-cache.js). So boundaries
// like the 10pm cutoff still show on time (at worst one poll late, via
// stale-while-revalidate), and admin changes to settings or route dates
// purge it straight away (see lib/cdn-cache.js). asOf stays in the cache
// key so staging's date-override testing still works.
function cacheHeadersFor(maxAge) {
  return cdnCacheHeaders({
    maxAge,
    staleWhileRevalidate: 60,
    tags: [CACHE_TAGS.siteStatus],
    vary: 'query=asOf'
  });
}

const TIME_ZONE = 'Europe/London';

function londonDateString(date) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function londonTimeString(date) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(date);
}

function addDays(dateString, days) {
  const d = new Date(dateString + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default async (req, context) => {
  if (req.method === 'OPTIONS') {
    return new Response('', { status: 200, headers });
  }

  try {
    const db = getDatabase();
    const url = new URL(req.url);
    const asOfParam = url.searchParams.get('asOf');

    // Only non-production deploys honour the test override.
    const allowOverride = process.env.CONTEXT !== 'production';
    let now = new Date();
    let overrideApplied = false;
    if (allowOverride && asOfParam) {
      const parsed = new Date(asOfParam);
      if (!isNaN(parsed.getTime())) {
        now = parsed;
        overrideApplied = true;
      }
    }

    const todayDate = londonDateString(now);
    const nowTime = londonTimeString(now);

    const [settingsRows, allRouteDateRows] = await Promise.all([
      db.sql`SELECT key, value FROM settings`,
      db.sql`SELECT to_char(event_date, 'YYYY-MM-DD') AS date, tracking_end_time, amount_collected FROM route_dates ORDER BY event_date`
    ]);
    // Only the current campaign season (lib/campaign-season.js: the latest
    // Aug-Jul season with any dates). Past seasons stay in the database for
    // year-on-year comparison but never affect the public site. "Total
    // Raised" (cash part; Square is added below) is that season's too -- so
    // it shows last year's final total right up until this year's first
    // date is added, then switches over (initially zero, then growing).
    const { season: seasonYear, rows: routeDateRows } = rowsInLatestSeason(allRouteDateRows, (r) => r.date);

    const settings = {};
    for (const row of settingsRows) settings[row.key] = row.value;

    const leadDays = parseInt(settings.season_lead_days || '7', 10);
    const trailDays = parseInt(settings.season_trail_days || '1', 10);
    const windowStart = settings.sightings_window_start || '17:00';
    const windowEnd = settings.sightings_window_end || '22:00';

    const routeDates = routeDateRows.map((r) => r.date);
    const firstRouteDate = routeDates[0] || null;
    const lastRouteDate = routeDates[routeDates.length - 1] || null;

    const season = { start: null, end: null, active: false };
    if (firstRouteDate && lastRouteDate) {
      season.start = addDays(firstRouteDate, -leadDays);
      season.end = addDays(lastRouteDate, trailDays);
      season.active = todayDate >= season.start && todayDate < season.end;
    }

    // 'pre' | 'active' | 'post' | 'none' -- the homepage shows the big
    // thank-you total once 'post', and the holding card's "back in December
    // YYYY" year comes from nextYear.
    season.phase = seasonPhase(season, todayDate);
    season.nextYear = nextSeasonYear(season.phase, firstRouteDate, lastRouteDate);

    const nextRouteDate = routeDates.find((d) => d > todayDate) || null;
    const isRouteDay = routeDates.includes(todayDate);

    let sightingsState = 'off-season';
    let sightingsActive = false;

    if (season.active) {
      if (isRouteDay) {
        if (nowTime < windowStart) {
          sightingsState = 'before-window';
        } else if (nowTime >= windowEnd) {
          sightingsState = nextRouteDate ? 'after-window' : 'season-ending';
        } else {
          sightingsState = 'active';
          sightingsActive = true;
        }
      } else {
        sightingsState = 'not-a-route-day';
      }
    }

    const todayRoute = routeDateRows.find((r) => r.date === todayDate) || null;
    // Public view only: an admin-preview "On" override never shows here.
    const tracking = trackingWindow(settings, todayRoute, now);

    // Yellow banner at the top of index.html/track.html (lib/announcement.js).
    // Posting/clearing it purges this cache; its expiry is a boundary too.
    const announcement = activeAnnouncement(settings, now);

    const cacheSeconds = cacheSecondsFor(
      now,
      [windowStart, windowEnd, tracking.start, tracking.end],
      [
        settings.tracking_override_until ? Date.parse(settings.tracking_override_until) : NaN,
        announcement && announcement.until ? Date.parse(announcement.until) : NaN
      ]
    );

    const cashRaised = routeDateRows.reduce((sum, r) => sum + (r.amount_collected != null ? Number(r.amount_collected) : 0), 0);
    const totalRaisedYear = seasonYear;
    // Plus that season's Square card + online donations, synced into Blobs
    // by sync-square-takings.js (which purges this cache when it changes).
    // A Square/Blobs hiccup just means the cash-only figure for now.
    let squareRaised = 0;
    try {
      const summary = await readSummary();
      if (summary && totalRaisedYear != null && summary.seasonYear === totalRaisedYear) {
        squareRaised = (Number(summary.squareRaised) || 0) / 100;
      }
    } catch (err) {
      console.error('get-site-status: Square total unavailable:', err.message || err);
    }
    // Admin Takings tab can hide the homepage total (always, or just while
    // the season is on). Hidden means left out of this public reply too.
    const totalRaised = totalVisible(settings[TOTAL_VISIBILITY_KEY], season.phase)
      ? Math.round((cashRaised + squareRaised) * 100) / 100
      : null;

    // Homepage quick poll (lib/poll.js, /poll.js). Posting/closing it in
    // admin purges this cache. A Blobs hiccup just means no poll for now.
    let poll = null;
    try {
      poll = publicPoll(await readCurrentPoll(pollStore(), pollContext(context)));
    } catch (err) {
      console.error('get-site-status: poll unavailable:', err.message || err);
    }

    return new Response(
      JSON.stringify({
        now: now.toISOString(),
        todayDate,
        overrideApplied,
        season,
        sightings: {
          active: sightingsActive,
          state: sightingsState,
          windowStart,
          windowEnd,
          nextRouteDate
        },
        tracking: {
          active: tracking.active,
          state: tracking.state,
          windowStart: tracking.start,
          windowEnd: tracking.end,
          forced: tracking.forced
        },
        totalRaised,
        totalRaisedYear,
        announcement,
        poll
      }),
      { status: 200, headers: { ...headers, ...cacheHeadersFor(cacheSeconds) } }
    );
  } catch (error) {
    console.error('Error computing site status:', error);
    // Fail safe: treat as off-season / inactive rather than risk showing
    // live features (or a broken sightings feed) on an error.
    return new Response(
      JSON.stringify({
        error: error.message,
        season: { start: null, end: null, active: false },
        sightings: {
          active: false,
          state: 'error',
          windowStart: null,
          windowEnd: null,
          nextRouteDate: null
        },
        tracking: { active: false, state: 'error', windowStart: null, windowEnd: null }
      }),
      // Never cache the fail-safe answer -- the next call should retry.
      { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } }
    );
  }
};
