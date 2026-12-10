// Netlify Function (v2, fetch-style) to fetch routes from the Netlify DB (Postgres).
// Replaces the old Google Sheet CSV fetch. Response shape is kept identical to the
// old function so the front-end doesn't need to change:
// { success, routes: [{ street, date, route, time }], lastUpdated, debug }
//
// This must use the v2 (fetch-style: `export default async (req, context) => ...`)
// function signature rather than the old Lambda-compatible `exports.handler` form —
// Netlify only auto-injects the Netlify DB connection string for v2 functions.
// See https://ntl.fyi/database-environment

import { getDatabase } from '@netlify/database';
import { cdnCacheHeaders, CACHE_TAGS } from '../lib/cdn-cache.js';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json'
};

// Fetched on every home page load. Street lists only change when an admin
// edits them, and admin-routes.js purges this tag on every write, so a
// long CDN cache is safe -- 6 hours, so this rarely needs the database
// (which is billed while awake; it sleeps after 5 idle minutes). New
// deploys clear it too.
const cacheHeaders = cdnCacheHeaders({ maxAge: 21600, staleWhileRevalidate: 300, tags: [CACHE_TAGS.routes] });

export default async (req, context) => {
  if (req.method === 'OPTIONS') {
    return new Response('', { status: 200, headers });
  }

  try {
    const db = getDatabase();

    const rows = await db.sql`
      SELECT
        r.name AS route,
        to_char(rd.event_date, 'YYYY-MM-DD') AS date,
        s.name AS street,
        s.time_range AS time,
        s.is_partial AS partial
      FROM streets s
      JOIN route_dates rd ON s.route_date_id = rd.id
      JOIN routes r ON rd.route_id = r.id
      -- Current campaign season only (lib/campaign-season.js); past
      -- seasons stay in the database for year-on-year comparison.
      WHERE EXTRACT(YEAR FROM (rd.event_date - INTERVAL '7 months')) = (SELECT MAX(EXTRACT(YEAR FROM (event_date - INTERVAL '7 months'))) FROM route_dates)
      ORDER BY rd.event_date, r.display_order NULLS LAST, r.name, s.sequence
    `;

    return new Response(
      JSON.stringify({
        success: true,
        routes: rows,
        lastUpdated: new Date().toISOString(),
        debug: {
          totalRoutes: rows.length,
          sampleRoute: rows[0] || null,
          source: 'netlify-db'
        }
      }),
      { status: 200, headers: { ...headers, ...cacheHeaders } }
    );

  } catch (error) {
    console.error('Error fetching routes from DB:', error);

    return new Response(
      JSON.stringify({
        success: false,
        error: error.message,
        routes: [],
        debug: {
          errorType: error.name,
          errorMessage: error.message,
          source: 'netlify-db'
        }
      }),
      { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } }
    );
  }
};
