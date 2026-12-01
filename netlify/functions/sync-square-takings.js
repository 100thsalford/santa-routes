// Scheduled Netlify Function: copies this season's Santa Sleigh Square
// payments into Blobs (see lib/square-takings.js) for the admin Takings tab
// and the homepage "Raised so far" total. Every 15 minutes from November to
// January; at the top of each hour the rest of the year (online donations
// still trickle in). Never touches the database. Purges the cached
// get-site-status answer when the Square total changes.
//
// Like other scheduled functions it only fires on the production deploy;
// on staging use "Refresh from Square" on the admin Takings tab.

import { syncSquareTakings } from '../lib/square-takings.js';
import { squareConfigured } from '../lib/square.js';
import { purgePublicCache, CACHE_TAGS } from '../lib/cdn-cache.js';

export default async () => {
  if (!squareConfigured()) return;
  const now = new Date();
  const month = now.getUTCMonth(); // 0 = Jan
  const inSeason = month === 10 || month === 11 || month === 0;
  if (!inSeason && now.getUTCMinutes() >= 15) return;
  try {
    const { changed, summary } = await syncSquareTakings({ now });
    if (changed) await purgePublicCache([CACHE_TAGS.siteStatus]);
    console.log('sync-square-takings:', JSON.stringify({ changed, seasonYear: summary.seasonYear, squareRaised: summary.squareRaised }));
  } catch (error) {
    console.error('sync-square-takings failed:', error.message || error);
  }
};

export const config = {
  schedule: '*/15 * * * *'
};
