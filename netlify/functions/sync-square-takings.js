// Scheduled Netlify Function: once a day at 6am (UTC, so 6am London in
// winter, 7am in summer), copies this season's Santa Sleigh Square payments
// into Blobs (see lib/square-takings.js) for the admin Takings tab and the
// homepage "Raised so far" total. Any time in between, use "Refresh from
// Square" on the admin Takings tab. Never touches the database. Purges the
// cached get-site-status answer when the Square total changes.
//
// Like other scheduled functions it only fires on the production deploy.

import { syncSquareTakings } from '../lib/square-takings.js';
import { squareConfigured } from '../lib/square.js';
import { purgePublicCache, CACHE_TAGS } from '../lib/cdn-cache.js';

export default async () => {
  if (!squareConfigured()) return;
  try {
    const { changed, summary } = await syncSquareTakings({ now: new Date() });
    if (changed) await purgePublicCache([CACHE_TAGS.siteStatus]);
    console.log('sync-square-takings:', JSON.stringify({ changed, seasonYear: summary.seasonYear, squareRaised: summary.squareRaised }));
  } catch (error) {
    console.error('sync-square-takings failed:', error.message || error);
  }
};

export const config = {
  schedule: '0 6 * * *'
};
