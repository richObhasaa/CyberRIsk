import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
export const B = "C:/Users/geral/Documents/code/Projects/webdev/CyberRIsk/backend";
export const db = new PGlite();
export const usersByToken = new Map<string, any>();
export const errors: any[] = [];
export async function setup() {
  await db.exec(`create schema auth; create function auth.uid() returns uuid language sql as 'select null::uuid'; set time zone 'UTC';`);
  for (const f of fs.readdirSync(B + "/supabase/migrations").sort()) {
    const sql = fs.readFileSync(`${B}/supabase/migrations/${f}`, "utf8").replace(/CREATE EXTENSION[^;]*;/g, "");
    await db.exec(sql);
  }
  await db.exec(fs.readFileSync(`${B}/supabase/migrations/007_poam_resolution_and_carry_forward.sql`, "utf8"));
  await db.exec(fs.readFileSync(`${B}/supabase/seed/001_nist_csf_2_seed.sql`, "utf8"));
}
const q = (c: string) => '"' + c.trim() + '"';
export function from(table: string) {
  let op = "select", payload: any = null, cols = "*", returning = false, conflict: string[] = [], ignore = false;
  let count = false, head = false, card = "many", lim: number | null = null, rng: [number, number] | null = null;
  const orders: string[] = []; const where: string[] = []; const args: any[] = [];
  const p = (v: any) => { args.push(v); return "$" + args.length; };
  const colList = () => cols === "*" ? "*" : cols.split(",").map(q).join(",");
  const run = async () => {
    try {
      let sql = ""; const w = () => (where.length ? " where " + where.join(" and ") : "");
      if (op === "select") {
        let total = 0;
        if (count) total = Number(((await db.query(`select count(*)::int c from ${q(table)}${w()}`.replace(/@@/g, ""), args)).rows[0] as any).c);
        if (head) return { data: null, count: total, error: null };
        let l = 1000, o = 0; if (rng) { o = rng[0]; l = Math.min(1000, rng[1] - rng[0] + 1); } if (lim !== null) l = Math.min(l, lim);
        sql = `select ${colList()} from ${q(table)}${w()}${orders.length ? " order by " + orders.join(",") : ""} limit ${l} offset ${o}`;
      } else if (op === "insert" || op === "upsert") {
        const arr = Array.isArray(payload) ? payload : [payload];
        const keys = [...new Set(arr.flatMap((r: any) => Object.keys(r).filter((k) => r[k] !== undefined)))];
        const ks = keys.map(q).join(",");
        sql = `insert into ${q(table)} (${ks}) select ${ks} from jsonb_populate_recordset(null::${q(table)}, ${p(JSON.stringify(arr))}::jsonb)`;
        if (op === "upsert") sql += ` on conflict (${conflict.map(q).join(",")}) do ` + (ignore ? "nothing" : "update set " + keys.map((k) => `${q(k)}=excluded.${q(k)}`).join(","));
        sql += ` returning ${colList()}`;
      } else if (op === "update") {
        const keys = Object.keys(payload).filter((k) => payload[k] !== undefined);
        const j = p(JSON.stringify(payload));
        sql = `update ${q(table)} set ${keys.map((k) => `${q(k)}=_p.${q(k)}`).join(",")} from jsonb_populate_record(null::${q(table)}, ${j}::jsonb) _p${w().replace(/@@/g, q(table) + ".")} returning ${cols === "*" ? q(table) + ".*" : cols.split(",").map((c) => q(table) + "." + q(c)).join(",")}`;
      } else sql = `delete from ${q(table)}${w()} returning ${colList()}`;
      sql = sql.replace(/@@/g, op === "update" ? q(table) + "." : "");
      const res = await db.query(`with t as (${sql}) select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) j from t`, args);
      let data = (res.rows[0] as any).j as any[];
      if (op !== "select" && !returning) return { data: null, error: null };
      if (card === "single") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { code: "PGRST116", message: "single got " + data.length } };
      if (card === "maybeSingle") return data.length > 1 ? { data: null, error: { code: "PGRST116", message: "maybeSingle got " + data.length } } : { data: data[0] ?? null, error: null };
      return { data, error: null };
    } catch (e: any) { errors.push({ table, op, msg: e.message, code: e.code }); return { data: null, error: { message: e.message, code: e.code } }; }
  };
  const b: any = {
    select: (c = "*", o?: any) => { cols = c; if (op !== "select") returning = true; if (o?.count) { count = true; head = !!o.head; } return b; },
    insert: (d: any) => { op = "insert"; payload = d; return b; },
    upsert: (d: any, o: any) => { op = "upsert"; payload = d; conflict = o.onConflict.split(","); ignore = !!o.ignoreDuplicates; return b; },
    update: (d: any) => { op = "update"; payload = d; return b; },
    delete: () => { op = "delete"; return b; },
    eq: (c: string, v: any) => (where.push(`@@${q(c)}=${p(v)}`), b), neq: (c: string, v: any) => (where.push(`@@${q(c)}<>${p(v)}`), b),
    lt: (c: string, v: any) => (where.push(`@@${q(c)}<${p(v)}`), b), gt: (c: string, v: any) => (where.push(`@@${q(c)}>${p(v)}`), b),
    in: (c: string, v: any[]) => (where.push(v.length ? `@@${q(c)} in (${v.map(p).join(",")})` : "false"), b),
    is: (c: string, v: any) => (where.push(`@@${q(c)} is ${v}`), b), not: (c: string, _o: string, v: any) => (where.push(`@@${q(c)} is not ${v}`), b),
    order: (c: string, o?: any) => (orders.push(q(c) + (o?.ascending === false ? " desc" : " asc")), b),
    range: (a: number, z: number) => ((rng = [a, z]), b), limit: (n: number) => ((lim = n), b),
    single: () => { card = "single"; return run(); }, maybeSingle: () => { card = "maybeSingle"; return run(); },
    then: (f: any, r: any) => run().then(f, r),
  };
  return b;
}
