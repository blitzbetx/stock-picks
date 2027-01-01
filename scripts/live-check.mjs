// Tests the real database with two temporary users and real prices, then removes everything it made.
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { adminClient, ok } from './lib/db.mjs';
import { runDaily } from './lib/daily-job.mjs';
import { chart, quoteMany, sleep } from './lib/yahoo.mjs';
import { SUPABASE_KEY } from '../site/js/config.js';
import { MANDATORY } from './lib/curated.mjs';

const admin = adminClient(), key = process.env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY;
const client = () => createClient(process.env.SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
const tag = randomBytes(4).toString('hex'), users = [], groups = [];
let failed = 0;
const check = (name, pass, extra = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra && ` (${extra})`}`); };
const blocked = ({ data, error }) => !!error || !data?.length;
const date = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function player(n) {
  const email = `check-${tag}-${n}@stock-picks-check.invalid`, password = randomBytes(18).toString('base64url');
  const u = ok(await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { username: `check_${tag}_${n}` } })).user;
  users.push(u.id);
  const c = client(); ok(await c.auth.signInWithPassword({ email, password }));
  return { c, id: u.id, email };
}
try {
  const a = await player(1), b = await player(2), anon = client();
  for (const t of ['profiles', 'groups', 'group_members', 'assets', 'asset_prices', 'picks', 'score_snapshots', 'ticker_requests', 'email_log', 'job_runs', 'join_attempts'])
    check(`signed-out visitor can't read ${t}`, !!(await anon.from(t).select('*').limit(1)).error);

  const assets = {};
  for (const s of [...MANDATORY, 'GLDM']) {
    const q = s === 'GL9.IR' ? 'Glambia' : s, hit = ok(await a.c.rpc('search_assets', { q })).find((r) => r.symbol === s);
    if (hit) assets[s] = hit.id;
    if (s !== 'GLDM') check(`search "${q}" finds ${s}`, !!hit);
  }
  const symbols = [...MANDATORY, 'GLDM'];
  for (let i = 0; i < 4; i++) {
    const g = ok(await a.c.rpc('create_group', { p_name: `Check ${tag} ${i}`, p_start: date(3) })); groups.push(g.id);
    if (!i) {
      check("B can't see A's group before joining", blocked(await b.c.from('groups').select('*')));
      check('a wrong code is refused', !!ok(await b.c.rpc('join_group', { p_code: '000000' })).error);
    }
    check(`B joins group ${i + 1} by code`, ok(await b.c.rpc('join_group', { p_code: g.code })).id === g.id);
    ok(await a.c.rpc('set_picks', { p_group: g.id, p_assets: [assets[symbols[i * 2]], assets[symbols[i * 2 + 1]]] }));
  }
  const g = groups[0];
  ok(await b.c.rpc('set_picks', { p_group: g, p_assets: [assets['GC=F']] }));
  check("B can't see A's picks before the lock", ok(await b.c.from('picks').select('user_id')).every((p) => p.user_id === b.id));
  const shown = ok(await b.c.rpc('group_view', { p_group: g }));
  check('the leaderboard hides them too', shown.players.find((p) => !p.is_me).picks === null);
  check('no email address is shown to other players', !JSON.stringify(shown).includes('@'));
  check("B can't read A's profile", blocked(await b.c.from('profiles').select('*').eq('id', a.id)));
  await b.c.from('profiles').update({ username: 'hacked' }).eq('id', a.id);
  check("B can't change A's profile", ok(await a.c.from('profiles').select('username').single()).username !== 'hacked');
  check("B can't change picks directly", !!(await b.c.from('picks').update({ asset_id: 1 }).eq('user_id', a.id)).error);
  check("B can't invent a score", !!(await b.c.from('score_snapshots').insert({ group_id: g, user_id: b.id, snap_date: date(0), score: 999 })).error);
  check('three picks are refused', !!(await b.c.rpc('set_picks', { p_group: g, p_assets: [1, 2, 3] })).error);

  ok(await admin.from('groups').update({ start_date: date(-20) }).in('id', groups));
  check('picks are refused after the lock', !!(await b.c.rpc('set_picks', { p_group: g, p_assets: [assets.NKE] })).error);
  check("A's picks are visible after the lock", ok(await b.c.from('picks').select('user_id').eq('group_id', g)).some((p) => p.user_id === a.id));

  const run = await runDaily({ db: admin, chart, quoteMany, sleep });
  check('daily job succeeds', run.status === 'success', run.error || run.stale.join('; '));
  for (const id of groups) for (const p of ok(await a.c.rpc('group_view', { p_group: id })).players.filter((x) => x.is_me)) {
    for (const k of p.picks) check(`${k.symbol} has real prices`, k.start_price > 0 && k.latest_price > 0, `${k.start_price} on ${k.start_price_date} -> ${k.latest_price} ${k.currency} on ${k.latest_price_date}, ${k.pct?.toFixed(2)}%`);
    const mean = p.picks.reduce((n, k) => n + (k.latest_price / k.start_price - 1) * 100, 0) / p.picks.length;
    check('score is the average of the picks', Math.abs(mean - p.score) < 1e-6, `${p.score?.toFixed(2)}%`);
  }
} catch (e) { failed++; console.error('STOPPED:', e.message); } finally {
  const wiped = groups.length ? await admin.from('groups').delete().in('id', groups) : {};
  if (wiped.error) { failed++; console.error(`Could not delete test groups: ${wiped.error.message}`); }
  for (const id of users) { const { error } = await admin.auth.admin.deleteUser(id); if (error) { failed++; console.error(`Could not delete test user ${id}: ${error.message}`); } }
  console.log(`\nCleanup finished. ${failed ? `${failed} CHECKS FAILED` : 'Everything passed.'}`);
}
process.exitCode = failed ? 1 : 0;
