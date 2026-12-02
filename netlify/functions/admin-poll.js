// Admin endpoint for the homepage quick poll (Dashboard > Public messages).
// See lib/poll.js for how polls and votes are stored.
//
// GET                                  current poll + every past poll with counts
// POST { op: 'post', question, answers: [..] }
//                                      put a new question live (closes the old one)
// POST { op: 'close' }                 take the live poll off the homepage
// POST { op: 'delete', id }            delete a closed poll and its votes
//
// Requires a logged-in Identity user with the 'admin' role.

import { getUser } from '@netlify/identity';
import { purgePublicCache, CACHE_TAGS } from '../lib/cdn-cache.js';
import {
  pollStore, pollContext, validatePoll, postPoll, closeCurrentPoll, deletePoll, pollResults
} from '../lib/poll.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers });
}

export default async (req, context) => {
  try {
    const user = await getUser();
    if (!(user && user.roles && user.roles.includes('admin'))) {
      return json({ error: 'Admin access required' }, 403);
    }

    const s = pollStore();
    const ctx = pollContext(context);

    if (req.method === 'GET') {
      return json(await pollResults(s, ctx));
    }
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const body = await req.json().catch(() => ({}));

    if (body.op === 'post') {
      const v = validatePoll(body.question, body.answers);
      if (v.error) return json({ error: v.error }, 400);
      await postPoll(s, ctx, v);
    } else if (body.op === 'close') {
      await closeCurrentPoll(s, ctx);
    } else if (body.op === 'delete') {
      const r = await deletePoll(s, ctx, body.id);
      if (r.error) return json({ error: r.error }, 400);
      return json(await pollResults(s, ctx));
    } else {
      return json({ error: 'Unknown action' }, 400);
    }

    // The homepage learns about the poll from get-site-status.
    await purgePublicCache([CACHE_TAGS.siteStatus], { retry: true });
    return json(await pollResults(s, ctx));
  } catch (error) {
    console.error('admin-poll error:', error);
    return json({ error: error.message }, 500);
  }
};
