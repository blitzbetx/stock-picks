import { h, form, toast, change } from './ui.js';
import { sb, auth, rpc, linkError } from './api.js';

const email = { name: 'email', label: 'Email', type: 'email', autocomplete: 'email', inputmode: 'email' };
const newPassword = { name: 'password', label: 'Password', type: 'password', autocomplete: 'new-password', minlength: '8', hint: 'At least 8 characters.' };
const card = (title, ...kids) => h('section', { class: 'auth' }, h('h1', {}, title), ...kids);

export function landing() {
  const demo = [['1', 'Aoife', 'Gold, Nike', 8.42], ['2', 'Conor', 'Ryanair', 5.1], ['3', 'You', 'Bitcoin, Glanbia', 2.37], ['4', 'Síle', 'Kerry Group', -3.06]];
  return h('div', { class: 'landing' },
    h('section', { class: 'hero' },
      h('h1', {}, 'Pick two. Lock them in. Find out who called it.'),
      h('p', {}, 'A stock-picking competition for you and your friends. Real prices, no real money.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/signup' }, 'Sign up'), h('a', { class: 'btn', href: '#/login' }, 'Log in'))),
    h('figure', { class: 'demo' }, h('figcaption', {}, 'Example leaderboard'),
      demo.map(([r, n, p, s]) => h('div', { class: 'demo-row' + (n === 'You' ? ' me' : '') }, h('b', { class: 'num' }, r), h('span', {}, n, h('small', {}, p)), change(s)))),
    h('section', { class: 'rules' },
      h('div', {}, h('h2', {}, 'Pick'), h('p', {}, 'Choose one or two from thousands of shares, funds, coins and commodities. Nobody sees your picks until they lock.')),
      h('div', {}, h('h2', {}, 'Lock'), h('p', {}, 'At midnight on the start date, picks lock for good and joining closes.')),
      h('div', {}, h('h2', {}, 'Watch'), h('p', {}, 'Scores update every day. Your score is the average % change of your picks.'))));
}

export const signup = (go) => card('Sign up', form({
  fields: [{ ...email, hint: 'Check it’s right. Password resets go here.' },
    { name: 'username', label: 'Username', autocomplete: 'username', minlength: '3', maxlength: '20', pattern: '[A-Za-z0-9_]{3,20}', autocapitalize: 'none', hint: 'This is what your friends see. Letters, numbers and underscores.' }, newPassword],
  submit: 'Create account', busy: 'Creating account…',
  onsubmit: async ({ email, username, password }) => {
    if (!(await rpc('username_available', { name: username }))) throw new Error('That username is taken. Try another.');
    await auth(sb.auth.signUp({ email: email.trim(), password, options: { data: { username } } }));
    go();
  },
  after: h('p', { class: 'aside' }, 'Already have an account? ', h('a', { href: '#/login' }, 'Log in')) }));

export const login = (go) => card('Log in', form({
  fields: [email, { ...newPassword, autocomplete: 'current-password', hint: null, minlength: null }],
  submit: 'Log in', busy: 'Logging in…',
  onsubmit: async ({ email, password }) => { await auth(sb.auth.signInWithPassword({ email: email.trim(), password })); go(); },
  after: h('p', { class: 'aside' }, h('a', { href: '#/forgot' }, 'Forgot password?'), h('a', { href: '#/signup' }, 'Create an account')) }));

export function forgot() {
  const box = card('Reset your password', linkError && h('p', { class: 'form-error' }, 'That reset link has expired or was already used. Send a new one.'), form({
    fields: [email], submit: 'Send reset link', busy: 'Sending…',
    onsubmit: async ({ email }) => {
      await auth(sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname }));
      box.replaceChildren(h('h1', {}, 'Check your email'), h('p', {}, `If ${email} has an account, a reset link is on its way. Look in spam too.`), h('a', { class: 'btn', href: '#/login' }, 'Back to log in'));
    } }));
  return box;
}

export const reset = (go) => card('Choose a new password', form({
  fields: [{ ...newPassword, label: 'New password' }], submit: 'Save password', busy: 'Saving…',
  onsubmit: async ({ password }) => { await auth(sb.auth.updateUser({ password })); toast('Password saved'); go(); } }));
