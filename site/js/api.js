import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// A password-reset link lands here with its details in the address. Note that before Supabase reads and clears it.
const landed = new URLSearchParams(location.hash.slice(1));
export const arrivedFromReset = landed.get('type') === 'recovery';
export const linkError = landed.get('error_description');

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const FRIENDLY = {
  invalid_credentials: 'That email and password don’t match. Try again, or reset your password.',
  user_already_exists: 'There’s already an account with that email. Log in instead.',
  email_exists: 'There’s already an account with that email. Log in instead.',
  weak_password: 'Choose a stronger password.',
  same_password: 'Choose a password that’s different from your old one.',
  over_email_send_rate_limit: 'Too many emails have been sent. Wait an hour and try again.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes.',
  email_address_invalid: 'That email address isn’t valid.',
  23505: 'That username is taken.',
  23514: 'Usernames are 3 to 20 letters, numbers or underscores.',
};
export function fail(error) {
  if (/fetch|network|load failed/i.test(error.message ?? '') && !error.code) return new Error('Can’t reach the server. Check your connection and try again.');
  return new Error(FRIENDLY[error.code] ?? error.message ?? 'Something went wrong. Try again.');
}
const unwrap = ({ data, error }) => { if (error) throw fail(error); return data; };
export const rpc = async (name, args) => unwrap(await sb.rpc(name, args));
export const auth = async (promise) => unwrap(await promise);
export const session = async () => (await sb.auth.getSession()).data.session;
export const profile = async () => unwrap(await sb.from('profiles').select('username,monthly_email').single());
export const saveProfile = async (id, fields) => unwrap(await sb.from('profiles').update(fields).eq('id', id));
export const myRequests = async () => unwrap(await sb.from('ticker_requests').select('ticker,status,message').order('id', { ascending: false }).limit(5));
