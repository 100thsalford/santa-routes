// Checks for the Square takings sync/report (netlify/lib/square-takings.js):
//   node tests/square-takings.test.mjs
import assert from 'node:assert/strict';
import {
  nightDateFor, seasonYearFor, classifyPayment, toRecord, raisedPence, buildTakingsReport
} from '../netlify/lib/square-takings.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

test('night date: day ends at 4am London time', () => {
  assert.equal(nightDateFor('2026-12-01T19:30:00Z'), '2026-12-01');
  assert.equal(nightDateFor('2026-12-02T00:30:00Z'), '2026-12-01'); // 12:30am -> night before
  assert.equal(nightDateFor('2026-12-02T03:59:00Z'), '2026-12-01');
  assert.equal(nightDateFor('2026-12-02T04:00:00Z'), '2026-12-02');
  assert.equal(nightDateFor('2026-07-01T02:30:00Z'), '2026-06-30'); // BST: 3:30am local
  assert.equal(nightDateFor('2026-07-01T03:30:00Z'), '2026-07-01'); // BST: 4:30am local
});

test('season runs 1 Aug - 31 Jul, named by starting year', () => {
  assert.equal(seasonYearFor('2026-12-01'), 2026);
  assert.equal(seasonYearFor('2027-01-05'), 2026);
  assert.equal(seasonYearFor('2026-07-31'), 2025);
  assert.equal(seasonYearFor('2026-08-01'), 2026);
});

const ctx = {
  volunteerMemberIds: new Set(['TM_VOL']),
  donationItemNames: new Set(['donation']),
  orderItemNames: new Map([['ORD_DON', ['Donation']], ['ORD_BINGO', ['Bingo ticket']]])
};
const pay = (extra) => Object.assign({ id: 'p', status: 'COMPLETED', created_at: '2026-12-01T19:00:00Z', amount_money: { amount: 1000 } }, extra);

test('classify: volunteer Tap to Pay = card', () => {
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL' }), ctx), 'card');
});
test('classify: donation link order = online (item name, case-insensitive)', () => {
  assert.equal(classifyPayment(pay({ order_id: 'ORD_DON' }), ctx), 'online');
});
test('classify: other group payments and non-volunteer staff are not counted', () => {
  assert.equal(classifyPayment(pay({ order_id: 'ORD_BINGO' }), ctx), null);
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OWNER' }), ctx), null);
  assert.equal(classifyPayment(pay({}), ctx), null);
});
test('classify: only COMPLETED payments count', () => {
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL', status: 'FAILED' }), ctx), null);
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL', status: 'APPROVED' }), ctx), null);
});

test('record: refunds and fees kept; uncounted keeps product + item only', () => {
  const r = toRecord(pay({ team_member_id: 'TM_VOL', refunded_money: { amount: 200 }, processing_fee: [{ amount_money: { amount: 17 } }] }), 'card', ctx.orderItemNames);
  assert.deepEqual([r.amount, r.refunded, r.fee, r.tm, r.night], [1000, 200, 17, 'TM_VOL', '2026-12-01']);
  const u = toRecord(pay({ order_id: 'ORD_BINGO', application_details: { square_product: 'ONLINE_STORE' } }), null, ctx.orderItemNames);
  assert.equal(u.item, 'Bingo ticket');
  assert.equal(u.product, 'ONLINE_STORE');
  assert.equal(raisedPence([r, u]), 800);
});

const records = [
  { channel: 'card', night: '2026-12-01', amount: 1000, refunded: 0, fee: 17, at: '2026-12-01T19:00:00Z' },
  { channel: 'online', night: '2026-12-01', amount: 2000, refunded: 500, fee: 30, at: '2026-12-01T20:00:00Z' },
  { channel: 'online', night: '2026-11-20', amount: 1500, refunded: 0, fee: 25, at: '2026-11-20T12:00:00Z' },
  { channel: null, night: '2026-12-01', amount: 999, refunded: 0, fee: 0, at: '2026-12-01T10:00:00Z', product: 'SQUARE_POS' }
];
const nights = [
  { date: '2026-12-01', routeName: 'Route A', cash: 15000 },
  { date: '2026-12-02', routeName: 'Route B', cash: null }
];

test('report: totals by channel, refunds off, fees separate', () => {
  const rep = buildTakingsReport({ seasonYear: 2026, records, nights, today: '2026-12-02' });
  assert.deepEqual(
    [rep.totals.cash, rep.totals.card, rep.totals.online, rep.totals.total, rep.totals.fees, rep.totals.refunds, rep.totals.afterFees],
    [15000, 1000, 3000, 19000, 72, 500, 18928]
  );
  assert.deepEqual(rep.counts, { card: 1, online: 2 });
});

test('report: per night, cash-not-entered flagged, between-nights online kept apart', () => {
  const rep = buildTakingsReport({ seasonYear: 2026, records, nights, today: '2026-12-02' });
  assert.equal(rep.nights.length, 2);
  assert.deepEqual([rep.nights[0].cash, rep.nights[0].card, rep.nights[0].online, rep.nights[0].total], [15000, 1000, 1500, 17500]);
  assert.equal(rep.nights[1].cashEntered, false);
  assert.deepEqual(rep.betweenNights, [{ date: '2026-11-20', card: 0, online: 1500, total: 1500 }]);
  assert.equal(rep.betweenTotal, 1500);
});

