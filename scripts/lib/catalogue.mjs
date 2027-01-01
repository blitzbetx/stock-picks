// Turns the raw exchange files into one clean list, and counts what was left out and why.
import * as S from './sources.mjs';
import * as C from './curated.mjs';

export function buildCatalogue({ nasdaq, other, dublin, lse }) {
  const out = new Map(); const report = {};
  const add = (a) => { if (!out.has(a.symbol)) out.set(a.symbol, { aliases: C.ALIASES[a.symbol] ?? C.ETF_ALIASES[a.symbol] ?? '', popular_rank: C.POPULAR.indexOf(a.symbol) + 1 || null, currency: null, ...a }); };
  const tally = (key, source, n) => { report[key] ??= { total: 0, kept: 0, excluded: {} }; const r = report[key]; r.total += n; if (source) r.excluded[source] = (r.excluded[source] ?? 0) + n; else r.kept += n; };

  const us = [...S.parseNasdaqTrader(nasdaq, 'nasdaq'), ...S.parseNasdaqTrader(other, 'other')];
  for (const r of us.filter((r) => r.exchange === 'Nasdaq' || r.exchange === 'NYSE')) {
    const why = r.test ? 'test' : r.etf ? 'ETF' : S.excludeReason(r.name, r.ticker);
    tally(r.exchange, why, 1);
    if (!why) add({ symbol: S.toYahooUs(r.ticker), local_ticker: r.ticker, name: S.cleanUsName(r.name), category: 'us', exchange: r.exchange, country: 'US', source: r.exchange });
  }
  const etfs = new Map(us.filter((r) => r.etf && !r.test).map((r) => [r.ticker, r]));
  const missing = [];
  for (const t of C.US_ETFS) {
    const r = etfs.get(t);
    if (!r) { missing.push(t); continue; }
    add({ symbol: t, local_ticker: t, name: r.name.replace(/\s+/g, ' ').trim(), category: 'etf', exchange: r.exchange, country: 'US', source: 'ETF' });
  }

  const names = ['1.1 Shares', '1.2 Depository Receipts', '1.3 ETFs', '1.5 Others', '2.2 ETCs'];
  const wb = S.readXlsx(lse.bytes, names);
  for (const sheet of ['1.1 Shares', '1.2 Depository Receipts', '1.5 Others'])
    for (const r of S.londonRows(wb[sheet])) {
      const key = r.market === 'AIM' ? 'London (AIM)' : 'London (Main Market)';
      const why = /144A/.test(r.instrument) ? 'private placement (144A)' : S.excludeReason(r.instrument);
      tally(key, why, 1);
      if (!why) add({ symbol: S.toYahooLondon(r.ticker), local_ticker: r.ticker.replace(/\.+$/, ''), name: S.titleCase(r.issuer), category: 'uk', exchange: r.market === 'AIM' ? 'London (AIM)' : 'London', country: 'GB', source: key });
    }
  const funds = new Map([...S.londonRows(wb['1.3 ETFs']), ...S.londonRows(wb['2.2 ETCs'])].map((r) => [r.ticker, r]));
  for (const t of C.LONDON_ETFS) {
    const r = funds.get(t);
    if (!r) { missing.push(t + '.L'); continue; }
    add({ symbol: t + '.L', local_ticker: t, name: S.titleCase(r.instrument), category: 'etf', exchange: 'London', country: 'GB', source: 'ETF' });
  }

  for (const r of S.parseDublin(dublin)) {
    const key = /growth/i.test(r.exchange) ? 'Dublin (Growth)' : 'Dublin (Main)';
    tally(key, null, 1);
    add({ symbol: S.toYahooDublin(r.ticker), local_ticker: r.ticker, name: S.titleCase(r.name), category: 'ireland', exchange: r.exchange, country: 'IE', source: key });
  }
  for (const [symbol, name, aliases, exchange] of C.COMMODITIES) add({ symbol, local_ticker: symbol, name, aliases, category: 'commodity', exchange, country: 'Global', source: 'Commodity' });
  for (const s of C.CRYPTO) add({ symbol: s, local_ticker: s.replace(/\d*-USD$/, ''), name: s, category: 'crypto', exchange: 'Crypto', country: 'Global', source: 'Crypto' });
  const list = [...out.values()];
  for (const s of ['ETF', 'Commodity', 'Crypto']) { const n = list.filter((a) => a.source === s).length; report[s] = { total: n, kept: n, excluded: {} }; }
  return { list, report, missing, londonPublished: lse.published };
}
