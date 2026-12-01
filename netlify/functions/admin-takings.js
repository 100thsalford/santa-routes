// Admin Takings report (admin.html Takings tab + Dashboard card): cash typed
// in per route night, plus Square card (in person) and online payments
// synced by sync-square-takings.js -- see lib/square-takings.js for what
// counts as Santa money.
//
// GET  ?season=YYYY      the report for a campaign season (1 Aug - 31 Jul,
//                        named by starting year; default: the current one)
// POST { op: 'sync' }    re-read the current season from Square now, then
//                        return its report
// POST { op: 'set-count-from', date: 'YYYY-MM-DD' }
//                        only count Square payments from this night on
//                        (earlier ones were other events), then re-sync
//
// Requires a logged-in Identity user with the 'admin' role.

import { getUser } from '@netlify/identity';
import { getDatabase } from '@netlify/database';
import { squareConfigured } from '../lib/square.js';
import {
  syncSquareTakings, readSeason, readConfig, rememberMemberIds, buildTakingsReport,
  seasonYearFor, seasonBounds, setCountFrom, countFromFor
} from '../lib/square-takings.js';
import { purgePublicCache, CACHE_TAGS } from '../lib/cdn-cache.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers });
}

function londonToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
}

async function report(db, seasonYear, syncError) {
  const { from, to } = seasonBounds(seasonYear);
  const [nightRows, memberRows] = await Promise.all([
    db.sql`
      SELECT to_char(rd.event_date, 'YYYY-MM-DD') AS date, r.name AS route_name, rd.amount_collected
      FROM route_dates rd JOIN routes r ON r.id = rd.route_id
      WHERE rd.event_date BETWEEN ${from} AND ${to}
      ORDER BY rd.event_date, r.display_order NULLS LAST, r.name`,
    db.sql`SELECT square_team_member_id FROM volunteers WHERE square_team_member_id IS NOT NULL`
  ]);
  const configured = squareConfigured();
  if (configured) await rememberMemberIds(memberRows.map((r) => r.square_team_member_id));
  const season = configured ? await readSeason(seasonYear) : null;
  const nights = nightRows.map((n) => ({
    date: n.date,
    routeName: n.route_name,
    cash: n.amount_collected != null ? Math.round(Number(n.amount_collected) * 100) : null
  }));
  const out = buildTakingsReport({
    seasonYear,
    records: (season && season.records) || [],
    nights,
    today: londonToday(),
    syncedAt: season && season.syncedAt,
    donationLink: season && season.donationLink
  });
  out.santaCategories = (season && season.santaCategories) || null;
  out.squareConfigured = configured;
  out.countFrom = configured ? countFromFor(await readConfig(), seasonYear) : null;
  out.currentSeason = seasonYearFor(londonToday());
  if (syncError) out.syncError = syncError;
  return out;
}

export default async (req) => {
  try {
    const user = await getUser();
    if (!(user && user.roles && user.roles.includes('admin'))) {
      return json({ error: 'Admin access required' }, 403);
    }
    const db = getDatabase();
    const current = seasonYearFor(londonToday());

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      if (body.op !== 'sync' && body.op !== 'set-count-from') return json({ error: 'Unknown op' }, 400);
      if (body.op === 'set-count-from') {
        try { await setCountFrom(current, String(body.date || '')); } catch (err) { return json({ error: err.message }, 400); }
      }
      if (!squareConfigured()) return json(await report(db, current, 'Square is not connected (SQUARE_ACCESS_TOKEN is not set).'));
      // Record the database's volunteer team member ids first, so the sync
      // counts their payments even if their access was revoked.
      const memberRows = await db.sql`SELECT square_team_member_id FROM volunteers WHERE square_team_member_id IS NOT NULL`;
      await rememberMemberIds(memberRows.map((r) => r.square_team_member_id));
      let syncError = null;
      try {
        const { changed } = await syncSquareTakings();
        if (changed) await purgePublicCache([CACHE_TAGS.siteStatus], { retry: true });
      } catch (err) {
        console.error('admin-takings sync failed:', err.message || err);
        syncError = err.message || String(err);
      }
      return json(await report(db, current, syncError));
    }

    const url = new URL(req.url);
    const requested = parseInt(url.searchParams.get('season') || '', 10);
    const seasonYear = requested >= 2020 && requested <= current ? requested : current;
    return json(await report(db, seasonYear));
  } catch (error) {
    console.error('admin-takings error:', error);
    return json({ error: 'Could not load takings' }, 500);
  }
};
