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
  ownerMemberIds: new Set(['TM_OWNER']),
  donationItemNames: new Set(['make a donation', 'donation']),
  santaVariationIds: new Set(['VAR_SANTA_1']),
  orderItems: new Map([
    ['ORD_DON', [{ name: 'Make a Donation', variationId: null }]],
    ['ORD_SANTA', [{ name: '£1 Donation', variationId: 'VAR_SANTA_1' }]],
    ['ORD_BINGO', [{ name: 'Bingo ticket', variationId: 'VAR_BINGO' }]],
    ['ORD_CUSTOM', [{ name: '', variationId: null }]]
  ])
};
const pay = (extra) => Object.assign({ id: 'p', status: 'COMPLETED', created_at: '2026-12-01T19:00:00Z', amount_money: { amount: 1000 } }, extra);

test('classify: volunteer Tap to Pay = card', () => {
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL' }), ctx), 'card');
});
test('classify: "Make a Donation" (donation link) = online, case-insensitive', () => {
  assert.equal(classifyPayment(pay({ order_id: 'ORD_DON' }), ctx), 'online');
});
test('classify: Santa Sleigh category item counts, in person or online', () => {
  assert.equal(classifyPayment(pay({ order_id: 'ORD_SANTA', application_details: { square_product: 'SQUARE_POS' } }), ctx), 'card');
  assert.equal(classifyPayment(pay({ order_id: 'ORD_SANTA', application_details: { square_product: 'ONLINE_STORE' } }), ctx), 'online');
});
test('classify: taken by the account owner counts (custom amount or Santa item)', () => {
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OWNER', order_id: 'ORD_CUSTOM' }), ctx), 'card');
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OWNER' }), ctx), 'card');
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OWNER', order_id: 'ORD_SANTA' }), ctx), 'card');
});
test('classify: other group sales are not counted, even by the owner', () => {
  assert.equal(classifyPayment(pay({ order_id: 'ORD_BINGO' }), ctx), null);
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OWNER', order_id: 'ORD_BINGO' }), ctx), null);
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_OTHER_STAFF' }), ctx), null);
  assert.equal(classifyPayment(pay({}), ctx), null);
});
test('classify: only COMPLETED payments count', () => {
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL', status: 'FAILED' }), ctx), null);
  assert.equal(classifyPayment(pay({ team_member_id: 'TM_VOL', status: 'APPROVED' }), ctx), null);
});

