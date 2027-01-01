// Monthly asset refresh: download official lists, check every ticker on Yahoo, save to the database.
//   node scripts/import-assets.mjs            full run (needs the Supabase secrets)
//   node scripts/import-assets.mjs --dry-run  no database; results go to .cache/
// Safe to stop and restart: tickers checked in the last 20 hours are skipped.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { downloadAll } from './lib/sources.mjs';
import { buildCatalogue } from './lib/catalogue.mjs';
import { quoteMany, sleep } from './lib/yahoo.mjs';
import { assess } from './lib/assess.mjs';
import { adminClient, ok, readAll } from './lib/db.mjs';
import { MANDATORY } from './lib/curated.mjs';

const dry = process.argv.includes('--dry-run');
const BATCH = 100, PAUSE = 1500, FRESH = 20 * 36e5;
mkdirSync('.cache', { recursive: true }); mkdirSync('data', { recursive: true });

const { list, report, missing, londonPublished } = buildCatalogue(await downloadAll());
console.log(`Official lists: ${list.length} candidates. London list published ${londonPublished}.`);

const db = dry ? null : adminClient();
const cacheFile = '.cache/assets.json';
const before = dry ? (existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile)) : [])
  : await readAll(() => db.from('assets').select('*').order('id'));
const known = new Map(before.map((a) => [a.symbol, a]));
const picked = new Set(dry ? [] : (await readAll(() => db.from('picks').select('asset_id').order('asset_id'))).map((p) => p.asset_id));

// If a list suddenly shrinks by half, its download is probably broken: don't retire anything from it.
const sourceOk = {};
for (const s of Object.keys(report)) {
  const old = before.filter((a) => a.source === s && ['active', 'pending'].includes(a.status)).length;
  sourceOk[s] = report[s].kept >= old / 2;
  if (!sourceOk[s]) console.warn(`WARNING: ${s} list shrank from ${old} to ${report[s].kept}; nothing from it will be retired.`);
}

const fx = { USD: 1, EUR: 1.1, GBP: 1.3 };
try { for (const q of await quoteMany(['EURUSD=X', 'GBPUSD=X'])) fx[q.symbol.slice(0, 3)] = q.regularMarketPrice; }
catch { console.warn('Exchange rates unavailable; using rough values (only affects search order).'); }

const todo = list.filter((a) => !(Date.now() - Date.parse(known.get(a.symbol)?.last_checked_at ?? 0) < FRESH));
for (const a of before.filter((a) => a.source === 'Request' && Date.now() - Date.parse(a.last_checked_at ?? 0) >= FRESH))
  todo.push((({ id, search_text, ...rest }) => rest)(a));
console.log(`Checking ${todo.length} tickers on Yahoo (${list.length - todo.length} already done recently).`);

const results = new Map(before.map((a) => [a.symbol, a]));
const reasons = {}; let failedBatches = 0;
async function save(rows) {
  rows.forEach((r) => results.set(r.symbol, { ...results.get(r.symbol), ...r }));
  if (dry) writeFileSync(cacheFile, JSON.stringify([...results.values()]));
  else ok(await db.from('assets').upsert(rows, { onConflict: 'symbol' }));
}
async function check(items, lastChance) {
  const retry = [];
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    let quotes;
    try { quotes = await quoteMany(batch.map((a) => a.symbol)); }
    catch (e) { failedBatches++; console.warn(`Batch skipped, tickers left unchanged: ${e.message.slice(0, 120)}`); await sleep(20_000); continue; }
    const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
    const rows = [];
    for (const a of batch) {
      const q = bySymbol.get(a.symbol);
      if (!q && !lastChance) { retry.push(a); continue; }
      const r = assess(a, q, fx);
      if (r.reason) (reasons[a.source] ??= {})[r.reason] = ((reasons[a.source] ??= {})[r.reason] ?? 0) + 1;
      const keep = r.row.status === 'hidden' && picked.has(known.get(a.symbol)?.id);
      rows.push({ ...r.row, status: keep ? 'delisted' : r.row.status });
    }
    if (rows.length) await save(rows);
    if (i % 1000 === 0) console.log(`  ${Math.min(i + BATCH, items.length)} / ${items.length}`);
    await sleep(PAUSE);
  }
  return retry;
}
const unanswered = await check(todo, false);
console.log(`${unanswered.length} tickers had no answer; asking once more.`);
await check(unanswered, true);

// Listings that have left the official list: keep picked ones as delisted, hide the rest. Never delete.
const current = new Set(list.map((a) => a.symbol));
const gone = before.filter((a) => a.source !== 'Request' && !current.has(a.symbol) && sourceOk[a.source] && ['active', 'pending'].includes(a.status));
for (const a of gone) {
  const status = picked.has(a.id) ? 'delisted' : 'hidden';
  results.set(a.symbol, { ...a, status });
  if (!dry) ok(await db.from('assets').update({ status }).eq('id', a.id));
}

const all = [...results.values()].filter((a) => current.has(a.symbol) || a.source === 'Request');
const count = (f) => all.filter(f).length;
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '-');
const lines = ['# Asset import report', '', `Run: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. London list published ${londonPublished}.`, '',
  '| Source | In official list | Left out on purpose | Company shares | Live in the app | Coverage |', '|---|--:|--:|--:|--:|--:|'];
for (const [s, r] of Object.entries(report)) {
  const live = count((a) => a.source === s && a.status === 'active');
  lines.push(`| ${s} | ${r.total} | ${r.total - r.kept} | ${r.kept} | ${live} | ${pct(live, r.kept)} |`);
}
lines.push('', '## What was left out, by source', '');
for (const [s, r] of Object.entries(report)) if (Object.keys(r.excluded).length) lines.push(`- **${s}:** ${Object.entries(r.excluded).map(([k, n]) => `${n} ${k}`).join(', ')}`);
lines.push('', '## Hidden because Yahoo has no recent price', '');
for (const [s, r] of Object.entries(reasons)) lines.push(`- **${s}:** ${Object.entries(r).map(([k, n]) => `${n} ${k}`).join(', ')}`);
if (missing.length) lines.push('', `Curated ETFs no longer on the official lists: ${missing.join(', ')}.`);
lines.push('', '## Live in the app, by filter', '', ...['us', 'ireland', 'uk', 'crypto', 'commodity', 'etf'].map((c) => `- ${c}: ${count((a) => a.category === c && a.status === 'active')}`), '');
writeFileSync(dry ? '.cache/import-report.md' : 'data/import-report.md', lines.join('\n'));
console.log(lines.join('\n'));

const bad = MANDATORY.filter((s) => results.get(s)?.status !== 'active');
if (bad.length) { console.error(`MANDATORY ASSETS WITHOUT A PRICE: ${bad.join(', ')}`); process.exitCode = 1; }
if (failedBatches) { console.error(`${failedBatches} batches could not be checked. Run again to finish them.`); process.exitCode = 1; }
