import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const BACKEND_ROOT = path.resolve(__dirname, "../..");
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, "supabase", "migrations");
const SEED_FILE = path.join(BACKEND_ROOT, "supabase", "seed", "001_nist_csf_2_seed.sql");

const MIGRATION_FILES = [
  "001_core_orgs_rbac.sql",
  "002_domains_assets_scans.sql",
  "003_ccf_frameworks.sql",
  "004_evidence_vault.sql",
  "005_assessments_rules_poam.sql",
  "006_rls_and_audit_logs.sql",
] as const;

const ALL_TABLES = [
  "organizations",
  "organization_members",
  "organization_invites",
  "organization_domains",
  "organization_assets",
  "asset_scans",
  "asset_scan_findings",
  "frameworks",
  "framework_domains",
  "framework_requirements",
  "controls",
  "control_framework_mappings",
  "evidence_artifacts",
  "assessments",
  "assessment_editors",
  "assessment_asset_snapshots",
  "control_assessments",
  "control_assessment_evidence",
  "assessment_domain_results",
  "poam_items",
  "audit_logs",
] as const;

const ORG_SCOPED_TABLES = [
  "organizations",
  "organization_members",
  "organization_invites",
  "organization_domains",
  "organization_assets",
  "asset_scans",
  "asset_scan_findings",
  "evidence_artifacts",
  "assessments",
  "assessment_editors",
  "assessment_asset_snapshots",
  "control_assessments",
  "control_assessment_evidence",
  "assessment_domain_results",
  "poam_items",
  "audit_logs",
] as const;

const CCF_REFERENCE_TABLES = [
  "frameworks",
  "framework_domains",
  "framework_requirements",
  "controls",
  "control_framework_mappings",
] as const;

function readMigrations(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const file of MIGRATION_FILES) {
    result[file] = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  }
  return result;
}