test('record: refunds and fees kept; uncounted keeps product + item only', () => {
  const r = toRecord(pay({ team_member_id: 'TM_VOL', refunded_money: { amount: 200 }, processing_fee: [{ amount_money: { amount: 17 } }] }), 'card', ctx.orderItems);
  assert.deepEqual([r.amount, r.refunded, r.fee, r.tm, r.night], [1000, 200, 17, 'TM_VOL', '2026-12-01']);
  const u = toRecord(pay({ order_id: 'ORD_BINGO', application_details: { square_product: 'ONLINE_STORE' } }), null, ctx.orderItems);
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
const { syncSquareTakings, readSummary, readSeason, rememberMemberIds, categoryMatches, setCountFrom, readConfig, countFromFor } = await import('../netlify/lib/square-takings.js');
test('category match ignores emoji/punctuation, any position, whole words', () => {
  assert.equal(categoryMatches('🎅 Santa Sleigh 2026', 'Santa Sleigh'), true);
  assert.equal(categoryMatches('Santa Sleigh 2027', 'Santa Sleigh'), true);
  assert.equal(categoryMatches('santa-sleigh', 'Santa Sleigh'), true);
  assert.equal(categoryMatches('Bingo Night', 'Santa Sleigh'), false);
  assert.equal(categoryMatches('Santa Sleighbells', 'Santa Sleigh'), false);
});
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
        { id: 'a', status: 'COMPLETED', created_at: '2026-11-30T19:00:00Z', amount_money: { amount: 500 }, team_member_id: 'TM_NEW', order_id: 'O5a' },
        { id: 'b', status: 'COMPLETED', created_at: '2026-12-01T00:30:00Z', amount_money: { amount: 2000 }, order_id: 'O_MAKE' },
        { id: 'f', status: 'COMPLETED', created_at: '2026-11-30T16:40:00Z', amount_money: { amount: 100 }, team_member_id: 'TM_OWNER', order_id: 'O1', application_details: { square_product: 'SQUARE_POS' } },
        // An earlier event using the same items/link: before the 14 Nov "count from" date
        { id: 'old', status: 'COMPLETED', created_at: '2026-10-18T14:00:00Z', amount_money: { amount: 5000 }, order_id: 'O_MAKE' },
        { id: 'early13', status: 'COMPLETED', created_at: '2026-11-14T02:30:00Z', amount_money: { amount: 300 }, order_id: 'O_MAKE' }
      ] });
    }
    return send({ payments: [
      { id: 'c', status: 'COMPLETED', created_at: '2026-11-30T20:00:00Z', amount_money: { amount: 700 }, team_member_id: 'TM_REVOKED' },
      { id: 'd', status: 'COMPLETED', created_at: '2026-11-30T21:00:00Z', amount_money: { amount: 4000 }, order_id: 'O_BINGO', team_member_id: 'TM_OWNER' },
      { id: 'e', status: 'CANCELED', created_at: '2026-11-30T21:00:00Z', amount_money: { amount: 9999 }, team_member_id: 'TM_NEW' }
    ] });
  }
  if (u.pathname === '/v2/team-members/search') {
    return send({ team_members: [{ id: 'TM_NEW', reference_id: 'santa-volunteer-12' }, { id: 'TM_OWNER', is_owner: true }] });
  }
  if (u.pathname === '/v2/online-checkout/payment-links') {
    return send({ payment_links: [{ id: 'OTHER', url: 'https://square.link/u/x', order_id: 'TPL0' },
      { id: 'Q1', long_url: 'https://checkout.square.site/merchant/M/checkout/E4KKJFETD5BQZJYHETXWV6S2', order_id: 'TPL1' }] });
  }
  if (u.pathname === '/v2/orders/TPL1') return send({ order: { line_items: [{ name: 'Make a Donation' }] } });
  if (u.pathname === '/v2/orders/batch-retrieve') {
    return send({ orders: [
      { id: 'O_MAKE', line_items: [{ name: 'Make a Donation' }] },
      { id: 'O1', line_items: [{ name: '£1 Donation', catalog_object_id: 'VAR1' }] },
      { id: 'O_BINGO', line_items: [{ name: 'Bingo ticket', catalog_object_id: 'VARB' }] }
    ] });
  }
  if (u.pathname === '/v2/catalog/list' && u.searchParams.get('types') === 'CATEGORY') {
    return send({ objects: [{ id: 'CAT26', type: 'CATEGORY', category_data: { name: '🎅 Santa Sleigh 2026' } },
      { id: 'CATB', type: 'CATEGORY', category_data: { name: 'Bingo Night' } }] });
  }
  if (u.pathname === '/v2/catalog/list' && u.searchParams.get('types') === 'ITEM') {
    return send({ objects: [
      { id: 'ITEM1', type: 'ITEM', item_data: { name: '£1 Donation', reporting_category: { id: 'CAT26' }, variations: [{ id: 'VAR1', type: 'ITEM_VARIATION' }] } },
      { id: 'ITEMB', type: 'ITEM', item_data: { name: 'Bingo ticket', category_id: 'CATB', variations: [{ id: 'VARB', type: 'ITEM_VARIATION' }] } }
    ] });
  }
  if (u.pathname === '/v2/catalog/batch-retrieve') {
    // Deliberately no parent items in related_objects (the real-world gap).
    const body = JSON.parse(opts.body);
    return send({ objects: body.object_ids.map((id) => id.startsWith('ITEM')
      ? { id, type: 'ITEM', item_data: { category_id: 'CATB' } }
      : { id, type: 'ITEM_VARIATION', item_variation_data: { item_id: 'ITEMB' } }) });
  }
  return { ok: false, status: 404, json: async () => ({ errors: [{ detail: 'unexpected ' + u.pathname }] }) };
};

