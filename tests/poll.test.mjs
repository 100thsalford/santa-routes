// Checks for the homepage quick poll (netlify/lib/poll.js), with an
// in-memory blob store:
//   node tests/poll.test.mjs
import assert from 'node:assert/strict';
import {
  validatePoll, publicPoll, countVotes, isPollId, newPollId, pollContext,
  postPoll, closeCurrentPoll, deletePoll, recordVote, readCurrentPoll, pollResults
} from '../netlify/lib/poll.js';

function memoryStore() {
  const m = new Map();
  return {
    m,
    async set(k, v) { m.set(k, String(v)); },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
    async get(k) { return m.has(k) ? JSON.parse(m.get(k) || 'null') : null; },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; }
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('ok - ' + name);
}

await test('validation: 2-3 answers, blanks dropped, limits, duplicates', () => {
  assert.deepEqual(validatePoll('  Fave  treat? ', ['Mince pie', ' ', 'Candy cane ']), { question: 'Fave treat?', answers: ['Mince pie', 'Candy cane'] });
  assert.ok(validatePoll('', ['a', 'b']).error);
  assert.ok(validatePoll('Q', ['only one', '']).error);
  assert.ok(validatePoll('Q', ['a', 'b', 'c', 'd']).error);
  assert.ok(validatePoll('Q', ['Yes', 'yes']).error);
  assert.ok(validatePoll('x'.repeat(201), ['a', 'b']).error);
  assert.ok(validatePoll('Q', ['x'.repeat(81), 'b']).error);
});

await test('ids and contexts', () => {
  const id = newPollId(new Date('2026-12-02T08:00:00Z'));
  assert.ok(isPollId(id));
  assert.ok(!isPollId('../current'));
  assert.ok(!isPollId(123));
  assert.equal(pollContext({ deploy: { context: 'production' } }), 'production');
  assert.equal(pollContext({ deploy: { context: 'branch-deploy' } }), 'non-production');
});

await test('countVotes reads answer index from keys, ignores others', () => {
  const keys = ['production/votes/pA/0/x', 'production/votes/pA/1/y', 'production/votes/pA/1/z', 'production/votes/pA/7/bad', 'production/votes/pB/0/w'];
  assert.deepEqual(countVotes(keys, 'pA', 3), [1, 2, 0]);
});

await test('post, vote, results, close, delete', async () => {
  const s = memoryStore();
  const ctx = 'production';
  const first = await postPoll(s, ctx, { question: 'Q1?', answers: ['A', 'B'] }, new Date('2026-12-01T10:00:00Z'));
  assert.equal((await readCurrentPoll(s, ctx)).id, first.id);
  assert.deepEqual(publicPoll(first), { id: first.id, question: 'Q1?', answers: ['A', 'B'] });

  assert.ok((await recordVote(s, ctx, first.id, 0)).ok);
  assert.ok((await recordVote(s, ctx, first.id, 1)).ok);
  assert.ok((await recordVote(s, ctx, first.id, 1)).ok);
  assert.equal((await recordVote(s, ctx, first.id, 2)).status, 400); // only 2 answers
  assert.equal((await recordVote(s, ctx, first.id, '1.5')).status, 400);
  assert.equal((await recordVote(s, ctx, 'pnotreal1', 0)).status, 404);
  assert.equal((await recordVote(s, 'non-production', first.id, 0)).status, 404); // staging can't vote on live

  // A vote blob holds nothing.
  const voteKeys = [...s.m.keys()].filter((k) => k.includes('/votes/'));
  assert.ok(voteKeys.every((k) => s.m.get(k) === ''));

  // Posting a new question closes the old one but keeps its results.
  const second = await postPoll(s, ctx, { question: 'Q2?', answers: ['X', 'Y', 'Z'] }, new Date('2026-12-02T10:00:00Z'));
  assert.equal((await recordVote(s, ctx, first.id, 0)).status, 410);
  await recordVote(s, ctx, second.id, 2);

  let r = await pollResults(s, ctx);
  assert.equal(r.currentId, second.id);
  assert.deepEqual(r.polls.map((p) => p.id), [second.id, first.id]);
  assert.deepEqual(r.polls[1].counts, [1, 2]);
  assert.equal(r.polls[1].total, 3);
  assert.ok(r.polls[1].closedAt);
  assert.deepEqual(r.polls[0].counts, [0, 0, 1]);
  assert.ok(r.polls[0].live);

  assert.ok((await deletePoll(s, ctx, second.id)).error); // still live
  await closeCurrentPoll(s, ctx);
  assert.equal(await readCurrentPoll(s, ctx), null);
  assert.ok((await deletePoll(s, ctx, first.id)).ok);
  r = await pollResults(s, ctx);
  assert.deepEqual(r.polls.map((p) => p.id), [second.id]);
  assert.ok(![...s.m.keys()].some((k) => k.includes(first.id)));
});

console.log(passed + ' poll checks passed');
