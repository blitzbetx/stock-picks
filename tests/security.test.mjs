import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, A, B, C, inDays } from './helpers.mjs';

let db, as, id, alice, bob, carol, anon, service, gid, code, gold, aapl, gl9;
const denied = (p) => assert.rejects(p, /permission denied/);
before(async () => {
  ({ db, as, id } = await makeDb());
  [alice, bob, carol, anon, service] = [as(A), as(B), as(C), as(null), as('service')];
  [gold, aapl, gl9] = [await id('GC=F'), await id('AAPL'), await id('GL9.IR')];
  ({ id: gid, code } = (await alice(`select create_group('Friends', $1, $2) r`, [inDays(3), inDays(60)]))[0].r);
});
const pick = (who, ids) => who('select set_picks($1,$2)', [gid, ids]);
const start = (d) => db.query('update public.groups set start_date=$1 where id=$2', [d, gid]);

test('group code is 6 unambiguous characters', () => assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/));

test('anonymous visitors can read nothing', async () => {
  for (const t of ['profiles','groups','group_members','assets','asset_prices','picks','score_snapshots','ticker_requests','email_log','job_runs','join_attempts'])
    await denied(anon(`select * from public.${t}`));
  await denied(anon(`select search_assets('a')`));
  await denied(anon(`select join_group('AAAAAA')`));
});

test('players cannot list groups or codes before joining', async () => {
  assert.deepEqual(await bob('select * from public.groups'), []);
  assert.deepEqual(await bob('select * from public.group_members'), []);
  await assert.rejects(bob('select group_view($1)', [gid]), /not found/);
});

test('joining works with a lower-case code, wrong codes are limited', async () => {
  assert.equal((await bob('select join_group($1) r', [code.toLowerCase()]))[0].r.id, gid);
  for (let i = 0; i < 10; i++) assert.match((await carol(`select join_group('ZZZZZZ') r`))[0].r.error, /match/);
  assert.match((await carol('select join_group($1) r', [code]))[0].r.error, /Too many/);
  assert.equal((await carol('select * from public.group_members')).length, 0);
});

test('profiles: own only, and only username and email switch are editable', async () => {
  assert.deepEqual((await alice('select username from public.profiles')).map((r) => r.username), ['alice']);
  await bob(`update public.profiles set username='hacked' where id=$1`, [A]);
  assert.equal((await alice('select username from public.profiles'))[0].username, 'alice');
  await denied(bob(`update public.profiles set id=$1`, [C]));
  await bob('update public.profiles set monthly_email=false');
  await assert.rejects(bob(`update public.profiles set username='ALICE'`), /duplicate/);
});

test('emails are unreachable', async () => {
  await denied(bob('select email from auth.users'));
  const v = JSON.stringify(await bob('select group_view($1)', [gid]));
  assert.ok(v.includes('alice') && !v.includes('@'));
});

test('picks: 1 or 2, distinct, available, changeable before lock', async () => {
  await pick(alice, [gold, aapl]);
  await pick(alice, [gl9]);
  await pick(alice, [gold, gl9]);
  await assert.rejects(pick(alice, []), /1 or 2/);
  await assert.rejects(pick(alice, [gold, aapl, gl9]), /1 or 2/);
  await assert.rejects(pick(alice, [gold, gold]), /different/);
  await assert.rejects(pick(alice, [await id('DEAD')]), /available/);
  await assert.rejects(pick(carol, [gold]), /not in this group/);
  assert.equal((await alice('select * from public.picks')).length, 2);
});

test('the tables cannot be written directly', async () => {
  for (const q of [`insert into public.picks (group_id,user_id,slot,asset_id) values ('${gid}','${B}',1,1)`,
    `update public.picks set asset_id=1`, 'delete from public.picks',
    `update public.groups set start_date='2099-01-01'`, `insert into public.group_members values ('${gid}','${C}')`,
    `insert into public.score_snapshots (group_id,user_id,snap_date,score) values ('${gid}','${B}','2027-01-01',999)`,
    `update public.assets set name='x'`, `insert into public.ticker_requests (user_id,ticker) values ('${A}','X')`])
    await denied(bob(q));
  for (const t of ['email_log', 'job_runs', 'join_attempts']) await denied(bob(`select * from public.${t}`));
});