await rememberMemberIds(['TM_REVOKED'], blobStore);
const first = await syncSquareTakings({ now: new Date('2026-12-02T09:00:00Z'), blobStore });
test('sync: classifies, pages through payments, stores season + summary', () => {
  assert.equal(first.changed, true);
  assert.equal(first.summary.seasonYear, 2026);
  // volunteer £5 + Make a Donation £20 + owner's £1 Santa item + revoked volunteer £7;
  // owner's bingo sale and the cancelled payment don't count
  assert.equal(first.summary.squareRaised, 500 + 2000 + 100 + 700);
  assert.ok(!calls.includes('GET /v2/orders/TPL0'));
});
const season = await readSeason(2026, blobStore);
test('sync: 12:30am online donation filed under the night before; 4:40pm £1 on its own day', () => {
  const b = season.records.find((r) => r.id === 'b');
  assert.equal(b.channel, 'online');
  assert.equal(b.night, '2026-11-30');
  const f = season.records.find((r) => r.id === 'f');
  assert.equal(f.channel, 'card');
  assert.equal(f.night, '2026-11-30');
  const d = season.records.find((r) => r.id === 'd');
  assert.equal(d.channel, null);
  assert.equal(d.why, 'item not in a Santa Sleigh category · taken by you');
  assert.equal(season.donationLink.found, true);
});
test('count from: defaults to 14 Nov; earlier payments (other events) are left out entirely', () => {
  assert.equal(season.countFrom, '2026-11-14');
  assert.ok(!season.records.some((r) => r.id === 'old'));
  assert.ok(!season.records.some((r) => r.id === 'early13')); // 2:30am 14 Nov = night of 13 Nov
});
const second = await syncSquareTakings({ now: new Date('2026-12-02T09:15:00Z'), blobStore });
test('sync: unchanged total reports no change (no needless cache purge)', () => {
  assert.equal(second.changed, false);
});
const summaryNow = await readSummary(blobStore);
test('sync: summary readable for get-site-status', () => {
  assert.equal(summaryNow.squareRaised, 3300);
});

console.log('\n' + passed + ' checks passed (with sync)');

// ---- Catalog unreadable (e.g. token without ITEMS_READ): sync still completes ----
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const path = new URL(url).pathname;
  if (path.startsWith('/v2/catalog/')) {
    return { ok: false, status: 403, json: async () => ({ errors: [{ code: 'INSUFFICIENT_SCOPES', detail: 'The merchant has not authorized ITEMS_READ' }] }) };
  }
  return realFetch(url, opts);
};
const noCatalog = await syncSquareTakings({ now: new Date('2026-12-02T09:30:00Z'), blobStore });
const noCatalogSeason = await readSeason(2026, blobStore);
test('sync without catalog access: still completes, "... Donation" items count, error recorded', () => {
  assert.equal(noCatalog.summary.squareRaised, 3300);
  assert.equal(noCatalogSeason.records.find((r) => r.id === 'f').channel, 'card'); // £1 Donation by owner
  assert.equal(noCatalogSeason.records.find((r) => r.id === 'b').channel, 'online'); // Make a Donation
  assert.equal(noCatalogSeason.records.find((r) => r.id === 'd').channel, null); // bingo
  assert.match(noCatalogSeason.santaCategories.error, /ITEMS_READ/);
});
globalThis.fetch = realFetch;
await setCountFrom(2026, '2026-12-01', blobStore);
const later = await syncSquareTakings({ now: new Date('2026-12-02T10:00:00Z'), blobStore });
const laterSeason = await readSeason(2026, blobStore);
let badDate = null;
try { await setCountFrom(2026, '2025-11-14', blobStore); } catch (err) { badDate = err.message; }
const cfg = await readConfig(blobStore);
test('count from: admin can move it; out-of-season dates refused; other config kept', () => {
  assert.equal(laterSeason.countFrom, '2026-12-01');
  assert.deepEqual(laterSeason.records.map((r) => r.id).sort(), []); // all test payments were 30 Nov
  assert.equal(later.summary.squareRaised, 0);
  assert.match(badDate, /between 2026-08-01 and 2027-07-31/);
  assert.equal(countFromFor(cfg, 2026), '2026-12-01');
  assert.equal(countFromFor(cfg, 2027), '2027-11-14');
  assert.deepEqual(cfg.knownMemberIds, ['TM_REVOKED']);
});
console.log('\n' + passed + ' checks passed (with catalog fallback + count from)');
