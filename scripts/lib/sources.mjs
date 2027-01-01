// Downloads and parses the official exchange lists. Parsing functions are pure, so they can be tested.
import { unzipSync, strFromU8 } from 'fflate';

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; stock-picks-importer)' };
export async function download(url, type = 'text') {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return type === 'text' ? await r.text() : type === 'json' ? await r.json() : new Uint8Array(await r.arrayBuffer());
    } catch (e) { last = e; await new Promise((s) => setTimeout(s, 3000 * (i + 1))); }
  }
  throw new Error(`${url}: ${last.message}`);
}

// Why a listing is not an ordinary company share, or null if it is one.
export function excludeReason(name, symbol = '') {
  const n = name.toLowerCase();
  if (/\$/.test(symbol)) return 'preferred';
  if (/\.U$/.test(symbol)) return 'unit';
  if (/\.WS?$|\.WS\./.test(symbol)) return 'warrant';
  if (/\.V$/.test(symbol)) return 'when-issued';
  if (/\.R$/.test(symbol)) return 'right';
  if (/^preferred bank\b/.test(n)) return null;
  if (/\bwarrants?\b|\bwts?\b/.test(n)) return 'warrant';
  if (/\bpreferred\b|\bpreference\b|\bpfd\b|\bpref\b|\bprf\b|\bprfd\b|\bzdp\b/.test(n)) return 'preferred';
  if (/\bnotes?\b.*(\bdue\b|%|\d{4})|%.*\b(notes?|bonds?|debentures?)\b|\bdebentures?\b|\bsenior notes?\b|\bsubordinated\b|\bloan stk\b|\bbonds? due\b/.test(n)) return 'bond';
  if (/\brights?\b\s*$|- rights?\b|\brights? (to|expiring)\b|\bcontingent value rights?\b/.test(n)) return 'right';
  // SPAC units bundle shares and warrants. Partnership "common units" are ordinary equity, so keep them.
  if (/\bunits?\b/.test(n) && !/\b(common|limited partner\w*|depositary|partnership|class a|subordinate voting) units?\b|units? (representing|of) (limited|beneficial|assignments)|limited partner/.test(n)
    && /units?\s*$|- units?\b|\bunits?,? (each|consisting)/.test(n)) return 'unit';
  return null;
}