test("other players' picks stay hidden until the lock", async () => {
  assert.equal((await bob('select * from public.picks')).length, 0);
  const row = (await bob('select group_view($1) r', [gid]))[0].r.players.find((p) => p.username === 'alice');
  assert.equal(row.picks, null);
  assert.equal(row.pick_count, 2);
});

test('lock time is midnight in Dublin, in winter and summer', async () => {
  const r = (await db.query(`select private.lock_time('2027-01-15') w, private.lock_time('2027-07-15') s`)).rows[0];
  assert.equal(r.w.toISOString(), '2027-01-15T00:00:00.000Z');
  assert.equal(r.s.toISOString(), '2027-07-14T23:00:00.000Z');
});

test('after the lock: picks visible to members, frozen, and joining closed', async () => {
  await start(inDays(-1));
  assert.equal((await bob('select * from public.picks')).length, 2);
  assert.equal((await carol('select * from public.picks')).length, 0);
  await assert.rejects(pick(alice, [aapl]), /locked/);
  await db.exec('delete from public.join_attempts');
  assert.match((await carol('select join_group($1) r', [code]))[0].r.error, /closed/);
  assert.equal((await bob('select group_view($1) r', [gid]))[0].r.players.find((p) => p.username === 'alice').picks.length, 2);
  await start(inDays(3));
});

test('group dates are validated', async () => {
  await assert.rejects(alice(`select create_group('Xx',$1)`, [inDays(-1)]), /tomorrow/);
  await assert.rejects(alice(`select create_group('Xx',$1,$1)`, [inDays(5)]), /after/);
});

test('the same monthly email can only be logged once', async () => {
  const q = `insert into public.email_log (user_id,group_id,month) values ($1,$2,'2027-02-01')`;
  await service(q, [A, gid]);
  await assert.rejects(service(q, [A, gid]), /duplicate/);
});

test('a zero or blank price is refused', async () => {
  await assert.rejects(service(`insert into public.asset_prices (asset_id,price,price_date,currency) values ($1,0,now(),'USD')`, [gold]), /check/);
  await assert.rejects(service(`insert into public.asset_prices (asset_id,price,price_date,currency) values ($1,null,now(),'USD')`, [gold]), /null/);
});

test('ticker requests: validated, private, no duplicates', async () => {
  await alice(`select request_ticker('sony')`); await alice(`select request_ticker('SONY')`);
  assert.equal((await alice('select * from public.ticker_requests')).length, 1);
  assert.equal((await bob('select * from public.ticker_requests')).length, 0);
  await assert.rejects(alice(`select request_ticker('<script>')`), /ticker/);
});

const search = async (q, cat = null) => (await alice('select symbol from search_assets($1,$2)', [q, cat])).map((r) => r.symbol);
test('search: exact tickers, major companies, typos, listings and filters', async () => {
  assert.deepEqual((await search('apple')).slice(0, 2), ['AAPL', 'APLE']);
  assert.equal((await search('gold'))[0], 'GC=F');
  assert.equal((await search('Glambia'))[0], 'GL9.IR');
  assert.match((await search('vodafnoe'))[0], /^VOD/);
  assert.deepEqual((await search('vod')).sort(), ['VOD', 'VOD.L']);
  assert.deepEqual(await search('vod', 'uk'), ['VOD.L']);
  assert.deepEqual(await search('dead'), []);
  assert.deepEqual(await search('%'), []);
  assert.deepEqual(await search(''), ['GC=F', 'AAPL']);
});

test('sign-up: bad or taken usernames are refused by the database', async () => {
  const add = (n, u) => db.query('insert into auth.users values (gen_random_uuid(),$1,$2)', [n, { username: u }]);
  await assert.rejects(add('x@x.x', 'Alice'), /duplicate/);
  await assert.rejects(add('x@x.x', 'a b'), /check/);
  assert.equal((await anon(`select username_available('ALICE') r`))[0].r, false);
  assert.equal((await anon(`select username_available('dave') r`))[0].r, true);
});
