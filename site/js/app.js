import { h, loading, errorBox } from './ui.js';
import { sb, session, profile, arrivedFromReset, linkError } from './api.js';
import * as A from './views-auth.js';
import { dashboard, settings } from './views-groups.js';
import { leaderboard, chartPage, pickPage } from './views-play.js';

const view = document.getElementById('view'), top = document.getElementById('top');
let user = null, name = '', turn = 0;
const store = { get: () => { try { return sessionStorage.getItem('join'); } catch { return null; } }, set: (v) => { try { v ? sessionStorage.setItem('join', v) : sessionStorage.removeItem('join'); } catch { /* ignore */ } } };
const go = (to = '#/groups') => { if (location.hash === to) render(); else location.hash = to; };

function header() {
  top.replaceChildren(h('a', { class: 'logo', href: user ? '#/groups' : '#/' }, h('img', { src: 'favicon.svg', alt: '', width: '28', height: '28' }), 'Stock Picks'),
    user ? h('a', { class: 'account', href: '#/settings' }, name || 'Settings') : h('a', { class: 'account', href: '#/login' }, 'Log in'));
}

async function render() {
  const mine = ++turn;
  const [, page = '', id, sub] = (location.hash || '#/').split('/');
  const s = await session();
  if (mine !== turn) return;
  if (s?.user.id !== user?.id) {
    user = s?.user ?? null; name = '';
    if (user) profile().then((p) => { name = p.username; header(); }).catch(() => {});
  }
  header();
  if (page === 'join') { store.set(id); return go(user ? '#/groups' : '#/signup'); }
  const isPublic = ['', 'signup', 'login', 'forgot'].includes(page);
  if (!user && !isPublic) return go('#/login');
  if (user && ['', 'signup', 'login'].includes(page)) return go();

  const pages = {
    '': A.landing, signup: () => A.signup(go), login: () => A.login(go), forgot: A.forgot, reset: () => A.reset(go),
    groups: () => { const c = store.get(); store.set(null); return dashboard(go, c); },
    settings: () => settings(user, go, (n) => { name = n; header(); }),
    g: () => (sub === 'pick' ? pickPage(id, go) : sub === 'chart' ? chartPage(id) : leaderboard(id)),
  };
  const make = pages[page] ?? (() => h('section', { class: 'empty' }, h('h1', {}, 'Page not found'), h('a', { class: 'btn', href: '#/' }, 'Go home')));
  view.replaceChildren(loading());
  let el;
  try { el = await make(); } catch (e) { el = errorBox(e, render); }
  if (mine !== turn) return;
  view.replaceChildren(el);
  document.title = [el.querySelector('h1')?.textContent, 'Stock Picks'].filter(Boolean).join(' · ');
  window.scrollTo(0, 0); view.focus({ preventScroll: true });
}

addEventListener('hashchange', render);
sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') setTimeout(render); });
await session(); // Lets Supabase finish reading a reset link before we route.
if (arrivedFromReset) history.replaceState(null, '', location.pathname + '#/reset');
else if (linkError) history.replaceState(null, '', location.pathname + '#/forgot');
render();
