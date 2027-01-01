import YahooFinance from 'yahoo-finance2';
export const yahoo = new YahooFinance({ suppressNotices: ['yahooSurvey', 'ripHistorical'] });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// "Yahoo says this ticker doesn't exist" is the only error that counts against a ticker.
// Rate limits, timeouts and everything else are temporary.
export const isNotFound = (e) => /no data found|not found|symbol may be delisted|data doesn't exist/i.test(e?.message ?? '')
  && !/429|too many|crumb|fetch failed|timeout/i.test(e?.message ?? '');

export async function withRetry(fn, { tries = 4, base = 4000, wait = sleep } = {}) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (isNotFound(e) || i >= tries) throw e;
      await wait(base * 2 ** (i - 1));
    }
  }
}

export const quoteMany = (symbols) => withRetry(() => yahoo.quote(symbols,
  { fields: ['symbol', 'longName', 'shortName', 'currency', 'regularMarketPrice', 'regularMarketTime', 'marketCap', 'quoteType', 'fullExchangeName'] },
  { validateResult: false }));

export const chart = (symbol, from) => withRetry(() => yahoo.chart(symbol,
  { period1: from, interval: '1d', events: 'div|split' }, { validateResult: false }));
