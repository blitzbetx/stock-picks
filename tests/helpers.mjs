// A throwaway in-memory Postgres that imitates the parts of Supabase we rely on.
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { readFileSync } from 'node:fs';

export const A = '00000000-0000-4000-8000-00000000000a';
export const B = '00000000-0000-4000-8000-00000000000b';
export const C = '00000000-0000-4000-8000-00000000000c';

export async function makeDb() {
  const db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    -- Worst case: the project exposes every new object by default.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  await db.exec(readFileSync(new URL('../database/schema.sql', import.meta.url), 'utf8'));
  for (const [id, name] of [[A, 'alice'], [B, 'bob'], [C, 'carol']])
    await db.query('insert into auth.users values ($1,$2,$3)', [id, `${name}@example.com`, { username: name }]);
  await db.exec(`insert into public.assets (symbol, local_ticker, name, aliases, category, exchange, country, currency, status, popular_rank, market_cap_usd, source) values
    ('GC=F','GC=F','Gold','gold, xau','commodity','COMEX','US','USD','active',1,null,'t'),
    ('AAPL','AAPL','Apple Inc.','','us','Nasdaq','US','USD','active',3,4e12,'t'),
    ('APLE','APLE','Apple Hospitality REIT','','us','NYSE','US','USD','active',null,3e9,'t'),
    ('GL9.IR','GL9','Glanbia plc','glambia','ireland','Euronext Dublin','IE','EUR','active',null,4e9,'t'),
    ('VOD.L','VOD','Vodafone Group','','uk','LSE','GB','GBp','active',null,3e10,'t'),
    ('VOD','VOD','Vodafone Group ADR','','us','Nasdaq','US','USD','active',null,3e10,'t'),
    ('DEAD','DEAD','Dead Co','','us','NYSE','US','USD','hidden',null,1,'t');`);
  // Run queries as a signed-in player, an anonymous visitor (null) or the daily job.
  const as = (who) => async (sql, params = []) => db.transaction(async (tx) => {
    const role = who === 'service' ? 'service_role' : who ? 'authenticated' : 'anon';
    await tx.query(`select set_config('request.jwt.sub', $1, true)`, [who && who !== 'service' ? who : '']);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql, params)).rows;
  });
  const id = async (s) => Number((await db.query('select id from public.assets where symbol=$1', [s])).rows[0].id);
  return { db, as, id };
}
export const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