test('report: running total is continuous by day and ends at the season total', () => {
  const rep = buildTakingsReport({ seasonYear: 2026, records, nights, today: '2026-12-02' });
  assert.equal(rep.daily[0].date, '2026-11-20');
  assert.equal(rep.daily[rep.daily.length - 1].date, '2026-12-02');
  assert.equal(rep.daily.length, 13);
  assert.equal(rep.daily[rep.daily.length - 1].cumulative, rep.totals.total);
});

test('report: not-counted payments listed for checking', () => {
  const rep = buildTakingsReport({ seasonYear: 2026, records, nights, today: '2026-12-02' });
  assert.equal(rep.uncountedCount, 1);
  assert.equal(rep.uncountedTotal, 999);
  assert.equal(rep.uncounted[0].product, 'SQUARE_POS');
});

test('report: empty season', () => {
  const rep = buildTakingsReport({ seasonYear: 2026, records: [], nights: [], today: '2026-12-02' });
  assert.equal(rep.totals.total, 0);
  assert.deepEqual(rep.daily, []);
});

// ---- Full sync against a mocked Square API + in-memory blob store ----
const { syncSquareTakings, readSummary, readSeason, rememberMemberIds } = await import('../netlify/lib/square-takings.js');
process.env.SQUARE_ACCESS_TOKEN = 'test';
const mem = new Map();
const blobStore = {
  async get(k) { return mem.has(k) ? JSON.parse(mem.get(k)) : null; },
  async setJSON(k, v) { mem.set(k, JSON.stringify(v)); }
};
const calls = [];
globalThis.fetch = async (url, opts) => {
  const u = new URL(url);
  calls.push(opts.method + ' ' + u.pathname);
  const send = (body) => ({ ok: true, status: 200, json: async () => body });
  if (u.pathname === '/v2/payments') {
    if (!u.searchParams.get('cursor')) {
      return send({ cursor: 'c2', payments: [
        { id: 'a', status: 'COMPLETED', created_at: '2026-12-01T19:00:00Z', amount_money: { amount: 500 }, team_member_id: 'TM_NEW' },
        { id: 'b', status: 'COMPLETED', created_at: '2026-12-02T00:30:00Z', amount_money: { amount: 2000 }, order_id: 'O1' }
      ] });
    }
    return send({ payments: [
      { id: 'c', status: 'COMPLETED', created_at: '2026-12-01T20:00:00Z', amount_money: { amount: 700 }, team_member_id: 'TM_REVOKED' },
      { id: 'd', status: 'COMPLETED', created_at: '2026-12-01T21:00:00Z', amount_money: { amount: 4000 }, order_id: 'O2' },
      { id: 'e', status: 'CANCELED', created_at: '2026-12-01T21:00:00Z', amount_money: { amount: 9999 }, team_member_id: 'TM_NEW' }
    ] });
  }
  if (u.pathname === '/v2/team-members/search') {
    return send({ team_members: [{ id: 'TM_NEW', reference_id: 'santa-volunteer-12' }, { id: 'TM_OWNER', is_owner: true }] });
  }
  if (u.pathname === '/v2/online-checkout/payment-links') {
    return send({ payment_links: [{ id: 'OTHER', url: 'https://square.link/u/x', order_id: 'TPL0' },
      { id: 'Q1', long_url: 'https://checkout.square.site/merchant/M/checkout/E4KKJFETD5BQZJYHETXWV6S2', order_id: 'TPL1' }] });
  }
  if (u.pathname === '/v2/orders/TPL1') return send({ order: { line_items: [{ name: 'Santa Sleigh Donation' }] } });
  if (u.pathname === '/v2/orders/batch-retrieve') {
    return send({ orders: [{ id: 'O1', line_items: [{ name: 'Santa Sleigh donation' }] }, { id: 'O2', line_items: [{ name: 'Bingo ticket' }] }] });
  }
  return { ok: false, status: 404, json: async () => ({ errors: [{ detail: 'unexpected ' + u.pathname }] }) };
};

await rememberMemberIds(['TM_REVOKED'], blobStore);
const first = await syncSquareTakings({ now: new Date('2026-12-02T09:00:00Z'), blobStore });
test('sync: classifies, pages through payments, stores season + summary', () => {
  assert.equal(first.changed, true);
  assert.equal(first.summary.seasonYear, 2026);
  assert.equal(first.summary.squareRaised, 500 + 2000 + 700); // TM_REVOKED still counts; bingo + cancelled don't
  assert.ok(!calls.includes('GET /v2/orders/TPL0'));
});
const season = await readSeason(2026, blobStore);
test('sync: 12:30am online donation filed under the night before', () => {
  const b = season.records.find((r) => r.id === 'b');
  assert.equal(b.channel, 'online');
  assert.equal(b.night, '2026-12-01');
  assert.equal(season.donationLink.found, true);
});
const second = await syncSquareTakings({ now: new Date('2026-12-02T09:15:00Z'), blobStore });
test('sync: unchanged total reports no change (no needless cache purge)', () => {
  assert.equal(second.changed, false);
});
const summaryNow = await readSummary(blobStore);
test('sync: summary readable for get-site-status', () => {
  assert.equal(summaryNow.squareRaised, 3200);
});

console.log('\n' + passed + ' checks passed (with sync)');