describe("Assetra M1 Supabase migrations & NIST CSF 2.0 seed", () => {
  const migrations = readMigrations();
  const combinedSql = Object.values(migrations).join("\n");
  const seedSql = fs.readFileSync(SEED_FILE, "utf8");

  it("includes all 6 ordered migration files and enables pgcrypto", () => {
    for (const file of MIGRATION_FILES) {
      expect(fs.existsSync(path.join(MIGRATIONS_DIR, file))).toBe(true);
    }
    expect(migrations["001_core_orgs_rbac.sql"]).toMatch(
      /CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+"?pgcrypto"?;/i
    );
  });

  it("defines all 21 required tables across migrations 001..006", () => {
    expect(ALL_TABLES).toHaveLength(21);
    for (const table of ALL_TABLES) {
      const pattern = new RegExp(`CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${table}\\s*\\(`, "i");
      expect(combinedSql, `Missing CREATE TABLE for ${table}`).toMatch(pattern);
    }
  });

  it("enforces evidence_artifacts immutability trigger for finalized assessments", () => {
    const m005 = migrations["005_assessments_rules_poam.sql"];
    expect(m005).toMatch(/CREATE\s+TRIGGER\s+\w+\s+BEFORE\s+DELETE\s+OR\s+UPDATE\s+ON\s+evidence_artifacts/i);
    expect(m005).toMatch(/storage_path/i);
    expect(m005).toMatch(/sha256_hash/i);
    expect(m005).toMatch(/a\.status\s*=\s*'finalized'/i);
  });

  it("enforces append-only trigger on audit_logs", () => {
    const m006 = migrations["006_rls_and_audit_logs.sql"];
    expect(m006).toMatch(/RAISE\s+EXCEPTION\s+'audit_logs is append-only'/i);
    expect(m006).toMatch(/CREATE\s+TRIGGER\s+\w+\s+BEFORE\s+UPDATE\s+OR\s+DELETE\s+ON\s+audit_logs/i);
  });

  it("defines is_org_member helper and enables RLS with SELECT policies on all tables", () => {
    const m006 = migrations["006_rls_and_audit_logs.sql"];
    expect(m006).toMatch(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+is_org_member\s*\(\s*org_id\s+UUID\s*\)\s+RETURNS\s+BOOLEAN/i);
    expect(m006).toMatch(/auth\.uid\(\)/i);

    for (const table of ORG_SCOPED_TABLES) {
      expect(m006, `RLS not enabled on ${table}`).toMatch(
        new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY;`, "i")
      );
      expect(m006, `Missing SELECT policy on ${table}`).toMatch(
        new RegExp(`CREATE\\s+POLICY\\s+\\w+\\s+ON\\s+${table}\\s+FOR\\s+SELECT`, "i")
      );
    }

    for (const table of CCF_REFERENCE_TABLES) {
      expect(m006, `RLS not enabled on ${table}`).toMatch(
        new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY;`, "i")
      );
      expect(m006, `Missing read-only SELECT policy on ${table}`).toMatch(
        new RegExp(`CREATE\\s+POLICY\\s+\\w+\\s+ON\\s+${table}\\s+FOR\\s+SELECT\\s+USING\\s*\\(\\s*true\\s*\\)`, "i")
      );
    }
  });

  it("seeds nist_csf_2 framework and all 6 ordered domains", () => {
    expect(seedSql).toContain("'nist_csf_2'");
    expect(seedSql).toContain("'NIST Cybersecurity Framework'");
    expect(seedSql).toContain("'2.0'");

    const expectedDomains = [
      ["GV", "Govern", 1],
      ["ID", "Identify", 2],
      ["PR", "Protect", 3],
      ["DE", "Detect", 4],
      ["RS", "Respond", 5],
      ["RC", "Recover", 6],
    ] as const;

    for (const [code, name, order] of expectedDomains) {
      const pattern = new RegExp(`\\('${code}',\\s*'${name}',\\s*${order}\\)`);
      expect(seedSql, `Missing domain ${code}`).toMatch(pattern);
    }
  });

  it("seeds at least 36 canonical controls including the 4 exact scanner-linked controls and mappings", () => {
    const controlCodeMatches = [...seedSql.matchAll(/'(CTRL-[A-Z0-9-]+)',\s*\n/g)].map((m) => m[1]);
    const uniqueControls = new Set(controlCodeMatches);
    expect(uniqueControls.size).toBeGreaterThanOrEqual(36);

    const requiredScannerControls = [
      {
        code: "CTRL-ENC-TRANSIT",
        mapping: "PR.DS-02",
        assetTypes: '["web_app","api"]',
        scopingTags: '["public_web"]',
      },
      {
        code: "CTRL-WEB-HARDENING",
        mapping: "PR.PS-01",
        assetTypes: '["web_app","api"]',
        scopingTags: '["public_web"]',
      },
      {
        code: "CTRL-DOMAIN-DNS",
        mapping: "ID.RA-01",
        assetTypes: '["web_app","api"]',
        scopingTags: '["public_web"]',
      },
      {
        code: "CTRL-NET-EXPOSURE",
        mapping: "PR.IR-01",
        assetTypes: '["web_app","api","server","network"]',
        scopingTags: '["public_web","cloud_or_infra"]',
      },
    ];

    for (const ctrl of requiredScannerControls) {
      expect(uniqueControls.has(ctrl.code), `Missing control ${ctrl.code}`).toBe(true);
      expect(seedSql).toContain(`'${ctrl.assetTypes}'::jsonb`);
      expect(seedSql).toContain(`'${ctrl.scopingTags}'::jsonb`);
      expect(seedSql).toMatch(new RegExp(`\\('${ctrl.code}',\\s*'${ctrl.mapping}'\\)`));
    }

    // Multi-mapping requirement for CTRL-NET-EXPOSURE -> ID.AM-01
    expect(seedSql).toMatch(/\('CTRL-NET-EXPOSURE',\s*'ID\.AM-01'\)/);
  });

  it("gives every seeded control a valid JSON rubric_json containing plain-English keys 1..5", () => {
    const rubricMatches = [...seedSql.matchAll(/'(\{"1":.*?"5":.*?\})'::jsonb/g)];
    expect(rubricMatches.length).toBeGreaterThanOrEqual(36);

    for (const match of rubricMatches) {
      const parsed = JSON.parse(match[1]) as Record<string, unknown>;
      for (const level of ["1", "2", "3", "4", "5"]) {
        expect(typeof parsed[level]).toBe("string");
        expect((parsed[level] as string).trim().length).toBeGreaterThan(10);
      }
    }
  });

  it("is idempotent via ON CONFLICT clauses", () => {
    expect(seedSql).toMatch(/ON\s+CONFLICT\s*\(code\)\s+DO\s+UPDATE/i);
    expect(seedSql).toMatch(/ON\s+CONFLICT\s*\(framework_id,\s*code\)\s+DO\s+UPDATE/i);
    expect(seedSql).toMatch(/ON\s+CONFLICT\s*\(domain_id,\s*code\)\s+DO\s+UPDATE/i);
    expect(seedSql).toMatch(/ON\s+CONFLICT\s*\(control_id,\s*requirement_id\)\s+DO\s+NOTHING/i);
  });
});

describe("Assetra M4 migration 007", () => {
  const sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "007_poam_resolution_and_carry_forward.sql"),
    "utf8"
  );

  it.each([
    ["poam_items", "resolution_note", "TEXT"],
    ["poam_items", "resolved_by", "UUID"],
    ["poam_items", "resolved_at", "TIMESTAMPTZ"],
    ["control_assessments", "carried_over_unconfirmed", String.raw`BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+false`],
  ])("adds %s.%s idempotently", (table, column, type) => {
    const pattern = new RegExp(
      String.raw`ALTER\s+TABLE\s+${table}\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+${column}\s+${type}\s*;`,
      "i"
    );
    expect(sql).toMatch(pattern);
  });

  it("protects POA&M items from duplicates with partial unique indexes", () => {
    for (const col of ["control_assessment_id", "scan_finding_id"]) {
      const pattern = new RegExp(
        String.raw`CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+\w+\s+ON\s+poam_items\s*\(\s*assessment_id\s*,\s*${col}\s*\)\s+WHERE\s+${col}\s+IS\s+NOT\s+NULL\s*;`,
        "i"
      );
      expect(sql).toMatch(pattern);
    }
  });

  it("does not touch earlier migrations' tables destructively", () => {
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)/i);
    expect(sql).not.toMatch(/CREATE\s+TABLE/i);
  });
});
