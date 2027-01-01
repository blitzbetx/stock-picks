import { h, toast, day, when, pct, change, price, currencyName, empty, loading, errorBox } from './ui.js';
import { rpc, myRequests } from './api.js';
import { scoreChart } from './chart.js';

let mode = 'price';
try { mode = localStorage.getItem('mode') === 'div' ? 'div' : 'price'; } catch { /* storage blocked */ }
const K = () => (mode === 'div' ? { score: 'score_div', rank: 'rank_div', prev: 'prev_rank_div', pct: 'pct_div' } : { score: 'score', rank: 'rank', prev: 'prev_rank', pct: 'pct' });
function modeSwitch(redraw) {
  const opt = (v, t) => h('button', { type: 'button', 'aria-pressed': String(mode === v), onclick: () => { mode = v; try { localStorage.setItem('mode', v); } catch { /* ignore */ } redraw(); } }, t);
  return h('div', { class: 'segmented', role: 'group', 'aria-label': 'Score type' }, opt('price', 'Price only'), opt('div', 'With dividends'));
}

function head(g, tab) {
  const t = (id, label, path) => h('a', { href: `#/g/${g.id}${path}`, 'aria-current': tab === id ? 'page' : null }, label);
  const link = `${location.origin}${location.pathname}#/join/${g.code}`;
  const copy = async () => { try { await navigator.clipboard.writeText(`Join "${g.name}" on Stock Picks. Code: ${g.code}\n${link}`); toast('Invite copied'); } catch { toast(`Code: ${g.code}`); } };
  return h('div', { class: 'group-head' }, h('a', { class: 'back', href: '#/groups' }, '← My groups'),
    h('div', { class: 'title' }, h('div', {}, h('h1', {}, g.name), h('p', {}, `${day(g.start_date)} to ${g.end_date ? day(g.end_date) : 'no end date'}`)),
      !g.locked && h('button', { class: 'code', onclick: copy, title: 'Copy invite' }, h('small', {}, 'Copy invite'), h('b', {}, g.code))),
    h('nav', { class: 'tabs', 'aria-label': 'Group' }, t('board', 'Leaderboard', ''), !g.locked && t('pick', 'My picks', '/pick'), g.locked && t('chart', 'Chart', '/chart')));
}

function countdown(g, reload) {
  const offset = Date.parse(g.server_now) - Date.now(), target = Date.parse(g.locks_at);
  const box = h('div', { class: 'clock', role: 'timer' });
  const tick = () => {
    const left = target - (Date.now() + offset);
    if (left <= 0) { clearInterval(t); if (box.isConnected) reload(); return; }
    const s = Math.floor(left / 1000);
    box.replaceChildren(...[[Math.floor(s / 86400), 'days'], [Math.floor(s / 3600) % 24, 'hrs'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'sec']]
      .map(([n, u]) => h('span', {}, h('b', { class: 'num' }, String(n).padStart(2, '0')), h('small', {}, u))));
  };
  const t = setInterval(() => (box.isConnected ? tick() : clearInterval(t)), 1000);
  tick();
  return h('section', { class: 'lock' }, h('div', {}, h('h2', {}, 'Picks lock in'), h('p', {}, `${day(g.start_date, true)}, 00:00 Irish time`)), box);
}

const assetLine = (p) => h('span', { class: 'asset' }, h('b', {}, p.name), h('small', {}, `${p.symbol} · ${p.exchange} · ${currencyName(p.currency)}`));
function pickRow(p, k) {
  const notes = [p.delisted && 'Delisted: last price kept', p.stale && !p.delisted && 'Price is out of date', p.start_provisional && 'Starting price not final until the market closes'].filter(Boolean);
  return h('div', { class: 'pick' }, assetLine(p),
    p.start_price ? h('span', { class: 'prices num' }, `${price(p.start_price, p.currency)} → ${price(p.latest_price, p.currency)}`,
      h('small', {}, `${day(p.start_price_date)} to ${day(p.latest_price_date)}`, mode === 'div' && p.dividends > 0 && ` · ${price(p.dividends, p.currency)} dividends`))
      : h('span', { class: 'prices' }, 'Waiting for its market to open'),
    change(p[k.pct]), notes.length > 0 && h('em', {}, notes.join('. ')));
}
function move(p, k) {
  if (!p[k.rank] || !p[k.prev]) return h('span', { class: 'move flat', title: 'No previous update' }, '–');
  const n = p[k.prev] - p[k.rank];
  return h('span', { class: `move ${n > 0 ? 'up' : n < 0 ? 'down' : 'flat'}`, 'aria-label': n ? `${n > 0 ? 'up' : 'down'} ${Math.abs(n)}` : 'no change' }, n ? `${n > 0 ? '▲' : '▼'} ${Math.abs(n)}` : '–');
}

