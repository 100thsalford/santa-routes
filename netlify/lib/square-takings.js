// Square takings: copies the season's Santa Sleigh card/online payments out
// of Square into Netlify Blobs, and turns them (plus the cash totals typed
// in per route night) into the admin Takings report.
//
// What counts (everything else in the group's Square account is ignored):
//   - any payment for an item in a Square catalog category (regular or
//     reporting) whose name contains "Santa Sleigh" -- e.g. "🎅 Santa Sleigh
//     2026"; emoji/punctuation ignored; SQUARE_SANTA_CATEGORY changes the
//     words -- however and by whoever it was taken;
//   - the donation checkout link's own item ("Make a Donation", plus the
//     names read from the payment link; extra names can be added with
//     SQUARE_DONATION_ITEM_NAMES, comma-separated);
//   - anything taken in person by the Square account owner (Nathan), unless
//     every item on it is a catalog item outside the Santa categories (so
//     other group sales he rings up stay out; custom amounts count);
//   - anything taken in person by a volunteer team member: one created from
//     the portal (reference_id "santa-volunteer-<id>"), or any id ever stored
//     in volunteers.square_team_member_id (kept in the blob config, so
//     revoking someone's access doesn't drop their past payments).
// Channel: 'online' for the donation link and Square's online products,
// otherwise 'card' (taken in person: Tap to Pay, reader, etc.).
//
// Each payment is filed under a "night": its London date, with the day
// ending at 4am, so a 12:30am donation counts for the night before. Only
// nights from the season's "count from" date (default 14 Nov) are read:
// earlier payments in the account were for other events.
// "Raised" = amount minus refunds. Square's fees are reported separately.
//
// Stored in Blobs (store 'square-takings', keys prefixed by squareEnvKey()
// so sandbox/staging data never mixes with the real account) rather than
// Postgres: the daily sync then never wakes the database. Only amounts,
// times, channel and team member id are kept -- no card or buyer details.

import { getStore } from '@netlify/blobs';
import { squareFetch, squareEnvKey, squareConfigured } from './square.js';

const STORE_NAME = 'square-takings';
export const DAY_ENDS_AT_HOUR = 4;
export const DEFAULT_DONATION_LINK_ID = 'E4KKJFETD5BQZJYHETXWV6S2';
const VOLUNTEER_REF_PREFIX = 'santa-volunteer-';
export const DEFAULT_SANTA_CATEGORY_PREFIX = 'Santa Sleigh';
export const DEFAULT_DONATION_ITEM_NAMES = ['Make a Donation'];
// Square products that mean the buyer paid online, not in person.
const ONLINE_PRODUCTS = new Set(['ECOMMERCE_API', 'ONLINE_STORE']);
const UNCOUNTED_LIST_MAX = 50;

function store(blobStore) {
  return blobStore || getStore(STORE_NAME);
}

function key(name) {
  return squareEnvKey() + '/' + name;
}

// ---- Dates ----

function londonDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d); // YYYY-MM-DD
}

// London date a payment belongs to, with the day rolling over at 4am.
export function nightDateFor(isoTime) {
  const t = new Date(isoTime).getTime();
  return londonDate(new Date(t - DAY_ENDS_AT_HOUR * 3600000));
}

// Campaign season = 1 Aug to 31 Jul, named by its starting year.
export function seasonYearFor(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return m >= 8 ? y : y - 1;
}

export function seasonBounds(seasonYear) {
  return { from: seasonYear + '-08-01', to: (seasonYear + 1) + '-07-31' };
}

// ---- Classification ----

