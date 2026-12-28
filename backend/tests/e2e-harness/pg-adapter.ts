import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";

const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");
const SEED_FILE = path.resolve(
  __dirname,
  "../../supabase/seed/001_nist_csf_2_seed.sql"
);

// Runtime tables created across migrations 001..007.
// Seed tables (frameworks, framework_domains, framework_requirements, controls,
// control_framework_mappings) are intentionally preserved across resets.
const RUNTIME_TABLES = [
  "audit_logs",
  "poam_items",
  "assessment_domain_results",
  "control_assessment_evidence",
  "control_assessments",
  "assessment_asset_snapshots",
  "assessment_editors",
  "assessments",
  "evidence_artifacts",
  "asset_scan_findings",
  "asset_scans",
  "organization_assets",
  "organization_domains",
  "organization_invites",
  "organization_members",
  "organizations",
] as const;

const POSTGREST_DEFAULT_LIMIT = 1000;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

let db: PGlite | null = null;

function getDb(): PGlite {
  if (!db) {
    throw new Error("PGlite database has not been initialized. Call initDatabase() first.");
  }
  return db;
}

function quoteIdent(name: string): string {
  const trimmed = name.trim();
  if (!IDENTIFIER_RE.test(trimmed)) {
    throw new Error(`Invalid SQL identifier: ${JSON.stringify(name)}`);
  }
  return `"${trimmed}"`;
}

function formatIsValue(value: unknown): string {
  if (value === null || value === "null" || value === "NULL") return "NULL";
  if (value === true || value === "true" || value === "TRUE") return "TRUE";
  if (value === false || value === "false" || value === "FALSE") return "FALSE";
  throw new Error(`Unsupported .is() value: ${JSON.stringify(value)}`);
}

export async function initDatabase(): Promise<void> {
  if (db) {
    await db.close();
  }

  db = new PGlite();
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    SET TIME ZONE 'UTC';
  `);

  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of migrationFiles) {
    const rawSql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    const sql = rawSql.replace(/CREATE EXTENSION[^;]*;/gi, "");
    await db.exec(sql);
  }

  const seedSql = fs.readFileSync(SEED_FILE, "utf8");
  await db.exec(seedSql);

  const countResult = await db.query<{ c: number }>(
    "SELECT count(*)::int AS c FROM controls"
  );
  const controlCount = Number(countResult.rows[0]?.c ?? 0);
  if (controlCount !== 36) {
    throw new Error(
      `Expected 36 seeded controls after migrations/seed, found ${controlCount}`
    );
  }
}

export async function resetDatabase(): Promise<void> {
  const database = getDb();
  const tableList = RUNTIME_TABLES.map(quoteIdent).join(", ");
  await database.exec(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE;`);
}

export async function closeDatabase(): Promise<void> {
  if (db) {
    const current = db;
    db = null;
    await current.close();
  }
}

type OpKind = "select" | "insert" | "upsert" | "update" | "delete";
type Cardinality = "many" | "single" | "maybeSingle";

interface QueryError {
  message: string;
  code?: string;
}

interface QueryResult {
  data: unknown;
  count?: number | null;
  error: QueryError | null;
}

export interface SelectOptions {
  count?: "exact" | "planned" | "estimated";
  head?: boolean;
}

export interface UpsertOptions {
  onConflict?: string;
  ignoreDuplicates?: boolean;
}

