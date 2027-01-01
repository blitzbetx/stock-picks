// Runs real searches against the last dry-run asset list:  node tests/search.check.mjs
import { readFileSync } from 'node:fs';
import { makeDb, A } from './helpers.mjs';
const { db, as } = await makeDb();
await db.exec('delete from public.assets');
await db.query(`insert into public.assets (symbol,local_ticker,name,aliases,category,exchange,country,currency,status,popular_rank,market_cap_usd,source)
  select symbol,local_ticker,name,aliases,category,exchange,country,currency,status,popular_rank,market_cap_usd,source from jsonb_populate_recordset(null::public.assets,$1)`, [readFileSync('.cache/assets.json', 'utf8')]);
const WANT = { gold: 'GC=F', GLD: 'GLD', bitcoin: 'BTC-USD', nike: 'NKE', ryanair: 'RYA.IR', Glambia: 'GL9.IR', glanbia: 'GL9.IR', kerry: 'KRZ.IR', apple: 'AAPL', micro: 'MSFT', microsft: 'MSFT', vodafne: ['VOD', 'VOD.L'], tesla: 'TSLA', 'BRK.B': 'BRK-B', 'brk-b': 'BRK-B', shell: 'SHEL.L', aib: 'A5G.IR', rya: 'RYA.IR', oil: 'CL=F', 'rolls royce': 'RR.L', nvidia: 'NVDA', nvida: 'NVDA', 'coca cola': 'KO', amazon: 'AMZN', google: 'GOOGL', silver: 'SI=F', 'natural gas': 'NG=F', ethereum: 'ETH-USD', kingspan: 'KRX.IR', tesco: 'TSCO.L', astrazeneca: ['AZN', 'AZN.L'], 's&p 500': 'VOO', 'bank of ireland': 'BIRG.IR', lloyds: ['LLOY.L', 'LYG'], "mcdonald's": 'MCD', mcdonalds: 'MCD' };
let bad = 0, slow = 0;
for (const [q, w] of Object.entries(WANT)) {
  const t = performance.now(), r = await as(A)('select symbol, name from search_assets($1)', [q]), ms = performance.now() - t;
  slow = Math.max(slow, ms);
  if (![w].flat().includes(r[0]?.symbol)) { bad++; console.log(`✖ ${q}: wanted ${w}, got ${r.slice(0, 4).map((x) => `${x.symbol} (${x.name})`).join(', ') || 'nothing'}`); }
}
console.log(`${Object.keys(WANT).length - bad} of ${Object.keys(WANT).length} searches right. Slowest ${slow.toFixed(0)} ms.`);
process.exitCode = bad ? 1 : 0;
