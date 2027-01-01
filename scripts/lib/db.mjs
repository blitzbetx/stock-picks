import { createClient } from '@supabase/supabase-js';
export function adminClient() {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set (see .env.example).');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export const ok = ({ data, error }) => { if (error) throw new Error(`Database: ${error.message}`); return data; };
// Supabase returns at most 1000 rows per request, so read big tables in pages.
export async function readAll(makeQuery) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = ok(await makeQuery().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
