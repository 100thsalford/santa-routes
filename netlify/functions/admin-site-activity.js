// Returns the stats for the admin "Site Activity" dashboard: headline view
// counts, a views timeline, the most popular pages (with average visible
// time), button clicks, and a live-tracker panel per route night. Built from
// the cookie-free analytics_events rows that analytics.js already logs (see
// log-analytics.js) -- no new tracking or cookies. No IP address or visitor
// ID is stored, so these are view counts only, not unique visitors.
//
// GET ?range=today|7d|30d|season  (default 7d; London dates, inclusive)
//
// With ?export=1 it instead returns every page view on the site in chunks
// of EXPORT_CHUNK, oldest first (?after=<last id> for the next chunk), for
// the admin CSV download and the nightly stats snippet -- keep that shape.
// Requires a logged-in Identity user with the 'admin' role.

import { getUser } from '@netlify/identity';
import { getDatabase } from '@netlify/database';
import { flushBeforeReport } from '../lib/analytics-buffer.js';
import { londonTimeString } from '../lib/tracking-window.js';
import {
  rangeBounds, addDays, mergeByPage, nightWindow, nightTrackerStats, VISIBLE_TIME_FROM
} from '../lib/site-activity.js';

const headers = { 'Content-Type': 'application/json' };
const EXPORT_CHUNK = 5000;

function requireAdmin(user) {
  return !!(user && user.roles && user.roles.includes('admin'));
}

