import { h, pct, shortDay, day, change } from './ui.js';
const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; };

// Up to ten lines can't each have a distinguishable colour, so everyone is grey, your line is bold,
// and tapping a name highlights that player. Names, not colours, carry identity.
export function scoreChart(rows, key) {
  const dates = [...new Set(rows.map((r) => r.snap_date))];
  const players = new Map();
  for (const r of rows) { if (!players.has(r.username)) players.set(r.username, { name: r.username, me: r.is_me, pts: new Map() }); players.get(r.username).pts.set(r.snap_date, Number(r[key])); }
  const last = dates.at(-1);
  const all = [...players.values()].sort((a, b) => (b.pts.get(last) ?? -1e9) - (a.pts.get(last) ?? -1e9));
  let picked = all.find((p) => !p.me)?.name, at = null;

  const plot = h('div', { class: 'plot', tabindex: '0', role: 'group', 'aria-label': 'Score over time. Use left and right arrow keys to read each day, or open the table below.' });
  const tip = h('div', { class: 'tip', hidden: true });
  const legend = h('div', { class: 'legend', role: 'group', 'aria-label': 'Highlight a player' });
  const kind = (p) => (p.me ? 'mine' : p.name === picked ? 'picked' : 'other');

  let geo;
  function draw() {
    const W = plot.clientWidth, H = W < 560 ? 280 : 380;
    if (!W) return;
    const values = [0, ...all.flatMap((p) => [...p.pts.values()])];
    let lo = Math.min(...values), hi = Math.max(...values);
    const raw = Math.max((hi - lo) / 4, 0.25), mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step; if (hi === lo) hi += step;
    const L = 52, R = 14, T = 12, B = 28;
    const x = (i) => (dates.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (dates.length - 1));
    const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true' });
    for (let v = lo; v <= hi + step / 2; v += step) {
      const zero = Math.abs(v) < step / 1e6;
      svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: zero ? 'zero' : 'grid' }), s('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, `${v > 1e-9 ? '+' : v < -1e-9 ? '−' : ''}${+Math.abs(v).toFixed(2)}%`));
    }
    const every = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor((W - L) / 80))));
    dates.forEach((d, i) => { if (i % every === 0) svg.append(s('text', { x: x(i), y: H - 8, 'text-anchor': dates.length === 1 ? 'middle' : i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle' }, shortDay(d))); });
    const order = { other: 0, picked: 1, mine: 2 };
    for (const p of [...all].sort((a, b) => order[kind(a)] - order[kind(b)])) {
      let d = '', pen = false, end;
      dates.forEach((dt, i) => { const v = p.pts.get(dt); if (v === undefined) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; end = [x(i), y(v)]; });
      svg.append(s('path', { d, class: `line ${kind(p)}` }));
      if (end) svg.append(s('circle', { cx: end[0], cy: end[1], r: kind(p) === 'other' ? 3 : 5, class: `dot ${kind(p)}` }));
    }
    const cross = s('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
    svg.append(cross);
    plot.replaceChildren(svg, tip);
    geo = { W, x, cross };
    if (at !== null) show(at);
  }
  function show(i) {
    at = Math.max(0, Math.min(dates.length - 1, i));
    const d = dates[at], px = geo.x(at);
    geo.cross.setAttribute('x1', px); geo.cross.setAttribute('x2', px); geo.cross.setAttribute('visibility', 'visible');
    tip.replaceChildren(h('b', {}, day(d)), ...all.filter((p) => p.pts.has(d)).sort((a, b) => b.pts.get(d) - a.pts.get(d)).map((p) => h('div', {}, h('i', { class: kind(p) }), h('span', {}, p.name), h('span', { class: 'num' }, pct(p.pts.get(d))))));
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(geo.W - w, px > geo.W / 2 ? px - w - 12 : px + 12))}px`;
  }
  const hide = () => { at = null; tip.hidden = true; geo?.cross.setAttribute('visibility', 'hidden'); };
  const near = (e) => { const r = plot.getBoundingClientRect(), px = e.clientX - r.left; let best = 0; dates.forEach((_, i) => { if (Math.abs(geo.x(i) - px) < Math.abs(geo.x(best) - px)) best = i; }); show(best); };
  plot.addEventListener('pointermove', near); plot.addEventListener('pointerdown', near);
  plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (e) => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (n) { e.preventDefault(); show((at ?? (n > 0 ? -1 : dates.length)) + n); } if (e.key === 'Escape') hide(); });

  function drawLegend() {
    legend.replaceChildren(...all.map((p) => h('button', { type: 'button', 'aria-pressed': String(p.name === picked || p.me), disabled: p.me, onclick: () => { picked = p.name; drawLegend(); draw(); } },
      h('i', { class: kind(p) }), p.me ? `${p.name} (you)` : p.name, ' ', change(p.pts.get(last)))));
  }
  drawLegend();
  new ResizeObserver(draw).observe(plot);
  return h('div', { class: 'chart panel' }, legend, plot,
    h('details', { class: 'data' }, h('summary', {}, 'Show as a table'), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Date'), all.map((p) => h('th', { scope: 'col' }, p.name)))),
      h('tbody', {}, [...dates].reverse().map((d) => h('tr', {}, h('th', { scope: 'row' }, shortDay(d)), all.map((p) => h('td', { class: 'num' }, pct(p.pts.get(d)))))))))));
}