export function cleanUsName(raw) {
  let n = raw.replace(/\s+/g, ' ').trim();
  const cls = n.match(/\bClass ([A-Z])\b/)?.[1];
  const adr = /American Deposit[ao]ry|\bADSs?\b|\bADRs?\b/i.test(n);
  n = n.replace(/\s+-\s+.*$/, '')
    .replace(/,? ?\(?(American Deposit[ao]ry|Spon\w+ ADR|Class [A-Z]\b|Common (Stock|Shares?|Units?)|Ordinary Shares?|Depositary Shares?|Subordinate Voting|Capital Stock|Shares of Beneficial|Series [A-Z] Common).*$/i, '')
    .replace(/[\s,(]+$/, '');
  if (!n) n = raw.trim();
  return n + (cls ? ` (Class ${cls})` : '') + (adr ? ' (ADR)' : '');
}

export function parseNasdaqTrader(text, kind) {
  const [, ...lines] = text.trim().split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (line.startsWith('File Creation Time')) continue;
    const f = line.split('|');
    out.push(kind === 'nasdaq'
      ? { ticker: f[0], name: f[1], exchange: 'Nasdaq', test: f[3] === 'Y', etf: f[6] === 'Y' }
      : { ticker: f[0], name: f[1], exchange: { N: 'NYSE', P: 'NYSE Arca', A: 'NYSE American', Z: 'Cboe BZX' }[f[2]] ?? f[2], test: f[6] === 'Y', etf: f[4] === 'Y' });
  }
  return out;
}

export const toYahooUs = (t) => t.replace(/\./g, '-');
export const toYahooLondon = (t) => t.replace(/\.+$/, '').replace(/\./g, '-') + '.L';
export const toYahooDublin = (t) => t.replace(/\./g, '-') + '.IR';

export function parseDublin(csv) {
  const split = (l) => [...l.matchAll(/(?:^|;)(?:"((?:[^"]|"")*)"|([^;]*))/g)].map((m) => (m[1] ?? m[2]).trim());
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const head = split(lines[0]);
  const at = (n) => head.indexOf(n);
  return lines.slice(1).map(split).filter((f) => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(f[at('ISIN')] ?? ''))
    .map((f) => ({ name: f[at('Name')], ticker: f[at('Symbol')], exchange: f[at('Market')], currency: f[at('Currency')] }));
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(d)).replace(/&amp;/g, '&');
// Small reader for the London workbook: returns {sheetName: rows[]} for the sheets asked for.
export function readXlsx(bytes, wanted) {
  const files = unzipSync(bytes, { filter: (f) => /sharedStrings|workbook\.xml|worksheets\/sheet\d+\.xml$/.test(f.name) });
  const txt = (n) => strFromU8(files[n]);
  const shared = [...txt('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)]
    .map((m) => unxml([...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join('')));
  const rels = Object.fromEntries([...txt('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)]
    .map((m) => [m[0].match(/Id="([^"]+)"/)[1], m[0].match(/Target="([^"]+)"/)[1].replace(/^\/?(xl\/)?/, 'xl/')]));
  const out = {};
  for (const m of txt('xl/workbook.xml').matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const name = unxml(m[1]);
    if (!wanted.includes(name)) continue;
    out[name] = [...txt(rels[m[2]]).matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map((r) => {
      const row = [];
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = c[3]?.match(/<v>([^<]*)<\/v>/)?.[1] ?? c[3]?.match(/<t[^>]*>([^<]*)/)?.[1] ?? '';
        row[col] = (/t="s"/.test(c[2]) ? shared[+v] ?? '' : unxml(v)).replace(/\s+/g, ' ').trim();
      }
      return row;
    });
  }
  return out;
}
export function londonRows(rows) {
  const h = rows.findIndex((r) => r[0] === 'TIDM');
  if (h < 0) throw new Error('London list: header row not found, the file layout has changed');
  const at = (n) => rows[h].findIndex((c) => c?.toLowerCase() === n);
  return rows.slice(h + 1).filter((r) => r[0]).map((r) => ({
    ticker: r[0], issuer: r[at('issuer name')], instrument: r[at('instrument name')] ?? '', market: r[at('lse market')] }));
}

const small = new Set(['and', 'of', 'the', 'for', 'in', 'on']);
export const titleCase = (s) => s.toLowerCase().split(' ').map((w, i) =>
  /^(plc|reit|etf|uk|us|usa|ag|sa|nv|spa|ab|ii|iii|iv)\.?$/.test(w) ? (w.startsWith('plc') ? 'plc' : w.toUpperCase())
    : i && small.has(w) ? w : w.replace(/(^|[-&('.])([a-z])/g, (_, a, b) => a + b.toUpperCase())).join(' ');

export const URLS = {
  nasdaq: 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt',
  other: 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt',
  dublin: 'https://live.euronext.com/en/pd_es/data/stocks/download?mics=XMSM,XESM',
  londonIndex: 'https://docs.londonstockexchange.com/reports/instruments/latest.json',
};
export async function downloadAll() {
  const london = async () => {
    const idx = await download(URLS.londonIndex, 'json');
    const item = idx.Data.find((d) => d.reportType === 'latest-instrument-list');
    return { published: item.publishedDate, bytes: await download(item.downloadLink, 'bytes') };
  };
  const [nasdaq, other, dublin, lse] = await Promise.all([download(URLS.nasdaq), download(URLS.other), download(URLS.dublin), london()]);
  return { nasdaq, other, dublin, lse };
}
