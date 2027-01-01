// Offline stand-in for Supabase's HTTP API, on top of the real schema and its security rules.
// Only for tests and local previews: it does not check passwords or signatures securely.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export const SERVICE_KEY = 'sb_secret_local_test';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (u) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.x`;
const ident = (s) => { if (!/^[a-z_0-9]+$/.test(s)) throw new Error('bad name ' + s); return `"${s}"`; };

export async function startFake(db, port = 0) {
  const users = new Map(); const sent = [];
  const publicUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: {}, user_metadata: u.meta, identities: [{ id: u.id }], created_at: new Date().toISOString() });
  const session = (u) => ({ access_token: token(u), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r-' + u.id, user: publicUser(u) });
  const addUser = async (email, password, meta) => {
    const u = { id: randomUUID(), email, password, meta };
    await db.query('insert into auth.users values ($1,$2,$3)', [u.id, email, meta]);
    users.set(email, u); return u;
  };

  async function auth(path, q, body, who, method) {
    if (path === '/signup') {
      if (users.has(body.email)) return [422, { code: 'user_already_exists', error_code: 'user_already_exists', msg: 'User already registered' }];
      try { return [200, session(await addUser(body.email, body.password, body.data ?? {}))]; }
      catch { return [500, { code: 'unexpected_failure', msg: 'Database error saving new user' }]; }
    }
    if (path === '/token') {
      const u = q.get('grant_type') === 'refresh_token' ? [...users.values()].find((x) => 'r-' + x.id === body.refresh_token) : users.get(body.email);
      if (!u || (body.password && u.password !== body.password)) return [400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }];
      return [200, session(u)];
    }
    if (path === '/recover') { sent.push({ to: body.email, redirect: q.get('redirect_to'), session: users.has(body.email) ? session(users.get(body.email)) : null }); return [200, {}]; }
    if (path === '/logout') return [204, null];
    if (path === '/user') {
      const u = [...users.values()].find((x) => x.id === who);
      if (!u) return [403, { msg: 'bad token' }];
      if (method === 'PUT' && body.password) { if (body.password === u.password) return [422, { code: 'same_password', msg: 'New password should be different from the old password.' }]; u.password = body.password; }
      return [200, publicUser(u)];
    }
    if (path.startsWith('/admin/users')) {
      if (method === 'POST') return [200, publicUser(await addUser(body.email, body.password, body.user_metadata))];
      const id = path.split('/')[3]; await db.query('delete from auth.users where id=$1', [id]); for (const [k, u] of users) if (u.id === id) users.delete(k);
      return [200, {}];
    }
    return [404, { msg: 'not found' }];
  }

  function filters(q, params) {
    const where = [];
    for (const [k, v] of q) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
      const [, op, val] = v.match(/^(\w+)\.(.*)$/s);
      if (op === 'is') where.push(`t.${ident(k)} is ${val === 'null' ? 'null' : 'not null'}`);
      else if (op === 'in') { params.push(val.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, ''))); where.push(`t.${ident(k)}::text = any($${params.length}::text[])`); }
      else { params.push(val); where.push(`t.${ident(k)} ${{ eq: '=', lte: '<=', gte: '>=', neq: '<>' }[op]} $${params.length}`); }
    }
    return where.length ? 'where ' + where.join(' and ') : '';
  }
  async function rest(tx, method, path, q, body, prefer) {
    const params = []; const t = path.slice(1);
    if (t.startsWith('rpc/')) {
      const fn = t.slice(4), args = Object.entries(body ?? {});
      const set = (await tx.query('select proretset s from pg_proc where proname=$1', [fn])).rows[0]?.s;
      const call = `public.${ident(fn)}(${args.map(([k], i) => `${ident(k)} => $${i + 1}`).join(',')})`;
      const r = await tx.query(set ? `select coalesce(jsonb_agg(to_jsonb(x)),'[]') r from ${call} x` : `select to_jsonb(${call}) r`, args.map(([, v]) => v));
      return r.rows[0].r;
    }
    const T = `public.${ident(t)}`, cols = (q.get('select') ?? '*').split(',').map((c) => (c === '*' ? 't.*' : 't.' + ident(c))).join(',');
    const back = /return=representation/.test(prefer);
    if (method === 'GET') {
      const order = (q.get('order') ?? '').split(',').filter(Boolean).map((o) => { const [c, d] = o.split('.'); return `t.${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}`; });
      const sql = `select ${cols} from ${T} t ${filters(q, params)} ${order.length ? 'order by ' + order.join(',') : ''} limit ${Math.min(+(q.get('limit') ?? 1000), 1000)} offset ${+(q.get('offset') ?? 0)}`;
      return (await tx.query(`select coalesce(jsonb_agg(to_jsonb(x)),'[]') r from (${sql}) x`, params)).rows[0].r;
    }
    if (method === 'DELETE') { await tx.query(`delete from ${T} t ${filters(q, params)}`, params); return null; }
    const rows = Array.isArray(body) ? body : [body], keys = Object.keys(rows[0]).map(ident);
    if (method === 'POST') {
      let conflict = '';
      if (/merge-duplicates/.test(prefer)) {
        const on = q.get('on_conflict')?.split(',') ?? (await tx.query(`select a.attname n from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=$1::regclass and i.indisprimary`, [T])).rows.map((r) => r.n);
        conflict = `on conflict (${on.map(ident)}) do update set ${keys.map((k) => `${k}=excluded.${k}`)}`;
      }
      const r = await tx.query(`insert into ${T} as t (${keys}) select ${keys} from jsonb_populate_recordset(null::${T}, $1) ${conflict} ${back ? 'returning ' + cols : ''}`, [JSON.stringify(rows)]);
      return back ? r.rows : null;
    }
    if (method === 'PATCH') {
      params.push(JSON.stringify(body));
      const r = await tx.query(`update ${T} t set ${keys.map((k) => `${k}=r.${k}`)} from jsonb_populate_record(null::${T}, $1) r ${filters(q, params)} ${back ? 'returning ' + cols : ''}`, params);
      return back ? r.rows : null;
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); res.end(data === null || data === undefined ? '' : JSON.stringify(data)); };
    if (req.method === 'OPTIONS') return send(200, {});
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const bearer = (req.headers.authorization ?? '').replace('Bearer ', '');
    let who = null; try { who = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url')).sub; } catch { /* anonymous */ }
    const service = req.headers.apikey === SERVICE_KEY;
    try {
      if (url.pathname.startsWith('/auth/v1')) return send(...await auth(url.pathname.slice(8), url.searchParams, body, who, req.method));
      const data = await db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.sub',$1,true)`, [service ? '' : who ?? '']);
        await tx.exec(`set local role ${service ? 'service_role' : who ? 'authenticated' : 'anon'}`);
        return rest(tx, req.method, url.pathname.replace('/rest/v1', ''), url.searchParams, body, req.headers.prefer ?? '');
      });
      if (/vnd\.pgrst\.object/.test(req.headers.accept ?? '')) return data.length === 1 ? send(200, data[0]) : send(406, { code: 'PGRST116', message: 'not one row' });
      send(data === null ? 204 : 200, data);
    } catch (e) { send(400, { code: e.code, message: e.message }); }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }), sent, addUser };
}
