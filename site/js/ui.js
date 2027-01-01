// Tiny DOM helper. Text always goes in as text, never as HTML, so names can't inject code.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
let timer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), 3500);
}
// The sign is always written, so gains and losses never rely on colour alone.
export const pct = (n) => (n === null || n === undefined ? '–' : `${Math.round(n * 100) > 0 ? '+' : Math.round(n * 100) < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
export const tone = (n) => (n === null || n === undefined || Math.round(n * 100) === 0 ? 'flat' : n > 0 ? 'up' : 'down');
export const change = (n, cls = '') => h('span', { class: `num ${tone(n)} ${cls}` }, pct(n));
export function price(n, currency) {
  if (n === null || n === undefined) return '–';
  const digits = n < 1 ? 4 : 2;
  const num = { minimumFractionDigits: 2, maximumFractionDigits: digits };
  if (currency === 'GBp') return Number(n).toLocaleString('en-IE', num) + 'p';
  try { return Number(n).toLocaleString('en-IE', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...num }); }
  catch { return `${n} ${currency}`; }
}
export const currencyName = (c) => (c === 'GBp' ? 'pence' : c ?? '');
const asDay = (d) => new Date(d + 'T12:00:00');
export const day = (d, long) => asDay(d).toLocaleDateString('en-IE', long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' });
export const shortDay = (d) => asDay(d).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' });
export const when = (t) => new Date(t).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export const empty = (title, text, ...actions) => h('section', { class: 'empty' }, h('h2', {}, title), h('p', {}, text), ...actions);
export const loading = (rows = 4) => h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Loading' }, Array.from({ length: rows }, () => h('i')));
export const errorBox = (e, retry) => h('section', { class: 'empty error', role: 'alert' }, h('h2', {}, 'This didn’t load'), h('p', {}, e.message), retry && h('button', { class: 'btn', onclick: retry }, 'Try again'));

// A form that shows its own errors and can't be submitted twice.
export function form({ fields, submit, busy, onsubmit, after }) {
  const err = h('p', { class: 'form-error', role: 'alert' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, submit);
  const inputs = fields.map(({ label, hint, ...p }) => ({ p, el: h('input', { id: 'f-' + p.name, required: true, ...p, 'aria-describedby': hint ? 'h-' + p.name : null }), label, hint }));
  return h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = busy;
    try { await onsubmit(Object.fromEntries(new FormData(e.target))); }
    catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; btn.textContent = submit; }
  } }, inputs.map(({ p, el, label, hint }) => h('div', { class: 'field' }, h('label', { for: 'f-' + p.name }, label), el, hint && h('small', { id: 'h-' + p.name }, hint))), err, btn, after);
}
