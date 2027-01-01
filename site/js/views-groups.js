import { h, form, toast, day, change, empty, loading, errorBox } from './ui.js';
import { sb, rpc, profile, saveProfile, auth } from './api.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function groupCard(g) {
  const state = g.finalized ? 'Finished' : g.locked ? 'Live' : 'Starts ' + day(g.start_date);
  const needs = !g.locked && !g.picks;
  return h('a', { class: 'group', href: `#/g/${g.id}${needs ? '/pick' : ''}` },
    h('div', {}, h('h2', {}, g.name), h('p', {}, h('span', { class: 'state' + (g.locked && !g.finalized ? ' live' : '') }, state), ` · ${plural(g.players, 'player')}`)),
    g.locked ? h('div', { class: 'standing' }, change(g.score, 'big'), h('small', {}, g.rank ? `#${g.rank} of ${g.players}` : 'No rank yet'))
      : h('div', { class: 'standing' }, h('span', { class: needs ? 'todo' : 'done' }, needs ? 'Make your picks' : plural(g.picks, 'pick') + ' saved')));
}

export function dashboard(go, pendingCode) {
  const list = h('div', { class: 'groups' }, loading(3));
  const join = form({
    fields: [{ name: 'code', label: 'Group code', maxlength: '7', value: pendingCode ?? '', autocomplete: 'off', autocapitalize: 'characters', class: 'code-input', hint: 'Six characters, from whoever set up the group.' }],
    submit: 'Join group', busy: 'Joining…',
    onsubmit: async ({ code }) => {
      const r = await rpc('join_group', { p_code: code });
      if (r.error) throw new Error(r.error);
      if (!r.already) toast('You’re in. Now make your picks.');
      go(`#/g/${r.id}${r.already ? '' : '/pick'}`);
    } });
  const local = new Date(Date.now() + 864e5);
  const tomorrow = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
  const create = form({
    fields: [{ name: 'name', label: 'Group name', minlength: '2', maxlength: '50', autocomplete: 'off' },
      { name: 'start', label: 'Start date', type: 'date', min: tomorrow, hint: 'Picks lock at 00:00 Irish time on this day. Dates can’t be changed later.' },
      { name: 'end', label: 'End date (optional)', type: 'date', min: tomorrow, required: false }],
    submit: 'Create group', busy: 'Creating…',
    onsubmit: async ({ name, start, end }) => {
      const r = await rpc('create_group', { p_name: name, p_start: start, p_end: end || null });
      toast('Group created'); go(`#/g/${r.id}`);
    } });
  const load = async () => {
    list.replaceChildren(loading(3));
    try {
      const groups = await rpc('my_groups');
      list.replaceChildren(...(groups.length ? groups.map(groupCard) : [empty('No groups yet', 'Join one with a code from a friend, or create your own and share the code.')]));
    } catch (e) { list.replaceChildren(errorBox(e, load)); }
  };
  load();
  return h('div', { class: 'dash' }, h('section', {}, h('h1', {}, 'My groups'), list),
    h('aside', {}, h('section', { class: 'panel' }, h('h2', {}, 'Join a group'), join), h('section', { class: 'panel' }, h('h2', {}, 'Create a group'), create)));
}

export async function settings(user, go, onName) {
  const p = await profile();
  const mail = h('input', { type: 'checkbox', role: 'switch', id: 'mail', checked: p.monthly_email, onchange: async () => {
    mail.disabled = true;
    try { await saveProfile(user.id, { monthly_email: mail.checked }); toast(mail.checked ? 'Monthly email is on' : 'Monthly email is off'); }
    catch (e) { mail.checked = !mail.checked; toast(e.message); }
    mail.disabled = false;
  } });
  const theme = h('select', { id: 'theme', onchange: () => {
    if (theme.value) { localStorage.setItem('theme', theme.value); document.documentElement.dataset.theme = theme.value; }
    else { localStorage.removeItem('theme'); delete document.documentElement.dataset.theme; }
  } }, [['', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v }, t)));
  theme.value = document.documentElement.dataset.theme ?? '';
  return h('div', { class: 'settings' }, h('h1', {}, 'Settings'),
    h('section', { class: 'panel' }, h('h2', {}, 'Username'), form({
      fields: [{ name: 'username', label: 'Username', value: p.username, minlength: '3', maxlength: '20', pattern: '[A-Za-z0-9_]{3,20}', autocomplete: 'off', autocapitalize: 'none' }],
      submit: 'Save username', busy: 'Saving…',
      onsubmit: async ({ username }) => { await saveProfile(user.id, { username }); onName(username); toast('Username saved'); } })),
    h('section', { class: 'panel' },
      h('div', { class: 'switch' }, h('label', { for: 'mail' }, 'Monthly email', h('small', {}, 'Your rank and results, once a month for each group.')), mail),
      h('div', { class: 'switch' }, h('label', { for: 'theme' }, 'Appearance'), theme)),
    h('section', { class: 'panel' }, h('p', {}, 'Logged in as ', h('b', {}, user.email), '. Only you can see this address.'),
      h('button', { class: 'btn', onclick: async () => { await auth(sb.auth.signOut({ scope: 'local' })); go('#/'); } }, 'Log out')));
}
