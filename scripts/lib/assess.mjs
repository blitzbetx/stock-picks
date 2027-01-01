// Decides whether a Yahoo quote proves a ticker is live. `q` is undefined when Yahoo doesn't know it.
const DAY = 864e5, MAX_AGE_DAYS = 30; // Small AIM shares can go weeks without a trade.
export function assess(a, q, fx, now = Date.now()) {
  const at = q?.regularMarketTime ? new Date(q.regularMarketTime).getTime() : 0;
  const reason = !q ? 'unknown to Yahoo' : !(q.regularMarketPrice > 0) ? 'no price'
    : !q.currency ? 'no currency' : now - at > MAX_AGE_DAYS * DAY ? `no trade in ${MAX_AGE_DAYS} days` : null;
  const stamp = new Date(now).toISOString();
  const base = { ...a, last_seen_at: stamp, last_checked_at: stamp, market_cap_usd: a.market_cap_usd ?? null };
  if (reason) return { reason, row: { ...base, status: 'hidden' } };
  const long = (q.longName || q.shortName || '').trim();
  const name = a.category === 'crypto' ? long.replace(/ USD$/, '') : ['uk', 'ireland'].includes(a.category) && q.longName ? long : a.name;
  const major = q.currency === 'GBp' ? 'GBP' : q.currency;
  return { reason: null, row: { ...base, name: name || a.name, currency: q.currency, status: 'active',
    market_cap_usd: q.marketCap && fx[major] ? Math.round(q.marketCap * fx[major]) : null } };
}