function board(g, redraw) {
  const k = K();
  const players = [...g.players].sort((a, b) => (a[k.rank] ?? 1e9) - (b[k.rank] ?? 1e9) || b.pick_count - a.pick_count || a.username.localeCompare(b.username));
  const scored = players.some((p) => p[k.score] !== null);
  const winners = g.finalized ? g.players.filter((p) => p.rank === 1) : [];
  const open = new Set([...document.querySelectorAll('details.player[open]')].map((d) => d.dataset.name));
  const names = (p) => (p.picks?.length ? p.picks.map((x) => h('span', { class: 'chip' }, x.name, ' ', change(x[k.pct]))) : h('span', { class: 'muted' }, 'No picks'));
  return h('div', {},
    winners.length > 0 && h('section', { class: 'winner' }, h('small', {}, winners.length > 1 ? 'Joint winners' : 'Winner'), h('h2', {}, winners.map((w) => w.username).join(' & ')), h('p', {}, `Finished on ${pct(winners[0].score)}. Results are final${mode === 'div' ? ', and decided on price only' : ''}.`)),
    h('div', { class: 'bar' }, modeSwitch(redraw), h('p', { class: 'muted' }, g.last_updated ? `Prices last updated ${when(g.last_updated)}` : 'Prices haven’t updated yet')),
    !scored && h('p', { class: 'note' }, 'The competition has started. Scores appear after the next daily update, at about 22:17 UTC.'),
    h('div', { class: 'board' }, h('div', { class: 'board-head', 'aria-hidden': 'true' }, h('span', {}, 'Rank'), h('span', {}, 'Player'), h('span', {}, 'Picks'), h('span', {}, 'Moved'), h('span', {}, 'Total')),
      players.map((p) => h('details', { class: `player${p.is_me ? ' me' : ''}${p[k.rank] === 1 ? ' lead' : ''}`, 'data-name': p.username, open: open.has(p.username) },
        h('summary', {}, h('span', { class: 'rank num' }, p[k.rank] ?? '–'), h('span', { class: 'who' }, p.username, p.is_me && h('i', {}, 'You')), h('span', { class: 'chips' }, names(p)), move(p, k), change(p[k.score], 'total')),
        p.picks?.length ? p.picks.map((x) => pickRow(x, k)) : h('p', { class: 'muted' }, 'They didn’t pick anything before the lock, so they have no score.')))));
}

function lobby(g, reload) {
  const me = g.players.find((p) => p.is_me);
  return h('div', { class: 'lobby' }, countdown(g, reload),
    h('section', { class: 'panel' }, h('h2', {}, 'Your picks'),
      me.picks.length ? me.picks.map((p) => h('div', { class: 'pick' }, assetLine(p))) : h('p', {}, 'You haven’t picked anything yet.'),
      h('a', { class: me.picks.length ? 'btn' : 'btn primary', href: `#/g/${g.id}/pick` }, me.picks.length ? 'Change picks' : 'Make your picks')),
    h('section', { class: 'panel' }, h('h2', {}, `Who’s in (${g.players.length})`), h('ul', { class: 'joined' }, g.players.map((p) => h('li', {}, h('span', {}, p.username, p.is_me && h('i', {}, 'You')), h('span', { class: p.pick_count ? 'done' : 'muted' }, p.pick_count ? 'Picked' : 'Not picked yet')))), h('p', { class: 'muted' }, 'Everyone’s picks are revealed when they lock.')));
}

export async function leaderboard(id) {
  const root = h('div', {});
  const load = async () => {
    const g = await rpc('group_view', { p_group: id });
    const draw = () => root.replaceChildren(head(g, 'board'), g.locked ? board(g, draw) : lobby(g, () => load().catch((e) => toast(e.message))));
    draw();
  };
  await load();
  return root;
}

export async function chartPage(id) {
  const [g, rows] = await Promise.all([rpc('group_view', { p_group: id }), rpc('group_history', { p_group: id })]);
  const root = h('div', {});
  const draw = () => root.replaceChildren(head(g, 'chart'), h('div', { class: 'bar' }, modeSwitch(draw), h('p', { class: 'muted' }, 'Score since the start, in %')),
    rows.length ? scoreChart(rows, mode === 'div' ? 'score_div' : 'score') : empty('Nothing to chart yet', 'The first point appears after the first daily update.'));
  draw();
  return root;
}

