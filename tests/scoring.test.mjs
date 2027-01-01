import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSeries, pricePick, score, rank, groupScores } from '../scripts/lib/scoring.mjs';
import { withRetry, isNotFound } from '../scripts/lib/yahoo.mjs';
import { assess } from '../scripts/lib/assess.mjs';

const chart = (closes, { currency = 'USD', tz = 'UTC', live, liveAt, end, dividends = [], splits = [] } = {}) => ({
  meta: { currency, exchangeTimezoneName: tz, regularMarketPrice: live, regularMarketTime: liveAt, currentTradingPeriod: end && { regular: { end } } },
  quotes: Object.entries(closes).map(([d, close]) => ({ date: new Date(d + 'T12:00:00Z'), close })),
  events: { dividends: dividends.map(([d, amount]) => ({ date: new Date(d + 'T12:00:00Z'), amount })), splits: splits.map((d) => ({ date: new Date(d + 'T12:00:00Z') })) },
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('one pick scores its own change; two picks score the simple average', () => {
  near(score([{ pct: 10 }]), 10);
  near(score([{ pct: 10 }, { pct: -4 }]), 3);
});
test('a pick whose market has not opened counts as 0%; no prices at all means no score', () => {
  near(score([{ pct: 10 }, { pct: null }]), 5);
  assert.equal(score([{ pct: null }]), null);
  assert.equal(score([]), null);
});
test('ties share a rank and the next rank is skipped; unscored players are unranked', () => {
  const r = rank([{ user_id: 'a', score: 5 }, { user_id: 'b', score: 9 }, { user_id: 'c', score: 5.001 }, { user_id: 'd', score: -2 }, { user_id: 'e', score: null }]);
  assert.deepEqual([...r.values()], [2, 1, 2, 4, null]);
});
test('start is the first close on or after the start date, even over a weekend', () => {
  const s = toSeries(chart({ '2027-01-08': 90, '2027-01-11': 100, '2027-01-12': 110 }));
  const p = pricePick(s, '2027-01-09', null);
  assert.equal(p.start_price_date, '2027-01-11'); near(p.pct, 10);
});
test('the latest available price counts while the market is open', () => {
  const now = Date.parse('2027-01-12T15:00:00Z');
  const s = toSeries(chart({ '2027-01-11': 100 }, { live: 105, liveAt: '2027-01-12T14:59:00Z', end: '2027-01-12T21:00:00Z' }), now);
  near(pricePick(s, '2027-01-11', null).pct, 5);
  const first = pricePick(s, '2027-01-12', null);
  assert.equal(first.start_provisional, true);
  // Next day the real close replaces the provisional start.
  const later = toSeries(chart({ '2027-01-11': 100, '2027-01-12': 104, '2027-01-13': 110 }));
  assert.equal(pricePick(later, '2027-01-12', null, first).start_price, 104);
});
test('results stop at the end date', () => {
  const s = toSeries(chart({ '2027-01-11': 100, '2027-01-12': 110, '2027-01-13': 500 }));
  near(pricePick(s, '2027-01-11', '2027-01-12').pct, 10);
});
test('missing, zero and blank prices are ignored', () => {
  const s = toSeries(chart({ '2027-01-11': 100, '2027-01-12': null, '2027-01-13': 0, '2027-01-14': NaN }));
  assert.equal(s.bars.length, 1);
  assert.equal(pricePick(s, '2027-02-01', null), null);
});
test('pence: same unit throughout, and a stray price in pounds is corrected', () => {
  const s = toSeries(chart({ '2027-01-11': 120, '2027-01-12': 121, '2027-01-13': 1.22, '2027-01-14': 126 }, { currency: 'GBp' }));
  assert.equal(s.bars[2].close, 122); near(pricePick(s, '2027-01-11', null).pct, 5);
});
test('a real crash in a pence share is not "corrected"', () => {
  const s = toSeries(chart({ '2027-01-11': 100, '2027-01-12': 100, '2027-01-13': 10, '2027-01-14': 9 }, { currency: 'GBp' }));
  near(pricePick(s, '2027-01-11', null).pct, -91);
});
test('pence and pounds are never compared with each other', () => {
  const s = toSeries(chart({ '2027-01-13': 1.5, '2027-01-14': 1.6 }, { currency: 'GBP' }));
  assert.equal(pricePick(s, '2027-01-11', null, { start_price: 120, start_price_date: '2027-01-11', price_currency: 'GBp', latest_price_date: '2027-01-12' }), null);
});
test('dividends count only in the with-dividends score, and only after the start', () => {
  const s = toSeries(chart({ '2027-01-11': 100, '2027-01-12': 102 }, { dividends: [['2027-01-11', 7], ['2027-01-12', 3]] }));
  const p = pricePick(s, '2027-01-11', null);
  near(p.pct, 2); near(p.pct_div, 5);
});
test('a dividend listed in pounds on a pence share is converted', () => {
  const s = toSeries(chart({ '2027-01-11': 500, '2027-01-12': 500 }, { currency: 'GBp', dividends: [['2027-01-12', 0.05]] }));
  near(pricePick(s, '2027-01-11', null).pct_div, 1);
});
test('a split cannot break a score: both prices come from the same adjusted series', () => {
  const before = pricePick(toSeries(chart({ '2027-01-11': 200, '2027-01-12': 220 })), '2027-01-11', null);
  const after = pricePick(toSeries(chart({ '2027-01-11': 20, '2027-01-12': 22, '2027-01-13': 22 }, { splits: ['2027-01-13'] })), '2027-01-11', null, before);
  near(after.pct, 10);
});
test('if Yahoo loses the starting day, the saved start is kept, but not across a split', () => {
  const prev = { start_price: 100, start_price_date: '2027-01-11', latest_price_date: '2027-01-12', price_currency: 'USD', start_provisional: false };
  near(pricePick(toSeries(chart({ '2027-01-13': 120 })), '2027-01-11', null, prev).pct, 20);
  assert.equal(pricePick(toSeries(chart({ '2027-01-13': 12 }, { splits: ['2027-01-13'] })), '2027-01-11', null, prev), null);
});
test('with-dividends ranking can differ from price-only', () => {
  const r = groupScores(['a', 'b'], [{ user_id: 'a', pct: 5, pct_div: 5 }, { user_id: 'b', pct: 4, pct_div: 7 }]);
  assert.deepEqual(r.map((x) => [x.rank, x.rank_div]), [[1, 2], [2, 1]]);
});
test('rate limits are retried and never treated as a bad ticker', async () => {
  const limit = new Error('Too Many Requests'), gone = new Error('No data found, symbol may be delisted');
  assert.equal(isNotFound(limit), false); assert.equal(isNotFound(gone), true);
  let n = 0; const waits = [];
  assert.equal(await withRetry(async () => { if (++n < 3) throw limit; return 'ok'; }, { wait: async (ms) => waits.push(ms) }), 'ok');
  assert.deepEqual(waits, [4000, 8000]);
});
test('tickers with no price, or no recent trade, are hidden', () => {
  const now = Date.parse('2027-01-31T00:00:00Z'), a = { category: 'us', name: 'X' };
  const q = (o) => ({ currency: 'USD', regularMarketPrice: 1, regularMarketTime: new Date(now - 864e5), ...o });
  assert.equal(assess(a, q(), {}, now).row.status, 'active');
  for (const bad of [undefined, q({ regularMarketPrice: 0 }), q({ regularMarketTime: new Date(now - 60 * 864e5) })]) assert.equal(assess(a, bad, {}, now).row.status, 'hidden');
});
