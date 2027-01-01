import { ok, readAll } from './db.mjs';
import { assess } from './assess.mjs';
import { isNotFound } from './yahoo.mjs';
import { toSeries, pricePick, groupScores } from './scoring.mjs';

const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

export async function runDaily({ db, chart, quoteMany, sleep, now = Date.now() }) {
  const run = ok(await db.from('job_runs').insert({ job: 'daily' }).select('id').single());
  const out = { requests: {}, prices: 0, stale: [], groups: 0, finalized: [] };
  let status = 'success';
  try {
    await tickerRequests({ db, quoteMany, now, out });
    await prices({ db, chart, sleep, now, out });
    if (out.stale.length) status = out.prices ? 'partial' : 'failed';
  } catch (e) { status = 'failed'; out.error = e.message; }
  ok(await db.from('job_runs').update({ status, details: out, finished_at: new Date().toISOString() }).eq('id', run.id));
  return { status, ...out };
}

const PLACE = { '.IR': ['ireland', 'IE'], '.L': ['uk', 'GB'] };
async function tickerRequests({ db, quoteMany, now, out }) {
  const waiting = ok(await db.from('ticker_requests').select('*').eq('status', 'pending').order('id').limit(100));
  if (!waiting.length) return;
  let quotes;
  // A Yahoo outage is not the ticker's fault: leave every request pending for tomorrow.
  try { quotes = new Map((await quoteMany([...new Set(waiting.map((r) => r.ticker))])).map((q) => [q.symbol, q])); }
  catch { out.requests.postponed = waiting.length; return; }
  for (const r of waiting) {
    const q = quotes.get(r.ticker);
    const type = q?.quoteType;
    const place = Object.entries(PLACE).find(([end]) => r.ticker.endsWith(end))?.[1];
    const category = { ETF: 'etf', CRYPTOCURRENCY: 'crypto', FUTURE: 'commodity' }[type] ?? (type === 'EQUITY' ? place?.[0] ?? 'us' : null);
    let result = 'rejected', message;
    if (!q) message = "Yahoo Finance doesn't recognise this ticker.";
    else if (!category) message = 'Only shares, ETFs, cryptocurrencies and commodities can be added.';
    else if (type === 'EQUITY' && !place && r.ticker.includes('.')) message = 'Only US, Irish and UK shares can be added.';
    else if (type === 'CRYPTOCURRENCY' && q.regularMarketPrice < 0.001) message = 'This coin is too low-priced for accurate scores.';
    else {
      const a = assess({ symbol: r.ticker, local_ticker: r.ticker.replace(/(\.IR|\.L|\d*-USD)$/, ''), name: q.longName || q.shortName || r.ticker,
        category, exchange: q.fullExchangeName || 'Other', country: place?.[1] ?? (category === 'us' || category === 'etf' ? 'US' : 'Global'), source: 'Request' }, q, { USD: 1, EUR: 1.1, GBP: 1.3 }, now);
      if (a.reason) message = `No usable price: ${a.reason}.`;
      else {
        const old = ok(await db.from('assets').select('id,source').eq('symbol', r.ticker).maybeSingle());
        // An asset from an official list keeps its original source.
        ok(await db.from('assets').upsert({ ...a.row, source: old?.source ?? 'Request' }, { onConflict: 'symbol' }));
        result = 'added'; message = `${a.row.name} is ready to pick.`;
      }
    }
    ok(await db.from('ticker_requests').update({ status: result, message, processed_at: new Date(now).toISOString() }).eq('id', r.id));
    out.requests[result] = (out.requests[result] ?? 0) + 1;
  }
}

async function prices({ db, chart, sleep, now, out }) {
  const today = iso(now);
  const groups = ok(await db.from('groups').select('*').is('finalized_at', null).lte('start_date', today));
  if (!groups.length) return;
  const ids = groups.map((g) => g.id);
  const picks = await readAll(() => db.from('picks').select('*').in('group_id', ids).order('group_id').order('user_id').order('slot'));
  const members = await readAll(() => db.from('group_members').select('group_id,user_id').in('group_id', ids).order('group_id').order('user_id'));
  const assets = new Map();
  for (const id of new Set(picks.map((p) => p.asset_id)))
    assets.set(id, ok(await db.from('assets').select('id,symbol').eq('id', id).single()));

  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const [id, asset] of assets) {
    const mine = picks.filter((p) => p.asset_id === id);
    const from = new Date(Math.min(...mine.map((p) => Date.parse(byId.get(p.group_id).start_date))) - 10 * DAY);
    let series = null, why = '';
    try { series = toSeries(await chart(asset.symbol, from), now); }
    catch (e) { why = isNotFound(e) ? 'not found on Yahoo' : e.message.slice(0, 100); }
    let usable = !!series?.bars.length;
    for (const p of mine) {
      const g = byId.get(p.group_id);
      const priced = usable ? pricePick(series, g.start_date, g.end_date, p) : null;
      const waiting = usable && !p.start_price && series.bars.at(-1).date < g.start_date;
      // No usable price: keep the last good one and mark it stale. A market that just hasn't opened isn't stale.
      const fields = priced ?? { stale: !waiting };
      Object.assign(p, fields);
      ok(await db.from('picks').update(fields).eq('group_id', p.group_id).eq('user_id', p.user_id).eq('slot', p.slot));
      if (fields.stale) { usable = false; why ||= 'price could not be compared with the starting price'; }
    }
    if (usable) {
      const last = series.bars.at(-1);
      ok(await db.from('asset_prices').upsert({ asset_id: id, price: last.close, price_date: last.date, currency: series.currency, stale: false, updated_at: new Date(now).toISOString() }));
      out.prices++;
    } else {
      ok(await db.from('asset_prices').update({ stale: true }).eq('asset_id', id));
      out.stale.push(`${asset.symbol}: ${why || 'no prices'}`);
    }
    await sleep(800);
  }

  for (const g of groups) {
    const mine = picks.filter((p) => p.group_id === g.id);
    const ended = g.end_date && today > g.end_date;
    const rows = groupScores(members.filter((m) => m.group_id === g.id).map((m) => m.user_id), mine);
    // Once ended, scores belong to the end date, even if the job ran late.
    const snap_date = ended ? g.end_date : today;
    if (rows.some((r) => r.score !== null))
      ok(await db.from('score_snapshots').upsert(rows.map((r) => ({ ...r, group_id: g.id, snap_date }))));
    out.groups++;
    // Freeze the result. If a price is stale, keep retrying for 5 days before accepting the last good one.
    if (ended && (!mine.some((p) => p.stale) || now - Date.parse(g.end_date) > 6 * DAY)) {
      ok(await db.from('groups').update({ finalized_at: new Date(now).toISOString() }).eq('id', g.id));
      out.finalized.push(g.name);
    }
  }
}
