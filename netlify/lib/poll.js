// Homepage quick poll ("Got time for a quick question?") -- one question
// with 2 or 3 single-select answers, posted from the admin Dashboard
// (Public messages sub-tab) and shown on index.html by /poll.js.
//
// Everything lives in Netlify Blobs (store 'site-poll'), so voting never
// wakes the database. Keys are prefixed with the deploy context, because
// Blobs are shared between staging and production:
//
//   <ctx>/current                   { id }  -- the poll on the homepage now
//   <ctx>/polls/<id>                { id, question, answers[], postedAt, closedAt }
//   <ctx>/votes/<id>/<n>/<time-rnd> one empty blob per vote for answer n
//
// One blob per vote because concurrent function calls can't safely
// increment a shared counter; counts come from listing the keys.
//
// Privacy: a vote stores only which answer was picked -- no IP, user
// agent, location, time zone or visitor id. (The key's timestamp is only
// there to make it unique.) The visitor's browser remembers which poll
// it answered in localStorage, so the button doesn't come back.

import { getStore } from '@netlify/blobs';

const STORE_NAME = 'site-poll';

export const POLL_QUESTION_MAX = 200;
export const POLL_ANSWER_MAX = 80;
export const POLL_MIN_ANSWERS = 2;
export const POLL_MAX_ANSWERS = 3;

const ID_RE = /^p[0-9a-z]{6,24}$/;

// Strong consistency: right after the admin posts or closes a poll,
// get-site-status is purged and re-reads `current` -- an eventually
// consistent read could hand the CDN the old answer for up to 15 minutes.
export function pollStore() {
  return getStore({ name: STORE_NAME, consistency: 'strong' });
}

// 'production' for the live site; everything else (staging branch deploy,
// previews, local dev) is kept apart.
export function pollContext(context) {
  const c = (context && context.deploy && context.deploy.context) || process.env.CONTEXT || 'dev';
  return c === 'production' ? 'production' : 'non-production';
}

export function isPollId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

export function newPollId(now = new Date()) {
  return 'p' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6);
}

function clean(text) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
}

// Validates the admin's form. Returns { question, answers } or { error }.
export function validatePoll(question, answers) {
  const q = clean(question);
  if (!q) return { error: 'Type a question first' };
  if (q.length > POLL_QUESTION_MAX) return { error: 'Keep the question to ' + POLL_QUESTION_MAX + ' characters or fewer' };
  const list = (Array.isArray(answers) ? answers : []).map(clean).filter(Boolean);
  if (list.length < POLL_MIN_ANSWERS) return { error: 'Add at least ' + POLL_MIN_ANSWERS + ' answers' };
  if (list.length > POLL_MAX_ANSWERS) return { error: 'Up to ' + POLL_MAX_ANSWERS + ' answers' };
  if (list.some((a) => a.length > POLL_ANSWER_MAX)) return { error: 'Keep each answer to ' + POLL_ANSWER_MAX + ' characters or fewer' };
  const lower = list.map((a) => a.toLowerCase());
  if (new Set(lower).size !== lower.length) return { error: 'Two of the answers are the same' };
  return { question: q, answers: list };
}

// What the public site gets (no counts).
export function publicPoll(meta) {
  if (!meta || meta.closedAt) return null;
  return { id: meta.id, question: meta.question, answers: meta.answers.slice() };
}

// Per-answer counts for one poll from its vote keys.
export function countVotes(keys, id, answerCount) {
  const counts = new Array(answerCount).fill(0);
  const prefix = 'votes/' + id + '/';
  for (const full of keys) {
    const at = full.indexOf(prefix);
    if (at === -1) continue;
    const n = parseInt(full.slice(at + prefix.length).split('/')[0], 10);
    if (Number.isInteger(n) && n >= 0 && n < answerCount) counts[n]++;
  }
  return counts;
}

// ---- Store operations (`s` is a Blobs store; tests pass an in-memory one)

export async function readCurrentPoll(s, ctx) {
  const cur = await s.get(ctx + '/current', { type: 'json' });
  if (!cur || !isPollId(cur.id)) return null;
  const meta = await s.get(ctx + '/polls/' + cur.id, { type: 'json' });
  return meta && !meta.closedAt ? meta : null;
}

// Posts a new question (closing whatever was live) and makes it current.
export async function postPoll(s, ctx, { question, answers }, now = new Date()) {
  await closeCurrentPoll(s, ctx, now);
  const meta = { id: newPollId(now), question, answers, postedAt: now.toISOString(), closedAt: null };
  await s.setJSON(ctx + '/polls/' + meta.id, meta);
  await s.setJSON(ctx + '/current', { id: meta.id });
  return meta;
}

// Takes the live poll off the homepage; its results are kept.
export async function closeCurrentPoll(s, ctx, now = new Date()) {
  const meta = await readCurrentPoll(s, ctx);
  if (meta) {
    meta.closedAt = now.toISOString();
    await s.setJSON(ctx + '/polls/' + meta.id, meta);
  }
  await s.delete(ctx + '/current');
  return meta;
}

// Deletes a closed poll and its votes (for clearing out test polls).
export async function deletePoll(s, ctx, id) {
  if (!isPollId(id)) return { error: 'Unknown poll' };
  const meta = await s.get(ctx + '/polls/' + id, { type: 'json' });
  if (!meta) return { error: 'Unknown poll' };
  if (!meta.closedAt) return { error: 'Close the poll before deleting it' };
  const { blobs } = await s.list({ prefix: ctx + '/votes/' + id + '/' });
  for (let i = 0; i < blobs.length; i += 50) {
    await Promise.all(blobs.slice(i, i + 50).map((b) => s.delete(b.key)));
  }
  await s.delete(ctx + '/polls/' + id);
  return { ok: true };
}

// Records one vote. Returns { ok } or { error, status }.
export async function recordVote(s, ctx, id, answer) {
  if (!isPollId(id)) return { error: 'Unknown poll', status: 400 };
  const meta = await s.get(ctx + '/polls/' + id, { type: 'json' });
  if (!meta) return { error: 'Unknown poll', status: 404 };
  if (meta.closedAt) return { error: 'This poll has closed', status: 410 };
  const n = Number(answer);
  if (!Number.isInteger(n) || n < 0 || n >= meta.answers.length) return { error: 'Pick one of the answers', status: 400 };
  const rand = Math.random().toString(36).slice(2, 10);
  await s.set(ctx + '/votes/' + id + '/' + n + '/' + Date.now().toString(36) + rand, '');
  return { ok: true };
}

// Every poll for this context, newest first, with counts.
export async function pollResults(s, ctx) {
  const [{ blobs: pollBlobs }, { blobs: voteBlobs }, current] = await Promise.all([
    s.list({ prefix: ctx + '/polls/' }),
    s.list({ prefix: ctx + '/votes/' }),
    readCurrentPoll(s, ctx)
  ]);
  const voteKeys = voteBlobs.map((b) => b.key);
  const metas = (await Promise.all(pollBlobs.map((b) => s.get(b.key, { type: 'json' })))).filter(Boolean);
  metas.sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt)));
  const polls = metas.map((m) => {
    const counts = countVotes(voteKeys, m.id, m.answers.length);
    return {
      id: m.id,
      question: m.question,
      answers: m.answers,
      postedAt: m.postedAt,
      closedAt: m.closedAt || null,
      live: !!(current && current.id === m.id),
      counts,
      total: counts.reduce((a, b) => a + b, 0)
    };
  });
  return { currentId: current ? current.id : null, polls };
}
