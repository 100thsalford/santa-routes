// Records one answer to the homepage quick poll (/poll.js on index.html).
//
// POST { pollId, answer }   answer = the picked answer's index (0-2)
//
// Stores ONLY which answer was picked (lib/poll.js) -- no IP address, user
// agent, referrer, location or visitor id is read or kept. Writes go to
// Netlify Blobs, so voting never wakes the database.

import { pollStore, pollContext, recordVote } from '../lib/poll.js';

const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers });
}

export default async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const raw = await req.text();
    if (raw.length > 500) return json({ error: 'Too large' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch (e) { return json({ error: 'Bad request' }, 400); }
    const r = await recordVote(pollStore(), pollContext(context), body && body.pollId, body && body.answer);
    if (r.error) return json({ error: r.error }, r.status || 400);
    return json({ success: true });
  } catch (error) {
    console.error('submit-poll-vote error:', error);
    return json({ error: 'Could not save your answer' }, 500);
  }
};
