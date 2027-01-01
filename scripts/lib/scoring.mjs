// All score maths lives here, with no network or database, so every rule can be tested.
const dayIn = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const good = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

// Turns a Yahoo chart into clean daily prices, oldest first. The last one may be from a day still in
// progress: the latest available price counts. Yahoo's `close` is already split-adjusted.
export function toSeries(chart, now = Date.now()) {
  const { meta } = chart, tz = meta.exchangeTimezoneName || 'UTC';
  const byDay = new Map();
  for (const q of chart.quotes) if (good(q.close)) byDay.set(dayIn(q.date, tz), q.close);
  const liveAt = meta.regularMarketTime ? new Date(meta.regularMarketTime).getTime() : 0;
  if (good(meta.regularMarketPrice) && liveAt) byDay.set(dayIn(liveAt, tz), meta.regularMarketPrice);
  const bars = [...byDay].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (meta.currency === 'GBp') fixPence(bars);
  const end = meta.currentTradingPeriod?.regular?.end;
  const openDay = end && new Date(end).getTime() > now ? dayIn(end, tz) : null;
  const dividends = (chart.events?.dividends ?? []).filter((d) => good(d.amount))
    .map((d) => ({ date: dayIn(d.date, tz), amount: d.amount }));
  if (meta.currency === 'GBp') for (const d of dividends) {
    const price = bars.findLast((b) => b.date <= d.date)?.close ?? bars[0]?.close;
    // A single payout under 0.05% of the price is really pounds listed against a pence price.
    if (price && d.amount / price < 0.0005) d.amount *= 100;
  }
  const splits = (chart.events?.splits ?? []).map((s) => dayIn(s.date, tz));
  return { currency: meta.currency, bars, openDay, dividends, splits };
}

// Yahoo sometimes slips a price in pounds into a pence series. Compare with the typical price and correct it.
function fixPence(bars) {
  if (bars.length < 3) return;
  for (const [i, b] of bars.entries()) {
    const near = bars.slice(Math.max(0, i - 5), i + 6).filter((x) => x !== b).map((x) => x.close).sort((x, y) => x - y);
    const ratio = near[near.length >> 1] / b.close;
    if (ratio > 70 && ratio < 140) b.close *= 100;
  }
}

// Works out one pick. `prev` is what is saved now. Returns null if nothing usable has come back.
export function pricePick(series, startDate, endDate, prev = {}) {
  const bars = series.bars.filter((b) => b.date >= startDate && (!endDate || b.date <= endDate));
  if (!bars.length) return null;
  let start = { price: bars[0].close, date: bars[0].date };
  const latest = bars.at(-1);
  // If Yahoo has since lost the real starting day, keep the saved start, unless a split or a
  // currency change means the two prices can no longer be compared.
  if (prev.start_price && !prev.start_provisional && start.date > prev.start_price_date) {
    if (prev.price_currency !== series.currency || series.splits.some((d) => d > prev.latest_price_date)) return null;
    start = { price: Number(prev.start_price), date: prev.start_price_date };
  }
  const dividends = series.dividends.filter((d) => d.date > start.date && d.date <= latest.date)
    .reduce((n, d) => n + d.amount, 0);
  return {
    start_price: start.price, start_price_date: start.date, start_provisional: start.date === series.openDay,
    latest_price: latest.close, latest_price_date: latest.date, price_currency: series.currency, dividends,
    pct: change(start.price, latest.close), pct_div: change(start.price, latest.close + dividends), stale: false,
  };
}
export const change = (start, end) => (end / start - 1) * 100;

// Simple average. A pick whose market hasn't opened yet counts as 0%. No prices at all = no score.
export function score(picks, key = 'pct') {
  const has = picks.filter((p) => p[key] !== null && p[key] !== undefined);
  return has.length ? picks.reduce((n, p) => n + Number(p[key] ?? 0), 0) / picks.length : null;
}

// Highest first; equal scores share a rank (1, 2, 2, 4). Scores tie when they look the same at 2 decimals.
export function rank(players, key = 'score') {
  const r = (n) => Math.round((n + Number.EPSILON) * 100);
  const scored = players.filter((p) => p[key] !== null);
  return new Map(players.map((p) => [p.user_id, p[key] === null ? null : 1 + scored.filter((o) => r(o[key]) > r(p[key])).length]));
}

export function groupScores(userIds, picks) {
  const rows = userIds.map((user_id) => {
    const mine = picks.filter((p) => p.user_id === user_id);
    return { user_id, score: score(mine), score_div: score(mine, 'pct_div') };
  });
  const a = rank(rows), b = rank(rows, 'score_div');
  return rows.map((r) => ({ ...r, rank: a.get(r.user_id), rank_div: b.get(r.user_id) }));
}
