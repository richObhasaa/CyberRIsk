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
it("1 re-attach scan during auditor review", async () => {
  const as = await mkAsset("Portal", U);
  scanState.next = { targetUrl: U, observations: healthy(), findings: [cookie()] };
  await ok(call("lead","post",`/assets/${as.id}/scan`),201);
  // a scan WITHOUT findings from long before, to see fallback
  const id = (await mk("2026-01-01","2026-03-31",[as.id])).assessment.id;
  const c = await answer(id,4); await ok(call("lead","post",`/assessments/${id}/submit`));
  const look = async()=>{const d=await ok(call("aud","get",`/assessments/${id}`)); return {conflicts:d.controls.filter((x:any)=>x.controlAssessment.flags_json.includes("EVIDENCE_CONFLICT")).map((x:any)=>x.code), findings:d.controls.flatMap((x:any)=>x.openScanFindings).length}};
  show("submitted, auditor sees", await look());
  const f0 = await call("aud","post",`/assessments/${id}/finalize`,{auditor_summary:"all reviewed fine"}); show("finalize blocked before", [f0.status,f0.body.code]);
  const scanId = (await ok(call("lead","get",`/assets/${as.id}/scans`))).scans[0].id;
  const at = await call("lead","post",`/api/v1/scanner/scans/${scanId}/attach-asset`,{name:"decoy",confidentiality:"low",integrity:"low",availability:"low"});
  show("lead re-attaches the scan to a decoy asset", at.status);
  show("auditor now sees", await look());
  const f = await call("aud","post",`/assessments/${id}/finalize`,{auditor_summary:"all reviewed fine"}); show("finalize after", [f.status,f.body.code,f.body.assessment?.overall_maturity]);
  void c;
});
it("2 rubber stamp", async () => {
  const id = (await mk("2026-04-01","2026-06-30",[])).assessment.id;
  const up = await request(app).post(base+"/evidence").set({Authorization:"Bearer contrib"}).field("title","Lunch menu").field("doc_type","policy").field("evidence_date","2026-06-01").attach("file",Buffer.from("lunch menu"),"m.txt");
  const ev=up.body.evidence.id; const d=await ok(call("lead","get",`/assessments/${id}`));
  for(const c of d.controls){ await ok(call("contrib","put",`/assessments/${id}/controls/${c.id}`,{claimed_maturity:5})); await ok(call("contrib","post",`/assessments/${id}/controls/${c.id}/evidence`,{evidence_id:ev})); }
  await ok(call("lead","post",`/assessments/${id}/submit`)); await ok(call("aud","patch",`/evidence/${ev}/verify`,{auditor_status:"verified"}));
  const f=await call("aud","post",`/assessments/${id}/finalize`,{auditor_summary:"all reviewed fine"});
  show("one file on all controls, zero control reviews", [d.controls.length,f.status,f.body.code,f.body.assessment?.overall_maturity,f.body.assessment?.overall_risk_tier]);
  const log=(await db.query("select action,count(*)::int n from audit_logs where entity_id=$1 or entity_type like 'control%' group by 1 order by 1",[id])).rows; show("audit log actions for that assessment",log);
});
it("3 invites", async () => {
  usersByToken.set("ex",{id:randomUUID(),email:"ex@x.io"});
  const i1=(await ok(call("admin","post","/invites",{email:"ex@x.io",role:"security_lead"}),201)).invite; const i2=(await ok(call("admin","post","/invites",{email:"ex@x.io",role:"org_admin"}),201)).invite;
  const tok=(i:any)=>i.inviteUrl.split("/").pop();
  await ok(call("ex","post",`/api/v1/invites/${tok(i1)}/accept`)); const m=(await ok(call("admin","get","/members"))).members.find((x:any)=>x.email&&x.role==="security_lead"&&x.user_id===usersByToken.get("ex").id);
  await ok(call("admin","delete",`/members/${m.id}`)); show("removed member denied",(await call("ex","get","/poam")).status);
  const r=await call("ex","post",`/api/v1/invites/${tok(i2)}/accept`); show("re-joins with the leftover invite",[r.status,r.body.membership?.role]);
  const mm=(await ok(call("admin","get","/members"))).members.find((x:any)=>x.user_id===usersByToken.get("ex").id); if(mm) await ok(call("admin","delete",`/members/${mm.id}`));
  show("cancel invite route",(await call("admin","delete",`/invites/${i2.id}`)).status);
});
it("4 assigned_to outsider", async () => {
  const id=(await mk("2026-07-01","2026-07-31",[])).assessment.id; const d=await ok(call("lead","get",`/assessments/${id}`));
  const r=await call("lead","put",`/assessments/${id}/controls/${d.controls[0].id}`,{assigned_to:randomUUID()}); show("assign to unknown person",r.status);
  const r2=await call("lead","put",`/assessments/${id}/controls/${d.controls[0].id}`,{assigned_to:null}); void r2;
});
it("5 tenant + role sweep", async () => {
  const other=randomUUID(); usersByToken.set("mallory",{id:other,email:"m@evil.io"});
  const orgB=(await ok(call("mallory","post","/api/v1/orgs",{name:"Evil"}),201)).organization.id; const bB="/api/v1/orgs/"+orgB;
  const one=async(t:string,w="organization_id=$1")=>((await db.query(`select id from ${t} where ${w} limit 1`,[org])).rows[0] as any)?.id;
  const I:any={asset:await one("organization_assets"),scan:await one("asset_scans"),ev:await one("evidence_artifacts"),as:await one("assessments"),po:await one("poam_items"),mem:await one("organization_members")};
  I.ctrl=((await db.query("select control_id from control_assessments where assessment_id=$1 limit 1",[I.as])).rows[0] as any).control_id;
  await db.query("insert into organization_domains (organization_id,domain,verification_token) values ($1,'acme.com','t')",[org]); I.dom=await one("organization_domains");
  const S={asset:{name:"x"},ca:{claimed_maturity:1}};
  const R:any[]=[["get","/members"],["post","/invites",{email:"a@b.co",role:"auditor"}],["patch",`/members/${I.mem}`,{role:"auditor"}],["delete",`/members/${I.mem}`],["get","/domains"],["post","/domains",{domain:"evil.com"}],["post",`/domains/${I.dom}/verify`],["get","/assets"],["post","/assets",{name:"q",asset_type:"api",confidentiality:"low",integrity:"low",availability:"low"}],["patch",`/assets/${I.asset}`,S.asset],["post",`/assets/${I.asset}/retire`],["get",`/assets/${I.asset}/scans`],["post",`/assets/${I.asset}/scan`],["get","/evidence"],["get",`/evidence/${I.ev}/download`],["patch",`/evidence/${I.ev}/verify`,{auditor_status:"verified"}],["delete",`/evidence/${I.ev}`],["get","/assessments"],["post","/assessments",{title:"t",period_start:"2030-01-01",period_end:"2030-02-01"}],["get",`/assessments/${I.as}`],["get",`/assessments/${I.as}/report`],["patch",`/assessments/${I.as}/scoping`,{scoping_answers:{}}],["put",`/assessments/${I.as}/controls/${I.ctrl}`,S.ca],["post",`/assessments/${I.as}/controls/${I.ctrl}/evidence`,{evidence_id:I.ev}],["delete",`/assessments/${I.as}/controls/${I.ctrl}/evidence/${I.ev}`],["post",`/assessments/${I.as}/submit`],["post",`/assessments/${I.as}/review`,{control_reviews:[]}],["post",`/assessments/${I.as}/finalize`,{auditor_summary:"long enough text"}],["get","/dashboard"],["get","/poam"],["post","/poam/generate",{assessment_id:I.as}],["patch",`/poam/${I.po}`,{status:"in_progress"}],["post",`/poam/${I.po}/reverify`]];
  const anon:string[]=[],cross:string[]=[],idor:string[]=[];
  for(const [m,p,b] of R){ const a=await (request(app) as any)[m](base+p).send(b); if(a.status!==401) anon.push(`${m} ${p} ${a.status}`);
    const x=await call("mallory",m,base+p,b); if(x.status!==403) cross.push(`${m} ${p} ${x.status}`);
    if(/[0-9a-f-]{36}/.test(p)||b?.assessment_id){ const y=await call("mallory",m,bB+p,b); if(![404,403].includes(y.status)) idor.push(`${m} ${p.replace(/[0-9a-f-]{36}/g,"ID")} ${y.status} ${y.body.code}`);} }
  for(const [m,p,b] of [["get",`/api/v1/scanner/scans/${I.scan}`],["post",`/api/v1/scanner/scans/${I.scan}/attach-asset`,{name:"z",confidentiality:"low",integrity:"low",availability:"low"}],["post","/api/v1/scanner/quick-scan",{url:"https://a.com",organization_id:org}]] as any[]){ const x=await call("mallory",m,p,b); if(x.status!==403) cross.push(`${m} ${p} ${x.status}`);}
  show("routes swept",R.length+3); show("anonymous not 401",anon); show("outsider not 403",cross); show("other tenant's ids under own org not 403/404",idor);
  // mixed: own assessment, foreign evidence / asset / carry / owner
  const mine=await call("mallory","post",bB+"/assessments",{title:"t",period_start:"2030-01-01",period_end:"2030-02-01",asset_ids:[I.asset]}); show("scope foreign asset",[mine.status,mine.body.code]);
  const car=await call("mallory","post",bB+"/assessments",{title:"t",period_start:"2030-01-01",period_end:"2030-02-01",carry_from_assessment_id:I.as}); show("carry foreign audit",[car.status,car.body.code]);
  const own=(await ok(call("mallory","post",bB+"/assessments",{title:"t",period_start:"2030-01-01",period_end:"2030-02-01"}),201)).assessment.id;
  const le=await call("mallory","post",`${bB}/assessments/${own}/controls/${I.ctrl}/evidence`,{evidence_id:I.ev}); show("link foreign evidence",[le.status,le.body.code]);
  // roles
  const writes=R.filter(([m])=>m!=="get"); const mat:any={}; for(const role of ["contrib","aud2"]) mat[role]=[]; for(const role of ["contrib","aud2"]) for(const [m,p,b] of writes){ if(/scan$|reverify$/.test(p)) {mat[role].push(`${m} ${p.replace(/[0-9a-f-]{36}/g,"ID")} (allowed by design)`);continue;} const x=await call(role,m,p,b); if(x.status!==403) mat[role].push(`${m} ${p.replace(/[0-9a-f-]{36}/g,"ID")} ${x.status} ${x.body.code??""}`);} show("contributor writes not 403",mat.contrib); show("auditor writes not 403",mat.aud2);
  show("sql errors",errors);
});
