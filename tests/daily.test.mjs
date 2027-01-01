import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { makeDb, A, B } from './helpers.mjs';
import { startFake, SERVICE_KEY } from './fake-supabase.mjs';
import { runDaily } from '../scripts/lib/daily-job.mjs';

let db, as, id, fake, admin, gid;
const day = (n) => new Date(Date.UTC(2027, 1, 1 + n, 22, 17)).getTime(); // 1 Feb 2027 is a Monday
const iso = (n) => new Date(day(n)).toISOString().slice(0, 10);
const data = { 'AAPL': [100, 110, 120, 130], 'VOD.L': [80, 84, 76, 76], 'GC=F': [2000, 2000, 2000, 2000] };
let broken = new Set();
const chartAt = (n) => async (symbol) => {
  if (broken.has(symbol)) throw new Error('Too Many Requests');
  return { meta: { currency: symbol.endsWith('.L') ? 'GBp' : 'USD', exchangeTimezoneName: 'UTC' }, quotes: data[symbol].slice(0, n + 1).map((close, i) => ({ date: new Date(day(i)), close })), events: {} };
};
const run = (n) => runDaily({ db: admin, chart: chartAt(n), now: day(n), sleep: async () => {},
  quoteMany: async (s) => s.filter((x) => x === 'SONY').map((symbol) => ({ symbol, quoteType: 'EQUITY', longName: 'Sony Group', currency: 'USD', regularMarketPrice: 20, regularMarketTime: new Date(day(n)), fullExchangeName: 'NYSE' })) });
const view = async (u) => (await as(u)('select group_view($1) r', [gid]))[0].r.players;

before(async () => {
  ({ db, as, id } = await makeDb());
  fake = await startFake(db); admin = createClient(fake.url, SERVICE_KEY, { auth: { persistSession: false } });
  const r = (await as(A)(`select create_group('Gang','2099-01-01') r`))[0].r; gid = r.id;
  await as(B)('select join_group($1)', [r.code]);
  await as(A)('select set_picks($1,$2)', [gid, [await id('AAPL'), await id('VOD.L')]]);
  await as(B)('select set_picks($1,$2)', [gid, [await id('GC=F')]]);
  await db.query('update public.groups set start_date=$1, end_date=$2 where id=$3', ['2026-02-01', iso(2), gid]);
  await db.query('update public.groups set start_date=$1 where id=$2', [iso(0), gid]);
});
after(() => fake.close());

test('no scores before the start date', async () => {
  assert.equal((await run(-1)).groups, 0);
});
test('first run sets starting prices and 0% scores', async () => {
  const r = await run(0); assert.equal(r.status, 'success', JSON.stringify(r));
  const s = (await db.query('select score, rank from public.score_snapshots')).rows;
  assert.deepEqual(s.map((x) => [+x.score, x.rank]), [[0, 1], [0, 1]]);
});
test('scores average two picks, mixing pence and dollars safely; re-runs do not duplicate', async () => {
  await run(1); await run(1);
  const s = (await db.query('select user_id, score from public.score_snapshots where snap_date=$1 order by rank', [iso(1)])).rows;
  assert.equal(s.length, 2); assert.ok(Math.abs(+s[0].score - 7.5) < 1e-9); assert.equal(s[0].user_id, A);
});
test('a failed price keeps the last good one and is marked stale', async () => {
  broken = new Set(['AAPL']);
  const r = await run(2); assert.equal(r.status, 'partial');
  const p = (await db.query('select latest_price, stale from public.picks where stale')).rows;
  assert.deepEqual(p.map((x) => +x.latest_price), [110]);
  broken = new Set();
});
test('a ticker request is added if real, rejected if not, and postponed in an outage', async () => {
  await as(A)(`select request_ticker('SONY')`); await as(A)(`select request_ticker('NOPE')`);
  await runDaily({ db: admin, chart: chartAt(2), now: day(2), sleep: async () => {}, quoteMany: async () => { throw new Error('429'); } });
  assert.equal((await db.query(`select 1 from public.ticker_requests where status='pending'`)).rows.length, 2);
  await run(2);
  assert.deepEqual((await db.query('select ticker, status from public.ticker_requests order by id')).rows.map((x) => x.status), ['added', 'rejected']);
  assert.equal((await as(A)(`select symbol from search_assets('sony')`))[0].symbol, 'SONY');
});
test('after the end date the result freezes at the end-date close', async () => {
  const r = await run(3); assert.deepEqual(r.finalized, ['Gang']);
  const s = (await db.query('select user_id, score, rank, snap_date::text d from public.score_snapshots order by snap_date desc, rank limit 1')).rows[0];
  assert.equal(s.d, iso(2)); assert.ok(Math.abs(+s.score - 7.5) < 1e-9); // +20% and -5%
  assert.equal((await run(3)).groups, 0);
});
