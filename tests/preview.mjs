// Local preview with made-up players, real schema and the last dry-run asset list. Nothing leaves this computer.
//   node scripts/import-assets.mjs --dry-run && node tests/preview.mjs   then open http://127.0.0.1:4173/stock-picks/
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { makeDb, inDays } from './helpers.mjs';
import { startFake } from './fake-supabase.mjs';
import { groupScores } from '../scripts/lib/scoring.mjs';

const { db } = await makeDb();
if (existsSync('.cache/assets.json')) {
  await db.exec('delete from public.assets');
  await db.query(`insert into public.assets (symbol,local_ticker,name,aliases,category,exchange,country,currency,status,popular_rank,market_cap_usd,source)
    select symbol,local_ticker,name,aliases,category,exchange,country,currency,status,popular_rank,market_cap_usd,source from jsonb_populate_recordset(null::public.assets,$1)`, [readFileSync('.cache/assets.json', 'utf8')]);
}
const fake = await startFake(db, 4174);
const people = [];
for (const n of ['demo', 'Aoife', 'Conor', 'Sile_92', 'big_dog_investments', 'Niamh', 'Tadhg', 'Roisin', 'Oisin', 'Ciara']) people.push(await fake.addUser(`${n.toLowerCase()}@example.com`, 'password1', { username: n }));
const ids = async (...s) => (await Promise.all(s.map((x) => db.query('select id,currency from public.assets where symbol=$1', [x])))).map((r) => r.rows[0]);
const sets = [['BTC-USD', 'GL9.IR'], ['GC=F', 'NKE'], ['RYA.IR'], ['KRZ.IR', 'VOD.L'], ['AAPL', 'GLD'], ['GC=F', 'NKE'], ['VOO'], ['BP.L', 'ETH-USD'], ['TSLA', 'NVDA'], []];
async function group(name, code, start, end, final) {
  const g = (await db.query(`insert into public.groups (name,code,start_date,end_date,finalized_at) values ($1,$2,$3,$4,$5) returning id`, [name, code, start, end, final ? new Date() : null])).rows[0].id;
  for (const p of people) await db.query('insert into public.group_members (group_id,user_id) values ($1,$2)', [g, p.id]);
  return g;
}
for (const [name, code, final] of [['Sunday League of Finance', 'LVE234', false], ['Last Summer', 'DNE234', true]]) {
  const g = await group(name, code, inDays(-40), final ? inDays(-1) : inDays(60), final), picks = [];
  for (const [i, p] of people.entries()) for (const [j, a] of (await ids(...sets[i])).entries()) {
    const seed = [...sets[i][j]].reduce((n, c) => n * 31 + c.charCodeAt(0), 7), start = 20 + (seed % 300), up = ((seed % 29) - 12) / 100;
    picks.push({ user_id: p.id, slot: j + 1, a, start, up, seed });
    await db.query(`insert into public.picks (group_id,user_id,slot,asset_id,start_price,start_price_date,latest_price,latest_price_date,price_currency,dividends,pct,pct_div,stale) values ($1,$2,$3,$4,$5::float8,$6,$5::float8*(1+$7::float8),$8,$9,$5::float8*0.01,$7::float8*100,$7::float8*100+1,$10)`, [g, p.id, j + 1, a.id, start, inDays(-40), up, inDays(0), a.currency, sets[i][j] === 'VOD.L']);
  }
  for (let d = 40; d >= 0; d--) {
    const t = (40 - d) / 40;
    const rows = groupScores(people.map((p) => p.id), picks.map((p) => ({ user_id: p.user_id, pct: p.up * 100 * t + Math.sin(d * 0.7 + p.seed) * 2.2 * Math.sin(Math.PI * t), pct_div: p.up * 100 * t + t })));
    for (const r of rows) await db.query('insert into public.score_snapshots (group_id,user_id,snap_date,score,score_div,rank,rank_div) values ($1,$2,$3,$4,$5,$6,$7)', [g, r.user_id, inDays(-d), r.score, r.score_div, r.rank, r.rank_div]);
  }
}
await group('New Year Picks', 'NEW234', inDays(6), null);
await db.exec(`insert into public.job_runs (job,status,finished_at) values ('daily','success',now())`);

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!path.startsWith('/stock-picks/')) { res.writeHead(404); return res.end('Open /stock-picks/'); }
  const file = normalize(path.slice(13) || 'index.html');
  if (file === 'js/config.js') { res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); return res.end(`export const SUPABASE_URL='${fake.url}';export const SUPABASE_KEY='sb_publishable_local';`); }
  const full = join('site', file);
  if (file.startsWith('..') || !existsSync(full)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[extname(full)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); res.end(readFileSync(full));
}).listen(4173, '127.0.0.1', () => console.log('Preview: http://127.0.0.1:4173/stock-picks/  (log in: demo@example.com / password1)'));