function norm(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function pence(money) {
  return money && Number.isFinite(Number(money.amount)) ? Number(money.amount) : 0;
}

// 'card' | 'online' | null (not a Santa Sleigh payment).
// orderItems: Map(order id -> [{ name, variationId }]).
// santaVariationIds: catalog variation ids of items in a Santa category.
// santaItemNames: names of items in a Santa category (matched as a backstop
// to the variation id, e.g. for an item recreated since the sale).
export function isSantaLine(li, santaVariationIds, santaItemNames) {
  return !!((li.variationId && santaVariationIds && santaVariationIds.has(li.variationId)) ||
    (li.name && santaItemNames && santaItemNames.has(norm(li.name))));
}

export function classifyPayment(p, { volunteerMemberIds, ownerMemberIds, donationItemNames, orderItems, santaVariationIds, santaItemNames }) {
  if (!p || p.status !== 'COMPLETED') return null;
  if (p.team_member_id && volunteerMemberIds.has(p.team_member_id)) return 'card';
  const items = (p.order_id && orderItems.get(p.order_id)) || [];
  if (items.some((li) => donationItemNames.has(norm(li.name)))) return 'online';
  const product = p.application_details && p.application_details.square_product;
  if (items.some((li) => isSantaLine(li, santaVariationIds, santaItemNames))) {
    return ONLINE_PRODUCTS.has(product) ? 'online' : 'card';
  }
  // Taken by the account owner: counts unless it's only for other
  // (non-Santa) catalog items. Custom amounts have no catalog id.
  if (p.team_member_id && ownerMemberIds && ownerMemberIds.has(p.team_member_id) && !ONLINE_PRODUCTS.has(product)) {
    const onlyOtherItems = items.length > 0 && items.every((li) => li.variationId);
    if (!onlyOtherItems) return 'card';
  }
  return null;
}

// The compact record we keep per payment.
// Plain-English reason a payment wasn't counted, for the "Not counted" list.
export function uncountedReason(p, { ownerMemberIds, volunteerMemberIds }) {
  if (!p.order_id) return 'no item details from Square';
  const product = p.application_details && p.application_details.square_product;
  const who = !p.team_member_id ? '' :
    ownerMemberIds && ownerMemberIds.has(p.team_member_id) ? 'taken by you' :
    volunteerMemberIds && volunteerMemberIds.has(p.team_member_id) ? 'taken by a portal volunteer' :
    'taken by a team member who isn\u2019t a portal volunteer';
  const where = ONLINE_PRODUCTS.has(product) ? 'online sale' : '';
  return ['item not in a Santa Sleigh category', who, where].filter(Boolean).join(' · ');
}

export function toRecord(p, channel, orderItems, ctx) {
  const rec = {
    id: p.id,
    at: p.created_at,
    night: nightDateFor(p.created_at),
    channel,
    amount: pence(p.amount_money),
    refunded: pence(p.refunded_money),
    fee: (p.processing_fee || []).reduce((s, f) => s + pence(f.amount_money), 0)
  };
  if (channel === 'card' && p.team_member_id) rec.tm = p.team_member_id;
  if (!channel) {
    // Only for the "Not counted" check list, so a mismatch can be spotted.
    rec.product = (p.application_details && p.application_details.square_product) || p.source_type || null;
    const items = (p.order_id && orderItems.get(p.order_id)) || [];
    if (items.length) rec.item = String(items[0].name || '').slice(0, 80) || undefined;
    if (ctx) rec.why = uncountedReason(p, ctx);
  }
  return rec;
}

export function raisedPence(records) {
  return records.filter((r) => r.channel).reduce((s, r) => s + r.amount - r.refunded, 0);
}

// ---- Square reads ----

async function listPayments(beginTime, endTime) {
  const out = [];
  let cursor;
  do {
    const q = new URLSearchParams({ begin_time: beginTime, end_time: endTime, sort_order: 'ASC', limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const data = await squareFetch('/v2/payments?' + q.toString(), 'GET');
    out.push(...(data.payments || []));
    cursor = data.cursor;
  } while (cursor && out.length < 20000);
  return out;
}

// { volunteers: [ids created from the portal], owners: [account owner id] }
async function teamMemberIds() {
  const volunteers = [];
  const owners = [];
  let cursor;
  do {
    const data = await squareFetch('/v2/team-members/search', 'POST', { limit: 200, cursor });
    for (const m of data.team_members || []) {
      if (m.is_owner) owners.push(m.id);
      else if (String(m.reference_id || '').startsWith(VOLUNTEER_REF_PREFIX)) volunteers.push(m.id);
    }
    cursor = data.cursor;
  } while (cursor);
  return { volunteers, owners };
}

function lineItemNames(order) {
  return ((order && order.line_items) || []).map((li) => li.name).filter(Boolean);
}

function lineItems(order) {
  return ((order && order.line_items) || []).map((li) => ({ name: li.name || '', variationId: li.catalog_object_id || null }));
}

// Item names on the donation link's own order, e.g. "Donation".
async function donationLinkItemNames(linkId) {
  let cursor;
  do {
    const q = new URLSearchParams({ limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const data = await squareFetch('/v2/online-checkout/payment-links?' + q.toString(), 'GET');
    for (const link of data.payment_links || []) {
      const urls = [link.url, link.long_url].filter(Boolean).join(' ');
      if (link.id === linkId || urls.includes(linkId)) {
        const names = [];
        if (link.order_id) {
          const o = await squareFetch('/v2/orders/' + encodeURIComponent(link.order_id), 'GET');
          names.push(...lineItemNames(o.order));
        }
        return { found: true, names };
      }
    }
    cursor = data.cursor;
  } while (cursor);
  return { found: false, names: [] };
}

async function orderItemsFor(orderIds) {
  const map = new Map();
  for (let i = 0; i < orderIds.length; i += 100) {
    const data = await squareFetch('/v2/orders/batch-retrieve', 'POST', { order_ids: orderIds.slice(i, i + 100) });
    for (const o of data.orders || []) map.set(o.id, lineItems(o));
  }
  return map;
}

// Category names are compared on letters and digits only, so emoji and
// punctuation don't matter: "🎅 Santa Sleigh 2026" matches "Santa Sleigh".
export function categoryMatches(name, wanted) {
  const clean = (x) => norm(x).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const w = clean(wanted);
  return !!w && (' ' + clean(name) + ' ').includes(' ' + w + ' ');
}

// Ids of the Santa Sleigh categories (regular or reporting) -- any whose
// name contains the wanted words.
async function santaCategoryIds(prefix) {
  const ids = new Set();
  let cursor;
  do {
    const q = new URLSearchParams({ types: 'CATEGORY' });
    if (cursor) q.set('cursor', cursor);
    const data = await squareFetch('/v2/catalog/list?' + q.toString(), 'GET');
    for (const o of data.objects || []) {
      if (categoryMatches(o.category_data && o.category_data.name, prefix)) ids.add(o.id);
    }
    cursor = data.cursor;
  } while (cursor);
  return ids;
}

function itemCategoryIds(item) {
  const d = (item && item.item_data) || {};
  const ids = (d.categories || []).map((c) => c.id);
  if (d.category_id) ids.push(d.category_id);
  if (d.reporting_category && d.reporting_category.id) ids.push(d.reporting_category.id);
  return ids;
}

// Every live item in a Santa category: { variationIds, itemNames }.
// Reads the whole item list (a small catalogue), so it doesn't depend on
// Square returning parent items alongside variations.
export async function santaCatalogItems(categoryIds) {
  const variationIds = new Set();
  const itemNames = new Set();
  if (!categoryIds.size) return { variationIds, itemNames };
  let cursor;
  do {
    const q = new URLSearchParams({ types: 'ITEM' });
    if (cursor) q.set('cursor', cursor);
    const data = await squareFetch('/v2/catalog/list?' + q.toString(), 'GET');
    for (const item of data.objects || []) {
      if (item.type !== 'ITEM' || !itemCategoryIds(item).some((id) => categoryIds.has(id))) continue;
      variationIds.add(item.id);
      if (item.item_data && item.item_data.name) itemNames.add(norm(item.item_data.name));
      for (const v of (item.item_data && item.item_data.variations) || []) variationIds.add(v.id);
    }
    cursor = data.cursor;
  } while (cursor);
  return { variationIds, itemNames };
}

// Which of these catalog variation ids belong to an item in a Santa
// category. Deleted items are included, so last month's sales still count
// after an item is tidied away.
export async function santaVariationsAmong(variationIds, categoryIds) {
  const out = new Set();
  if (!variationIds.length || !categoryIds.size) return out;
  for (let i = 0; i < variationIds.length; i += 1000) {
    const data = await squareFetch('/v2/catalog/batch-retrieve', 'POST', {
      object_ids: variationIds.slice(i, i + 1000),
      include_related_objects: true,
      include_deleted_objects: true
    });
    const items = new Map();
    for (const o of [...(data.objects || []), ...(data.related_objects || [])]) {
      if (o.type === 'ITEM') items.set(o.id, o);
    }
    // Parent items Square didn't send alongside: fetch them directly.
    const missing = Array.from(new Set((data.objects || [])
      .map((o) => o.type === 'ITEM_VARIATION' && o.item_variation_data && o.item_variation_data.item_id)
      .filter((id) => id && !items.has(id))));
    if (missing.length) {
      const more = await squareFetch('/v2/catalog/batch-retrieve', 'POST', { object_ids: missing, include_deleted_objects: true });
      for (const o of more.objects || []) if (o.type === 'ITEM') items.set(o.id, o);
    }
    for (const o of data.objects || []) {
      // An order line can point at the item itself or at one of its variations.
      const item = o.type === 'ITEM' ? o : items.get(o.item_variation_data && o.item_variation_data.item_id);
      if (item && itemCategoryIds(item).some((id) => categoryIds.has(id))) out.add(o.id);
    }
  }
  return out;
}

// ---- Sync ----

export async function readConfig(blobStore) {
  return (await store(blobStore).get(key('config'), { type: 'json' })) || { knownMemberIds: [] };
}

// Remembers every volunteer team member id we've seen (from the database,
// passed in by admin-takings), so revoking access later keeps their
// payments counted. Returns the merged list.
export async function rememberMemberIds(ids, blobStore) {
  const config = await readConfig(blobStore);
  const merged = Array.from(new Set([...(config.knownMemberIds || []), ...ids.filter(Boolean)])).sort();
  if (merged.length !== (config.knownMemberIds || []).length) {
    await store(blobStore).setJSON(key('config'), { ...config, knownMemberIds: merged });
  }
  return merged;
}

// First night (YYYY-MM-DD) whose Square payments count, per season. Earlier
// payments in the same Square account were for other events. Defaults to
// 14 November of the season's starting year (Nathan's 2026 choice); the
// admin can change it on the Takings tab.
export function defaultCountFrom(seasonYear) {
  return seasonYear + '-11-14';
}

export function countFromFor(config, seasonYear) {
  const v = config && config.countFrom && config.countFrom[String(seasonYear)];
  return /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : defaultCountFrom(seasonYear);
}

export async function setCountFrom(seasonYear, date, blobStore) {
  const { from, to } = seasonBounds(seasonYear);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || date < from || date > to) {
    throw new Error('Pick a date between ' + from + ' and ' + to);
  }
  const config = await readConfig(blobStore);
  const countFrom = Object.assign({}, config.countFrom, { [String(seasonYear)]: date });
  await store(blobStore).setJSON(key('config'), { ...config, countFrom });
  return date;
}

export async function readSeason(seasonYear, blobStore) {
  return store(blobStore).get(key('season-' + seasonYear), { type: 'json' });
}

export async function readSummary(blobStore) {
  return store(blobStore).get(key('summary'), { type: 'json' });
}

// Re-reads the whole season from Square (a few hundred payments at most, so
// a full pass is cheap) -- that also picks up late refunds, fees and
// payments taken offline, which Square can report up to 72 hours late.
// Returns { changed, summary }; `changed` = the public total moved.
export async function syncSquareTakings({ now = new Date(), blobStore } = {}) {
  if (!squareConfigured()) throw new Error('Square is not connected (SQUARE_ACCESS_TOKEN is not set)');
  const seasonYear = seasonYearFor(londonDate(now));
  const config = await readConfig(blobStore);

  const linkId = process.env.SQUARE_DONATION_LINK_ID || DEFAULT_DONATION_LINK_ID;
  const extraNames = String(process.env.SQUARE_DONATION_ITEM_NAMES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const categoryPrefix = process.env.SQUARE_SANTA_CATEGORY || DEFAULT_SANTA_CATEGORY_PREFIX;

  // From the "count from" night to the end of the season, in UTC, with an
  // hour's margin either side for BST (the night filter below is exact).
  const countFrom = countFromFor(config, seasonYear);
  const [payments, members, link, categories] = await Promise.all([
    listPayments(countFrom + 'T02:00:00Z', (seasonYear + 1) + '-08-01T05:00:00Z'),
    teamMemberIds(),
    donationLinkItemNames(linkId).catch((err) => {
      console.error('square-takings: payment link lookup failed:', err.message);
      return { found: false, names: [], error: err.message };
    }),
    // Needs ITEMS_READ. If the catalog can't be read, carry on without it
    // (see the fallback below) rather than failing the whole sync.
    santaCategoryIds(categoryPrefix).then((ids) => ({ ids, error: null })).catch((err) => {
      console.error('square-takings: catalog categories unavailable:', err.message);
      return { ids: new Set(), error: err.message };
    })
  ]);
  const categoryIds = categories.ids;

  const volunteerMemberIds = new Set([...members.volunteers, ...(config.knownMemberIds || [])]);
  const ownerMemberIds = new Set(members.owners);
  const donationItemNames = new Set([...DEFAULT_DONATION_ITEM_NAMES, ...link.names, ...extraNames].map(norm));

  const completed = payments.filter((p) => p.status === 'COMPLETED');
  const needOrders = Array.from(new Set(completed
    .filter((p) => p.order_id && !(p.team_member_id && volunteerMemberIds.has(p.team_member_id)))
    .map((p) => p.order_id)));
  const orderItems = await orderItemsFor(needOrders);
  const variationIds = Array.from(new Set(Array.from(orderItems.values()).flat().map((li) => li.variationId).filter(Boolean)));
  let catalogError = categories.error;
  let santaVariationIds = new Set();
  let santaItemNames = new Set();
  try {
    const live = await santaCatalogItems(categoryIds);
    santaVariationIds = live.variationIds;
    santaItemNames = live.itemNames;
    // Items sold earlier but since deleted aren't in the live list.
    const unknown = variationIds.filter((id) => !santaVariationIds.has(id));
    for (const id of await santaVariationsAmong(unknown, categoryIds)) santaVariationIds.add(id);
  } catch (err) {
    console.error('square-takings: catalog items unavailable:', err.message);
    catalogError = catalogError || err.message;
  }
  // Fallback when the catalog can't be read, or no Santa category is found:
  // treat items named "... Donation" (e.g. "£5 Donation") as Santa items, so
  // in-person donations still count.
  if (catalogError || !categoryIds.size) {
    for (const list of orderItems.values()) {
      for (const li of list) if (li.variationId && /donation/i.test(li.name)) santaVariationIds.add(li.variationId);
    }
  }

  const { to } = seasonBounds(seasonYear);
  const from = countFrom;
  const ctx = { volunteerMemberIds, ownerMemberIds, donationItemNames, orderItems, santaVariationIds, santaItemNames };
  const records = completed
    .map((p) => toRecord(p, classifyPayment(p, ctx), orderItems, ctx))
    .filter((r) => r.night >= from && r.night <= to);

  const syncedAt = now.toISOString();
  const squareRaised = raisedPence(records);
  const previous = await readSummary(blobStore);

  await store(blobStore).setJSON(key('season-' + seasonYear), {
    seasonYear, syncedAt, countFrom, records,
    donationLink: { id: linkId, found: link.found, itemNames: Array.from(donationItemNames) },
    santaCategories: { prefix: categoryPrefix, found: categoryIds.size, items: santaItemNames.size, error: catalogError || null }
  });
  const summary = { seasonYear, squareRaised, syncedAt };
  await store(blobStore).setJSON(key('summary'), summary);

  const changed = !previous || previous.seasonYear !== seasonYear || previous.squareRaised !== squareRaised;
  return { changed, summary };
}

// ---- Report ----

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// nights: [{ date, routeName, cash (pence, or null = not entered) }]
// All amounts in the result are pence.
export function buildTakingsReport({ seasonYear, records, nights, today, syncedAt, donationLink }) {
  const counted = records.filter((r) => r.channel);
  const byNight = new Map();
  for (const n of nights) {
    if (!byNight.has(n.date)) byNight.set(n.date, { date: n.date, routes: [], cash: 0, cashEntered: false, card: 0, online: 0 });
    const row = byNight.get(n.date);
    row.routes.push(n.routeName);
    if (n.cash != null) { row.cash += n.cash; row.cashEntered = true; }
  }

  const between = new Map();
  const counts = { card: 0, online: 0 };
  for (const r of counted) {
    const v = r.amount - r.refunded;
    counts[r.channel]++;
    let row = byNight.get(r.night);
    if (!row) {
      if (!between.has(r.night)) between.set(r.night, { date: r.night, card: 0, online: 0 });
      row = between.get(r.night);
    }
    row[r.channel] += v;
  }

  const nightRows = Array.from(byNight.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  nightRows.forEach((n) => { n.total = n.cash + n.card + n.online; });
  const betweenRows = Array.from(between.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  betweenRows.forEach((n) => { n.total = n.card + n.online; });

  const totals = { cash: 0, card: 0, online: 0, fees: 0, refunds: 0 };
  nightRows.forEach((n) => { totals.cash += n.cash; totals.card += n.card; totals.online += n.online; });
  betweenRows.forEach((n) => { totals.card += n.card; totals.online += n.online; });
  counted.forEach((r) => { totals.fees += r.fee; totals.refunds += r.refunded; });
  totals.total = totals.cash + totals.card + totals.online;
  totals.afterFees = totals.total - totals.fees;
  const betweenTotal = betweenRows.reduce((s, n) => s + n.total, 0);

  // Day-by-day series for the running-total chart: every day from the first
  // takings to today (or the last night, if that's later), cash on its night.
  const perDay = new Map();
  const bump = (date, ch, v) => {
    if (!perDay.has(date)) perDay.set(date, { cash: 0, card: 0, online: 0 });
    perDay.get(date)[ch] += v;
  };
  nightRows.forEach((n) => { if (n.cash) bump(n.date, 'cash', n.cash); });
  counted.forEach((r) => bump(r.night, r.channel, r.amount - r.refunded));
  const days = Array.from(perDay.keys()).sort();
  const daily = [];
  if (days.length) {
    const lastNight = nightRows.length ? nightRows[nightRows.length - 1].date : days[days.length - 1];
    let end = today < lastNight ? today : lastNight;
    if (end < days[days.length - 1]) end = days[days.length - 1];
    let running = 0;
    for (let d = days[0]; d <= end && daily.length < 400; d = addDays(d, 1)) {
      const v = perDay.get(d) || { cash: 0, card: 0, online: 0 };
      running += v.cash + v.card + v.online;
      daily.push({ date: d, cash: v.cash, card: v.card, online: v.online, cumulative: running });
    }
  }

  const uncountedAll = records.filter((r) => !r.channel);
  const uncounted = uncountedAll.slice(-UNCOUNTED_LIST_MAX).reverse()
    .map((r) => ({ at: r.at, amount: r.amount - r.refunded, product: r.product || null, item: r.item || null, why: r.why || null }));

  return {
    seasonYear, syncedAt: syncedAt || null, dayEndsAtHour: DAY_ENDS_AT_HOUR,
    totals, counts, nights: nightRows, betweenNights: betweenRows, betweenTotal, daily,
    uncounted, uncountedCount: uncountedAll.length,
    uncountedTotal: uncountedAll.reduce((s, r) => s + r.amount - r.refunded, 0),
    donationLink: donationLink || null
  };
}