export function from(table: string) {
  const tableIdent = quoteIdent(table);
  let op: OpKind = "select";
  let payload: unknown = null;
  let cols = "*";
  let returning = false;
  let conflictCols: string[] = [];
  let ignoreDuplicates = false;
  let countRequested = false;
  let headOnly = false;
  let cardinality: Cardinality = "many";
  let limitVal: number | null = null;
  let rangeVal: [number, number] | null = null;
  const orders: string[] = [];
  const whereClauses: string[] = [];
  const args: unknown[] = [];

  const bind = (value: unknown): string => {
    args.push(value);
    return `$${args.length}`;
  };

  const formatColumns = (prefix = ""): string => {
    const trimmed = cols.trim();
    if (trimmed === "*" || trimmed === "") {
      return prefix ? `${prefix}.*` : "*";
    }
    return trimmed
      .split(",")
      .map((col) => {
        const quoted = quoteIdent(col);
        return prefix ? `${prefix}.${quoted}` : quoted;
      })
      .join(", ");
  };

  const buildWhere = (tablePrefix: string): string => {
    if (whereClauses.length === 0) return "";
    const resolved = whereClauses.map((clause) =>
      clause.replace(/@@/g, tablePrefix)
    );
    return ` WHERE ${resolved.join(" AND ")}`;
  };

  const run = async (): Promise<QueryResult> => {
    try {
      const database = getDb();
      let totalCount: number | undefined;

      if (op === "select") {
        if (countRequested) {
          const countSql = `SELECT count(*)::int AS c FROM ${tableIdent}${buildWhere("")}`;
          const countRes = await database.query<{ c: number }>(countSql, args);
          totalCount = Number(countRes.rows[0]?.c ?? 0);
          if (headOnly) {
            return { data: null, count: totalCount, error: null };
          }
        }

        let offset = 0;
        let limit = POSTGREST_DEFAULT_LIMIT;
        if (rangeVal) {
          offset = Math.max(0, rangeVal[0]);
          limit = Math.min(
            POSTGREST_DEFAULT_LIMIT,
            Math.max(0, rangeVal[1] - rangeVal[0] + 1)
          );
        }
        if (limitVal !== null) {
          limit = Math.max(0, Math.min(limit, limitVal));
        }

        const orderSql =
          orders.length > 0 ? ` ORDER BY ${orders.join(", ")}` : "";
        const selectSql = `SELECT ${formatColumns()} FROM ${tableIdent}${buildWhere("")}${orderSql} LIMIT ${limit} OFFSET ${offset}`;

        const res = await database.query<{ j: unknown[] }>(
          `WITH t AS (${selectSql}) SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS j FROM t`,
          args
        );
        const rows = res.rows[0]?.j ?? [];

        const withCount = countRequested ? { count: totalCount ?? rows.length } : {};
        if (cardinality === "single") {
          return rows.length === 1
            ? { data: rows[0], ...withCount, error: null }
            : {
                data: null,
                ...withCount,
                error: {
                  code: "PGRST116",
                  message: `Expected a single row, got ${rows.length}`,
                },
              };
        }
        if (cardinality === "maybeSingle") {
          return rows.length > 1
            ? {
                data: null,
                ...withCount,
                error: {
                  code: "PGRST116",
                  message: `Expected zero or one row, got ${rows.length}`,
                },
              }
            : { data: rows[0] ?? null, ...withCount, error: null };
        }
        return { data: rows, ...withCount, error: null };
      }

      let mutationSql = "";
      if (op === "insert" || op === "upsert") {
        const records = (Array.isArray(payload) ? payload : [payload]).filter(
          (row): row is Record<string, unknown> =>
            row !== null && typeof row === "object"
        );
        if (records.length === 0) {
          return { data: returning ? [] : null, error: null };
        }

        const keySet = new Set<string>();
        for (const record of records) {
          for (const [k, v] of Object.entries(record)) {
            if (v !== undefined) keySet.add(k);
          }
        }
        const keys = Array.from(keySet);
        const quotedKeys = keys.map(quoteIdent).join(", ");
        const jsonParam = bind(JSON.stringify(records));

        if (keys.length === 0) {
          mutationSql = `INSERT INTO ${tableIdent} DEFAULT VALUES`;
        } else {
          mutationSql = `INSERT INTO ${tableIdent} (${quotedKeys}) SELECT ${quotedKeys} FROM jsonb_populate_recordset(NULL::${tableIdent}, ${jsonParam}::jsonb)`;
        }

        if (op === "upsert") {
          const conflictTarget =
            conflictCols.length > 0
              ? `(${conflictCols.map(quoteIdent).join(", ")}) `
              : "";
          if (ignoreDuplicates || keys.length === 0) {
            mutationSql += ` ON CONFLICT ${conflictTarget}DO NOTHING`;
          } else {
            const setAssignments = keys
              .map((k) => `${quoteIdent(k)} = EXCLUDED.${quoteIdent(k)}`)
              .join(", ");
            mutationSql += ` ON CONFLICT ${conflictTarget}DO UPDATE SET ${setAssignments}`;
          }
        }

        mutationSql += ` RETURNING ${formatColumns()}`;
      } else if (op === "update") {
        const record =
          payload && typeof payload === "object"
            ? (payload as Record<string, unknown>)
            : {};
        const keys = Object.keys(record).filter((k) => record[k] !== undefined);
        if (keys.length === 0) {
          return { data: returning ? [] : null, error: null };
        }

        const jsonParam = bind(JSON.stringify(record));
        const setClause = keys
          .map((k) => `${quoteIdent(k)} = _p.${quoteIdent(k)}`)
          .join(", ");
        mutationSql = `UPDATE ${tableIdent} SET ${setClause} FROM jsonb_populate_record(NULL::${tableIdent}, ${jsonParam}::jsonb) AS _p${buildWhere(`${tableIdent}.`)} RETURNING ${formatColumns(tableIdent)}`;
      } else {
        mutationSql = `DELETE FROM ${tableIdent}${buildWhere("")} RETURNING ${formatColumns()}`;
      }

      const res = await database.query<{ j: unknown[] }>(
        `WITH t AS (${mutationSql}) SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS j FROM t`,
        args
      );
      const rows = res.rows[0]?.j ?? [];

      if (!returning) {
        return { data: null, error: null };
      }
      if (cardinality === "single") {
        return rows.length === 1
          ? { data: rows[0], error: null }
          : {
              data: null,
              error: {
                code: "PGRST116",
                message: `Expected a single row, got ${rows.length}`,
              },
            };
      }
      if (cardinality === "maybeSingle") {
        return rows.length > 1
          ? {
              data: null,
              error: {
                code: "PGRST116",
                message: `Expected zero or one row, got ${rows.length}`,
              },
            }
          : { data: rows[0] ?? null, error: null };
      }
      return { data: rows, error: null };
    } catch (err) {
      const e = err as { message?: string; code?: string };
      return {
        data: null,
        error: {
          message: e?.message ?? String(err),
          code: e?.code,
        },
      };
    }
  };

  const builder = {
    select(columns = "*", opts?: SelectOptions) {
      cols = columns;
      if (op !== "select") {
        returning = true;
      }
      if (opts?.count) {
        countRequested = true;
        headOnly = Boolean(opts.head);
      }
      return builder;
    },
    insert(data: unknown) {
      op = "insert";
      payload = data;
      return builder;
    },
    upsert(data: unknown, opts?: UpsertOptions) {
      op = "upsert";
      payload = data;
      conflictCols = opts?.onConflict
        ? opts.onConflict
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean)
        : [];
      ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
      return builder;
    },
    update(data: unknown) {
      op = "update";
      payload = data;
      return builder;
    },
    delete() {
      op = "delete";
      return builder;
    },
    eq(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} = ${bind(val)}`);
      return builder;
    },
    neq(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} <> ${bind(val)}`);
      return builder;
    },
    lt(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} < ${bind(val)}`);
      return builder;
    },
    gt(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} > ${bind(val)}`);
      return builder;
    },
    lte(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} <= ${bind(val)}`);
      return builder;
    },
    gte(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} >= ${bind(val)}`);
      return builder;
    },
    in(col: string, values: unknown[]) {
      if (!Array.isArray(values) || values.length === 0) {
        whereClauses.push("FALSE");
      } else {
        const placeholders = values.map(bind).join(", ");
        whereClauses.push(`@@${quoteIdent(col)} IN (${placeholders})`);
      }
      return builder;
    },
    is(col: string, val: unknown) {
      whereClauses.push(`@@${quoteIdent(col)} IS ${formatIsValue(val)}`);
      return builder;
    },
    not(col: string, operator: string, val: unknown) {
      const normalizedOp = operator.trim().toLowerCase();
      const ident = quoteIdent(col);
      if (normalizedOp === "is") {
        whereClauses.push(`@@${ident} IS NOT ${formatIsValue(val)}`);
      } else if (normalizedOp === "eq") {
        whereClauses.push(`@@${ident} <> ${bind(val)}`);
      } else if (normalizedOp === "in") {
        const list = Array.isArray(val) ? val : [];
        if (list.length === 0) {
          whereClauses.push("TRUE");
        } else {
          whereClauses.push(`@@${ident} NOT IN (${list.map(bind).join(", ")})`);
        }
      } else if (normalizedOp === "ilike") {
        whereClauses.push(`@@${ident} NOT ILIKE ${bind(val)}`);
      } else {
        throw new Error(`Unsupported .not() operator: ${operator}`);
      }
      return builder;
    },
    ilike(col: string, pattern: string) {
      whereClauses.push(`@@${quoteIdent(col)} ILIKE ${bind(pattern)}`);
      return builder;
    },
    order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
      const direction = opts?.ascending === false ? "DESC" : "ASC";
      const nulls =
        opts?.nullsFirst === true
          ? " NULLS FIRST"
          : opts?.nullsFirst === false
            ? " NULLS LAST"
            : "";
      orders.push(`${quoteIdent(col)} ${direction}${nulls}`);
      return builder;
    },
    range(fromIdx: number, toIdx: number) {
      rangeVal = [fromIdx, toIdx];
      return builder;
    },
    limit(count: number) {
      limitVal = count;
      return builder;
    },
    single() {
      cardinality = "single";
      return run();
    },
    maybeSingle() {
      cardinality = "maybeSingle";
      return run();
    },
    then<TResult1 = QueryResult, TResult2 = never>(
      onfulfilled?:
        | ((value: QueryResult) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return run().then(onfulfilled, onrejected);
    },
  };

  return builder;
}