const FILTERS = [[null, 'Popular'], ['us', 'US'], ['ireland', 'Ireland'], ['uk', 'UK'], ['crypto', 'Crypto'], ['commodity', 'Commodities'], ['etf', 'ETFs']];
export async function pickPage(id, go) {
  const g = await rpc('group_view', { p_group: id });
  if (g.locked) return h('div', {}, head(g, 'pick'), empty('Picks are locked', 'This competition has started, so picks can’t be changed.', h('a', { class: 'btn primary', href: `#/g/${id}` }, 'See the leaderboard')));
  const saved = g.players.find((p) => p.is_me).picks;
  let chosen = saved.map((p) => ({ id: p.asset_id, symbol: p.symbol, name: p.name, exchange: p.exchange, currency: p.currency }));
  const key = (l) => l.map((a) => a.id).join();
  const original = key(chosen);
  let cat = null, seq = 0, timer, shown = [];

  const results = h('div', { class: 'results', 'aria-live': 'polite', 'aria-busy': 'true' }, loading(6));
  const tray = h('div', { class: 'tray' });
  const chips = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter' });
  const input = h('input', { type: 'search', id: 'q', placeholder: 'Company name or ticker', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', oninput: () => { clearTimeout(timer); timer = setTimeout(search, 160); drawChips(); } });

  const toggle = (a) => {
    if (chosen.some((c) => c.id === a.id)) chosen = chosen.filter((c) => c.id !== a.id);
    else if (chosen.length === 2) return toast('You can pick two at most. Remove one first.');
    else chosen = [...chosen, a];
    drawTray(); drawResults();
  };
  function drawResults() {
    if (!shown.length) {
      const q = input.value.trim();
      results.replaceChildren(empty('No matches', q ? `Nothing found for “${q}”${cat ? ' in this category' : ''}. Check the spelling or try the ticker.` : 'Nothing in this category yet.', cat && q && h('button', { class: 'btn', onclick: () => { cat = null; drawChips(); search(); } }, 'Search everything')));
      return;
    }
    results.replaceChildren(...shown.map((a) => {
      const on = chosen.some((c) => c.id === a.id);
      return h('button', { type: 'button', class: 'result', 'aria-pressed': String(on), onclick: () => toggle(a) },
        h('span', { class: 'asset' }, h('b', {}, a.name), h('small', {}, `${a.symbol} · ${a.exchange} · ${currencyName(a.currency)}`)), h('span', { class: 'tick', 'aria-hidden': 'true' }, on ? 'Picked' : 'Pick'));
    }));
  }
  async function search() {
    const mine = ++seq;
    results.setAttribute('aria-busy', 'true');
    try {
      const rows = await rpc('search_assets', { q: input.value, cat });
      if (mine !== seq) return; // A newer search has started.
      shown = rows; drawResults();
    } catch (e) { if (mine === seq) results.replaceChildren(errorBox(e, search)); }
    if (mine === seq) results.removeAttribute('aria-busy');
  }
  function drawChips() {
    chips.replaceChildren(...FILTERS.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(cat === v), onclick: () => { cat = v; drawChips(); search(); } }, v === null && input.value.trim() ? 'All' : t)));
  }
  function drawTray() {
    const slot = (a, i) => (a ? h('div', { class: 'slot full' }, h('span', {}, h('b', {}, a.name), h('small', {}, a.symbol)), h('button', { type: 'button', 'aria-label': `Remove ${a.name}`, onclick: () => toggle(a) }, '×'))
      : h('div', { class: 'slot' }, i ? 'Second pick (optional)' : 'First pick'));
    const same = key(chosen) === original;
    const save = h('button', { class: 'btn primary', disabled: !chosen.length || same, onclick: async () => {
      save.disabled = true; save.textContent = 'Saving…';
      try { await rpc('set_picks', { p_group: id, p_assets: chosen.map((a) => a.id) }); toast(`Saved. You can change them until ${day(g.start_date)}.`); go(`#/g/${id}`); }
      catch (e) { toast(e.message); drawTray(); }
    } }, same && chosen.length ? 'Picks saved' : chosen.length === 2 ? 'Confirm 2 picks' : chosen.length ? 'Confirm 1 pick' : 'Confirm picks');
    tray.replaceChildren(h('div', { class: 'slots' }, slot(chosen[0], 0), slot(chosen[1], 1)), save);
  }

  const reqList = h('ul', { class: 'requests' });
  const label = { pending: 'Checking tonight', added: 'Added', exists: 'Already listed', rejected: 'Not added' };
  const drawRequests = async () => { try { reqList.replaceChildren(...(await myRequests()).map((r) => h('li', {}, h('b', {}, r.ticker), ` ${label[r.status]}`, r.message && h('small', {}, r.message)))); } catch { /* the box still works without the list */ } };
  const ticker = h('input', { id: 'ticker', maxlength: '15', placeholder: 'e.g. SONY', autocomplete: 'off', autocapitalize: 'characters', required: true });
  const request = h('form', { class: 'panel request', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const r = await rpc('request_ticker', { p_ticker: ticker.value });
      if (r.status === 'exists') { input.value = ticker.value.trim(); cat = null; drawChips(); search(); input.focus(); toast('We already have that one. It’s in the results.'); }
      else { toast('Requested. We’ll check it in tonight’s update.'); ticker.value = ''; drawRequests(); }
    } catch (x) { toast(x.message); }
  } }, h('h2', {}, 'Can’t find it? Request a ticker'), h('label', { for: 'ticker' }, 'Yahoo Finance ticker'), h('div', { class: 'row' }, ticker, h('button', { class: 'btn' }, 'Request')), reqList);

  drawChips(); drawTray(); search(); drawRequests();
  return h('div', { class: 'picker' }, head(g, 'pick'),
    h('p', { class: 'deadline' }, 'Change your picks as often as you like until ', h('b', {}, `${day(g.start_date, true)}, 00:00 Irish time`), '. Then they lock for good.'),
    h('div', { class: 'searchbar' }, h('label', { for: 'q' }, 'Search'), input, chips), results, request, tray);
}