const toDay = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export default async (req, context) => {
  try {
    const user = await getUser();
    if (!requireAdmin(user)) {
      return new Response(JSON.stringify({ error: 'Admin access required' }), { status: 403, headers });
    }

    const db = getDatabase();
    const params = new URL(req.url).searchParams;
    // Copy buffered events into the table first so the report is up to
    // date (skipped on follow-on export chunks, already covered by the first).
    if (!params.get('after')) await flushBeforeReport(db, context);

    if (params.get('export')) {
      const after = Math.max(0, parseInt(params.get('after'), 10) || 0);
      const rows = await db.sql`
        SELECT id, created_at, page
        FROM analytics_events
        WHERE event_type = 'page_view' AND id > ${after}
        ORDER BY id ASC
        LIMIT ${EXPORT_CHUNK}
      `;
      return new Response(JSON.stringify({
        rows: rows.map((r) => ({ id: r.id, createdAt: r.created_at, page: r.page })),
        nextAfter: rows.length === EXPORT_CHUNK ? rows[rows.length - 1].id : null
      }), { status: 200, headers });
    }

    const now = new Date();
    const { range, from, to, today, seasonFrom } = rangeBounds(params.get('range'), now);
    const yesterday = addDays(today, -1);
    // Daily totals cover the whole season and the last 30 days (which can
    // reach back past 1 Aug early in a season).
    const dailyFrom = [seasonFrom, addDays(today, -29)].sort()[0];
    const yesterdaySameTime = yesterday + ' ' + londonTimeString(now) + ':59';
    const vtFrom = from > VISIBLE_TIME_FROM ? from : VISIBLE_TIME_FROM;

    const [todayRows, dailyRows, hourlyRows, pageRows, timeRows, eventRows, nightRows, settingRows, binRows] = await Promise.all([
      db.sql`
        SELECT
          COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/London')::date = ${today}::date) AS today,
          COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/London')::date = ${today}::date
                             AND page ILIKE '/track%') AS today_tracker,
          COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/London')::date = ${yesterday}::date
                             AND (created_at AT TIME ZONE 'Europe/London') <= ${yesterdaySameTime}::timestamp) AS yesterday_same_time
        FROM analytics_events
        WHERE event_type = 'page_view' AND created_at >= now() - interval '3 days'
      `,
      db.sql`
        SELECT to_char((created_at AT TIME ZONE 'Europe/London')::date, 'YYYY-MM-DD') AS day,
               COUNT(*) FILTER (WHERE page NOT ILIKE '/track%' OR page IS NULL) AS site,
               COUNT(*) FILTER (WHERE page ILIKE '/track%') AS tracker
        FROM analytics_events
        WHERE event_type = 'page_view'
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${dailyFrom}::date AND ${to}::date
        GROUP BY 1
        ORDER BY 1
      `,
      db.sql`
        SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Europe/London'))::int AS hour,
               COUNT(*) FILTER (WHERE page NOT ILIKE '/track%' OR page IS NULL) AS site,
               COUNT(*) FILTER (WHERE page ILIKE '/track%') AS tracker
        FROM analytics_events
        WHERE event_type = 'page_view'
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1
      `,
      db.sql`
        SELECT page,
               COUNT(*) AS views,
               COUNT(*) FILTER (WHERE (created_at AT TIME ZONE 'Europe/London')::date >= ${vtFrom}::date) AS views_timed
        FROM analytics_events
        WHERE event_type = 'page_view'
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${from}::date AND ${to}::date
        GROUP BY page
      `,
      db.sql`
        SELECT page,
               SUM(CASE WHEN (event_data->>'seconds') ~ '^[0-9]+$' THEN (event_data->>'seconds')::int ELSE 0 END) AS seconds
        FROM analytics_events
        WHERE event_type = 'visible_time'
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${vtFrom}::date AND ${to}::date
        GROUP BY page
      `,
      db.sql`
        SELECT event_type,
               COALESCE(event_data->>'section', event_data->>'tab', '') AS detail,
               COUNT(*) AS n
        FROM analytics_events
        -- Not clicks: page loads, time reports and QR visits have their own sections/tabs.
        WHERE event_type NOT IN ('page_view', 'visible_time', 'time_on_page', 'page_exit', 'qr_sign_visit')
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${from}::date AND ${to}::date
        GROUP BY 1, 2
      `,
      db.sql`
        SELECT to_char(rd.event_date, 'YYYY-MM-DD') AS day, r.name AS route, rd.tracking_end_time
        FROM route_dates rd
        JOIN routes r ON r.id = rd.route_id
        WHERE rd.event_date BETWEEN ${seasonFrom}::date AND ${today}::date
        ORDER BY rd.event_date, r.display_order NULLS LAST, r.name
      `,
      db.sql`
        SELECT key, value FROM settings
        WHERE key IN ('tracking_window_start', 'tracking_window_end', 'sightings_window_start', 'sightings_window_end')
      `,
      db.sql`
        SELECT to_char((created_at AT TIME ZONE 'Europe/London')::date, 'YYYY-MM-DD') AS day,
               to_char(date_trunc('hour', created_at AT TIME ZONE 'Europe/London')
                       + floor(EXTRACT(MINUTE FROM (created_at AT TIME ZONE 'Europe/London')) / 15) * interval '15 minutes', 'HH24:MI') AS slot,
               COUNT(*) AS views
        FROM analytics_events
        WHERE event_type = 'page_view' AND page ILIKE '/track%'
          AND (created_at AT TIME ZONE 'Europe/London')::date BETWEEN ${seasonFrom}::date AND ${today}::date
        GROUP BY 1, 2
      `
    ]);

    const daily = dailyRows.map((r) => ({ day: toDay(r.day), site: Number(r.site), tracker: Number(r.tracker) }));
    const dayTotal = new Map(daily.map((d) => [d.day, d]));
    const sumDays = (a, b) => daily.filter((d) => d.day >= a && d.day <= b).reduce((n, d) => n + d.site + d.tracker, 0);
    const t = todayRows[0] || {};

    const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, site: 0, tracker: 0 }));
    hourlyRows.forEach((r) => { const h = hourly[Number(r.hour)]; if (h) { h.site = Number(r.site); h.tracker = Number(r.tracker); } });

    // Popular pages, with average visible time per view since visible_time began.
    const seconds = new Map(mergeByPage(timeRows, ['seconds']).map((r) => [r.page, r.seconds]));
    const pages = mergeByPage(pageRows, ['views', 'views_timed'])
      .map((p) => {
        const secs = seconds.get(p.page) || 0;
        return {
          page: p.page,
          views: p.views,
          visibleSeconds: secs,
          avgSeconds: p.views_timed > 0 && secs > 0 ? Math.round(secs / p.views_timed) : null
        };
      })
      .sort((a, b) => b.views - a.views || a.page.localeCompare(b.page));

    const events = eventRows.map((r) => ({ type: r.event_type, detail: r.detail || '', count: Number(r.n) }));

    // Live tracker, per route night this season.
    const settings = Object.fromEntries(settingRows.map((r) => [r.key, r.value]));
    const binsByDay = new Map();
    binRows.forEach((r) => {
      const day = toDay(r.day);
      if (!binsByDay.has(day)) binsByDay.set(day, []);
      binsByDay.get(day).push({ slot: r.slot, views: Number(r.views) });
    });
    const nightMap = new Map();
    nightRows.forEach((r) => {
      const day = toDay(r.day);
      const cur = nightMap.get(day);
      if (cur) { cur.route += ' + ' + r.route; return; }
      nightMap.set(day, { day, route: r.route, trackingEndTime: r.tracking_end_time });
    });
    const nights = Array.from(nightMap.values()).map((n) => {
      const window = nightWindow(settings, n.trackingEndTime);
      const bins = (binsByDay.get(n.day) || []).sort((a, b) => a.slot.localeCompare(b.slot));
      const s = nightTrackerStats(bins, window);
      const d = dayTotal.get(n.day) || { site: 0, tracker: 0 };
      return {
        day: n.day,
        route: n.route,
        window,
        siteViews: d.site + d.tracker,
        trackerViews: d.tracker,
        trackerInWindow: s.inWindow,
        busiest: s.busiest,
        bins
      };
    });
    // The featured night is the latest one whose tracking has started (so
    // before tonight's window opens, last night is shown). Only it keeps its
    // 15-minute bins (for the chart).
    const nowTime = londonTimeString(now);
    const started = nights.filter((n) => n.day < today || nowTime >= n.window.start);
    const latestNight = started.length ? started[started.length - 1] : (nights.length ? nights[nights.length - 1] : null);
    nights.forEach((n) => { if (n !== latestNight) delete n.bins; });

    return new Response(JSON.stringify({
      range, from, to, today, seasonFrom,
      generatedAt: now.toISOString(),
      timeOnPageFrom: vtFrom,
      tiles: {
        today: Number(t.today || 0),
        todayTracker: Number(t.today_tracker || 0),
        yesterdaySameTime: Number(t.yesterday_same_time || 0),
        yesterday: sumDays(yesterday, yesterday),
        last7: sumDays(addDays(today, -6), today),
        season: sumDays(seasonFrom, today)
      },
      daily: daily.filter((d) => d.day >= from && d.day <= to),
      hourly,
      pages,
      events,
      nights,
      latestNight
    }), { status: 200, headers });
  } catch (error) {
    console.error('Error fetching site activity:', error);
    return new Response(JSON.stringify({ error: error.message }), { status: 500, headers });
  }
};

