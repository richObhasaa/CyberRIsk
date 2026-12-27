import { beforeAll, expect, it, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "crypto";
const scanState = vi.hoisted(() => ({ next: null as any }));
vi.mock("@backend/src/db/supabase", async () => {
  const f = await import("./pgfake");
  return { supabaseAdmin: { from: f.from, auth: { getUser: async (t: string) => { const u = f.usersByToken.get(t); return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "x" } }; }, admin: { getUserById: async (id: string) => ({ data: { user: { id, email: id.slice(0, 4) + "@x.io", user_metadata: {} } }, error: null }) } },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) } }, createSupabaseUserClient: () => ({}) };
});
vi.mock("@backend/src/modules/scanner/scanner.service", () => ({ runPassiveScan: async (i: any) => ({ targetUrl: i.targetUrl, resolvedIp: "1.2.3.4", scanProfile: i.profile, score: 80, summaryCounts: {}, scannedAt: new Date().toISOString(), ...scanState.next }) }));
import { createApp } from "@backend/src/index";
import { createFinding } from "@backend/src/modules/scanner/controlMap";
import { db, errors, setup, usersByToken } from "./pgfake";
const app = createApp();
const ids: any = {}; for (const r of ["admin", "lead", "aud", "contrib", "aud2"]) { ids[r] = randomUUID(); usersByToken.set(r, { id: ids[r], email: r + "@x.io" }); }
const U = "https://portal.acme.com/";
const healthy = (code = 200, url = U) => ({ http: { finalUrl: url, statusCode: code, hops: [] }, tls: { available: true, protocol: "TLSv1.3", authorized: true, daysRemaining: 90 }, redirect: { finalUrl: url, hops: [], httpProbedUrl: "http://x" }, dns: { resolved: true, answered: { txt: true, dmarc: true, caa: true } } });
const cookie = () => createFinding("COOKIE_MISSING_SECURE" as any, "high", "cookie", {});
let org = "", base = "";
const call = (t: string, m: "get" | "post" | "put" | "patch" | "delete", p: string, b?: any) => { const r = (request(app) as any)[m](p.startsWith("/api") ? p : base + p).set({ Authorization: "Bearer " + t }); return b === undefined ? r : r.send(b); };
const ok = async (r: any, s = 200) => { const x = await r; if (x.status !== s) console.log("UNEXPECTED", x.status, JSON.stringify(x.body), errors.slice(-3)); expect(x.status).toBe(s); return x.body; };
const show = (l: string, v: any) => console.log("##", l, JSON.stringify(v));
async function mkAsset(name: string, url = U) { return (await ok(call("lead", "post", "/assets", { name, asset_type: "web_app", url, environment: "prod", confidentiality: "high", integrity: "high", availability: "low" }), 201)).asset; }
async function mk(ps: string, pe: string, assets?: string[], extra: any = {}) { return ok(call("lead", "post", "/assessments", { title: "A " + ps, period_start: ps, period_end: pe, ...(assets ? { asset_ids: assets } : {}), ...extra }), 201); }
async function answer(id: string, lvl = 2) { const d = await ok(call("lead", "get", `/assessments/${id}`)); for (const c of d.controls) await ok(call("lead", "put", `/assessments/${id}/controls/${c.id}`, { is_applicable: true, claimed_maturity: lvl, confirm_carried_over: true })); return d.controls; }
beforeAll(async () => {
  await setup();
  org = (await ok(call("admin", "post", "/api/v1/orgs", { name: "Acme" }), 201)).organization.id; base = "/api/v1/orgs/" + org;
  for (const [u, r] of [["lead", "security_lead"], ["aud", "auditor"], ["contrib", "contributor"], ["aud2", "auditor"]]) await db.query("insert into organization_members (organization_id,user_id,role) values ($1,$2,$3)", [org, ids[u], r]);
});
let a1: string, asset: any;
it("lifecycle on real postgres", async () => {
  asset = await mkAsset("Portal");
  scanState.next = { observations: healthy(), findings: [cookie(), createFinding("CSP_MISSING" as any, "medium", "csp", {})] };
  await ok(call("lead", "post", `/assets/${asset.id}/scan`), 201);
  a1 = (await mk("2026-01-01", "2026-03-31")).assessment.id;
  await ok(call("lead", "patch", `/assessments/${a1}/scoping`, { scoping_answers: { physical_datacenter: false, public_web: true }, asset_ids: [asset.id] }));
  const ctrls = await answer(a1);
  await ok(call("lead", "post", `/assessments/${a1}/submit`));
  await ok(call("aud", "post", `/assessments/${a1}/review`, { control_reviews: [{ control_id: ctrls[0].id, auditor_review_status: "revision_required", auditor_comment: "fix" }], request_revision: true }));
  await ok(call("lead", "put", `/assessments/${a1}/controls/${ctrls[0].id}`, { claimed_maturity: 1 }));
  await ok(call("lead", "post", `/assessments/${a1}/submit`));
  await ok(call("aud", "post", `/assessments/${a1}/review`, { control_reviews: [{ control_id: ctrls[0].id, auditor_review_status: "approved", auditor_comment: null }] }));
  await ok(call("aud", "post", `/assessments/${a1}/finalize`, { auditor_summary: "all reviewed fine" }));
  const items = (await ok(call("lead", "get", `/poam`))).items; show("poam items", items.length); show("scan item", items.find((i: any) => i.scan_backed));
  const rep = await ok(call("aud", "get", `/assessments/${a1}/report`)); show("report", { missing: rep.poamGenerationMissing, frozen: rep.frozen, f: rep.openFindings.length, dom: rep.domains[0], sum: rep.executiveSummary });
  const d = await ok(call("lead", "get", "/dashboard")); show("dash", d);
  await ok(call("lead", "get", "/members")); show("sql errors", errors);
});
it("carry forward + finalize 2, then closing item 1 empties report 2", async () => {
  const c = await mk("2026-04-01", "2026-06-30", undefined, { carry_from_assessment_id: a1 }); show("carry", c.carryForwardSummary);
  const id = c.assessment.id; const s = await call("lead", "post", `/assessments/${id}/submit`); show("submit unconfirmed", [s.status, s.body.details.unconfirmed_carried_over.length]);
  await answer(id); await ok(call("lead", "post", `/assessments/${id}/submit`)); await ok(call("aud", "post", `/assessments/${id}/finalize`, { auditor_summary: "all reviewed fine" }));
  const r = await ok(call("lead", "get", `/assessments/${id}/report`)); show("report2 before", [r.poamItems.length, r.trackedInEarlierAudits.length]);
  await db.query("update poam_items set status='accepted_risk' where assessment_id=$1 and scan_finding_id is null", [a1]);
  const r2 = await ok(call("lead", "get", `/assessments/${id}/report`)); show("report2 after items closed in audit1 [own, tracked]", [r2.poamItems.length, r2.trackedInEarlierAudits.length, r2.domains[0].maturity_gap]);
});
it("403 page closes cookie item; workspace vs report disagree", async () => {
  const items = (await ok(call("lead", "get", `/poam`))).items; const it1 = items.find((i: any) => i.scan_backed && i.status === "open");
  scanState.next = { observations: healthy(403), findings: [] };
  const r = await ok(call("lead", "post", `/poam/${it1.id}/reverify`)); show("reverify on 403", [r.verified, r.inconclusive, r.item.status]);
  const w = await ok(call("lead", "get", `/assessments/${a1}`)); const rep = await ok(call("lead", "get", `/assessments/${a1}/report`));
  show("finalized audit: workspace findings vs report findings", [w.controls.flatMap((c: any) => c.openScanFindings).length, rep.openFindings.length]);
});
it("url change closes item", async () => {
  const as = await mkAsset("B", "https://b.acme.com/"); scanState.next = { observations: healthy(200, "https://b.acme.com/"), findings: [cookie()] };
  await ok(call("lead", "post", `/assets/${as.id}/scan`), 201);
  const id = (await mk("2026-07-01", "2026-07-31", [as.id])).assessment.id; await answer(id); await ok(call("lead", "post", `/assessments/${id}/submit`)); await ok(call("aud", "post", `/assessments/${id}/finalize`, { auditor_summary: "all reviewed fine" }));
  const item = (await ok(call("lead", "get", `/poam?assessment_id=${id}`))).items.find((i: any) => i.scan_backed);
  await ok(call("lead", "patch", `/assets/${as.id}`, { url: "https://www.example.com/" })); scanState.next = { observations: healthy(200, "https://www.example.com/"), findings: [] };
  const r = await ok(call("lead", "post", `/poam/${item.id}/reverify`)); show("reverify after URL change", [r.verified, r.item.status]);
});
it("unscanned new url counts as passing", async () => {
  const as = await mkAsset("C", "https://c.acme.com/"); scanState.next = { observations: healthy(200, "https://c.acme.com/"), findings: [] };
  await ok(call("lead", "post", `/assets/${as.id}/scan`), 201);
  await ok(call("lead", "patch", `/assets/${as.id}`, { url: "https://never-scanned.acme.com/" }));
  const now = new Date(); const id = (await mk("2026-08-01", "2026-08-31", [as.id])).assessment.id;
  const d = await ok(call("lead", "get", `/assessments/${id}`)); const web = d.controls.find((c: any) => c.code === "CTRL-WEB-HARDENING");
  const p = await ok(call("lead", "put", `/assessments/${id}/controls/${web.id}`, { claimed_maturity: 5 })); show("claim 5, no evidence, url never scanned", [p.controlAssessment.effective_maturity, p.controlAssessment.flags_json]);
});
it("draft does not see a scan; retired asset dead end", async () => {
  const as = await mkAsset("D", "https://d.acme.com/"); const id = (await mk("2026-09-01", "2026-09-30", [as.id])).assessment.id;
  const ctrls = await answer(id, 4);
  scanState.next = { observations: healthy(200, "https://d.acme.com/"), findings: [cookie()] }; await ok(call("lead", "post", `/assets/${as.id}/scan`), 201);
  const d = await ok(call("lead", "get", `/assessments/${id}`)); show("draft after scan: snapshot scan id, findings", [d.assetSnapshots[0].latest_scan_id, d.controls.flatMap((c: any) => c.openScanFindings).length]);
  await ok(call("lead", "post", `/assets/${as.id}/retire`));
  const s = await call("lead", "post", `/assessments/${id}/submit`); show("submit with retired asset", [s.status, s.body.code]);
  const d2 = await ok(call("lead", "get", `/assessments/${id}`));
  const s2 = await call("lead", "patch", `/assessments/${id}/scoping`, { scoping_answers: {}, asset_ids: d2.assetSnapshots.map((x: any) => x.asset_id) }); show("save scoping as the panel does", [s2.status, s2.body.code]);
  const s3 = await call("lead", "post", "/assessments", { title: "again", period_start: "2026-09-01", period_end: "2026-09-30" }); show("recreate", [s3.status, s3.body.code]);
  const del = await call("admin", "delete", `/assessments/${id}`); show("delete draft", del.status);
  const v = await call("lead", "post", `/assessments/${id}/submit`); void v; void ctrls;
});
it("uploader turned auditor verifies own evidence and finalizes", async () => {
  const up = await request(app).post(base + "/evidence").set({ Authorization: "Bearer contrib" }).field("title", "Policy").field("doc_type", "policy").field("evidence_date", "2026-10-01").attach("file", Buffer.from("%PDF-1.4 hello world hello"), "p.pdf");
  show("upload", up.status); const ev = up.body.evidence.id;
  const id = (await mk("2026-10-01", "2026-10-31", [])).assessment.id; const c = await answer(id); await ok(call("lead", "put", `/assessments/${id}/controls/${c[0].id}`, { claimed_maturity: 4 })); await ok(call("lead", "post", `/assessments/${id}/controls/${c[0].id}/evidence`, { evidence_id: ev })); await ok(call("lead", "post", `/assessments/${id}/submit`));
  const mem = (await ok(call("admin", "get", "/members"))).members.find((m: any) => m.user_id === ids.contrib); await ok(call("admin", "patch", `/members/${mem.id}`, { role: "auditor" }));
  const v = await call("contrib", "patch", `/evidence/${ev}/verify`, { auditor_status: "verified" }); const f = await call("contrib", "post", `/assessments/${id}/finalize`, { auditor_summary: "my own evidence ok" }); show("self verify, finalize", [v.status, f.status, f.body.code]);
  // auditor owner signs off own item
  const item = (await ok(call("lead", "get", `/poam?assessment_id=${id}`))).items[0]; if (item) { await ok(call("lead", "patch", `/poam/${item.id}`, { owner_user_id: ids.aud, status: "pending_reverify" })); const o = await call("aud", "patch", `/poam/${item.id}`, { status: "remediated", resolution_note: "I fixed it and checked it myself" }); show("owner auditor signs off", [o.status, o.body.item?.status]); }
  show("all sql errors", errors);
});
it("extra: owner auditor, flap during review, foreign ids, attach other site", async () => {
  const all = (await ok(call("lead", "get", `/poam?status=open`))).items; const item = all[0];
  await ok(call("lead", "patch", `/poam/${item.id}`, { owner_user_id: ids.aud, status: "pending_reverify" })); const o = await call("aud", "patch", `/poam/${item.id}`, { status: "remediated", resolution_note: "I fixed it and checked it myself" }); show("owner auditor signs off own item", [o.status, o.body.item?.status]);
  const as = await mkAsset("F", "https://f.acme.com/"); const good = { observations: healthy(200, "https://f.acme.com/"), findings: [] as any[] }; const bad = { ...good, findings: [cookie()] };
  scanState.next = bad; await ok(call("lead", "post", `/assets/${as.id}/scan`), 201);
  const id = (await mk("2026-11-01", "2026-11-30", [as.id])).assessment.id; await answer(id, 4); await ok(call("lead", "post", `/assessments/${id}/submit`));
  const enc = async () => (await ok(call("lead", "get", `/assessments/${id}`))).controls.find((c: any) => c.code === "CTRL-ENC-TRANSIT");
  show("submitted flags", (await enc()).controlAssessment.flags_json);
  scanState.next = good; await ok(call("lead", "post", `/assets/${as.id}/scan`), 201); scanState.next = bad; await ok(call("lead", "post", `/assets/${as.id}/scan`), 201);
  const fin = await call("aud", "post", `/assessments/${id}/finalize`, { auditor_summary: "all reviewed fine" });
  show("flap: finalize status, code, flags", [fin.status, fin.body.code, (await enc()).controlAssessment.flags_json, (await enc()).controlAssessment.effective_maturity]);
  const as2 = await mkAsset("G", "https://g.acme.com/"); scanState.next = { observations: healthy(200, "https://www.google.com/"), findings: [] };
  const qs = await ok(call("lead", "post", "/api/v1/scanner/quick-scan", { url: "https://www.google.com/", organization_id: org }), 201);
  const at = await call("lead", "post", `/api/v1/scanner/scans/${qs.scan.id}/attach-asset`, { existing_asset_id: as2.id }); show("attach foreign-site scan", [at.status, at.body.code]);
  show("all sql errors final", errors);
});
