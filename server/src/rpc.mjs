// Calls a database function for a signed-in person: POST /api/rpc/<name> with its arguments.
//
// Only functions in the "public" schema that the ea_user role may run can be called, with
// arguments checked against the function's own definition. The function runs as that
// person (see db.asUser), so the database's rules decide what it may do.
import { arrayLiteral } from './pg.mjs';
import { HttpError } from './http.mjs';

const SIMPLE = new Set(['uuid', 'text', 'boolean', 'integer', 'bigint', 'smallint', 'timestamp with time zone', 'jsonb', 'uuid[]', 'text[]', 'timestamp with time zone[]']);

export async function loadFunctions(db) {
  const row = await db.one(`
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', p.proname, 'set', p.proretset, 'ret', p.prorettype::regtype::text, 'defaults', p.pronargdefaults,
      'args', coalesce(to_jsonb(p.proargnames), '[]'::jsonb),
      'types', coalesce((select jsonb_agg(t::regtype::text order by ord) from unnest(p.proargtypes::oid[]) with ordinality x(t, ord)), '[]'::jsonb)
    )), '[]'::jsonb) as fns
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype and p.proargmodes is null
      and has_function_privilege('ea_user', p.oid, 'execute')`);
  const map = new Map();
  for (const f of row.fns) {
    if (f.args.length !== f.types.length || !f.types.every((t) => SIMPLE.has(t)) || !f.args.every((a) => /^[a-z_][a-z0-9_]*$/.test(a))) continue;
    if (!map.has(f.name)) map.set(f.name, []);
    map.get(f.name).push(f);
  }
  return map;
}

function toParam(value, type) {
  if (value === null || value === undefined) return null;
  if (type.endsWith('[]')) {
    if (!Array.isArray(value) || value.some((x) => x !== null && typeof x === 'object')) throw new HttpError(400, 'Bad request');
    return arrayLiteral(value);
  }
  if (type === 'jsonb') return JSON.stringify(value);
  if (typeof value === 'object') throw new HttpError(400, 'Bad request');
  return String(value);
}

export async function callFunction(db, functions, userId, name, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new HttpError(400, 'Bad request');
  const keys = Object.keys(args);
  // The version of the function whose arguments fit what was sent.
  const f = (functions.get(name) ?? []).find((c) => {
    const required = c.args.slice(0, c.args.length - c.defaults);
    return keys.every((k) => c.args.includes(k)) && required.every((a) => keys.includes(a));
  });
  if (!f) throw new HttpError(404, 'That action is not available.');
  const params = keys.map((k) => toParam(args[k], f.types[f.args.indexOf(k)]));
  const call = `public.${f.name}(${keys.map((k, i) => `${k} => $${i + 1}::${f.types[f.args.indexOf(k)]}`).join(', ')})`;
  const sql = f.ret === 'void' ? `select ${call}`
    : f.set ? `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as r from ${call} t`
    : `select to_jsonb(${call}) as r`;
  const { rows } = await db.asUser(userId, (c) => c.query(sql, params));
  return f.ret === 'void' ? null : rows[0]?.r ?? null;
}
