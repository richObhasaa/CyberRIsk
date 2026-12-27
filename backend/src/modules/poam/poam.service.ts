import { selectAllPages } from "../../db/paginate";
import { supabaseAdmin } from "../../db/supabase";
import { classifyRiskTier } from "../../engine/risk.engine";
import { AppError } from "../../middleware/errorHandler";
import type { OrgRole } from "../../middleware/requireAuth";
import { fetchAssetInOrg, scanAsset } from "../assets/asset.service";
import {
  getFrozenOpenFindings,
  loadAssetScanContextsFromSnapshots,
  registerAssessmentFinalizedHook,
} from "../assessments/assessment.service";
import { writeAuditLog } from "../audit-log/auditLog.service";
import { isScanConclusiveForFinding } from "../scanner/conclusive";
import { isSameScanTarget } from "../scanner/targetHost";
import type { ListPoamQuery, UpdatePoamInput } from "./poam.schemas";

export type PoamStatus =
  | "open"
  | "in_progress"
  | "pending_reverify"
  | "remediated"
  | "accepted_risk";
export type PoamPriority = "critical" | "high" | "medium" | "low";

interface PoamItemRow {
  id: string;
  organization_id: string;
  assessment_id: string;
  control_assessment_id: string | null;
  scan_finding_id: string | null;
  asset_id: string | null;
  title: string;
  description: string;
  priority: PoamPriority;
  owner_user_id: string | null;
  due_date: string | null;
  status: PoamStatus;
  acceptance_reason: string | null;
  accepted_by: string | null;
  reverified_scan_id: string | null;
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PoamItemView extends PoamItemRow {
  scan_backed: boolean;
  control: { id: string; code: string; title: string } | null;
  asset: { id: string; name: string } | null;
  finding: { id: string; finding_type: string; severity: PoamPriority } | null;
}

interface FindingLookup {
  id: string;
  scan_id: string;
  asset_id: string | null;
  finding_type: string;
  severity: PoamPriority;
}

const POAM_COLUMNS =
  "id, organization_id, assessment_id, control_assessment_id, scan_finding_id, asset_id, title, description, priority, owner_user_id, due_date, status, acceptance_reason, accepted_by, reverified_scan_id, resolution_note, resolved_by, resolved_at, created_at, updated_at";

const MIN_REASON_LEN = 15;
const ID_CHUNK = 50;

const ACTIVE_STATUSES: ReadonlySet<PoamStatus> = new Set([
  "open",
  "in_progress",
  "pending_reverify",
]);
const FINAL_STATUSES: ReadonlySet<PoamStatus> = new Set(["remediated", "accepted_risk"]);

const ALLOWED_MOVES: Record<PoamStatus, PoamStatus[]> = {
  open: ["in_progress", "pending_reverify", "accepted_risk"],
  in_progress: ["open", "pending_reverify", "accepted_risk"],
  pending_reverify: ["in_progress", "remediated", "accepted_risk"],
  remediated: [],
  accepted_risk: [],
};

const SEVERITY_RANK: Record<PoamPriority, number> = { critical: 4, high: 3, medium: 2, low: 1 };

const DUE_DAYS: Record<PoamPriority, number> = { critical: 15, high: 30, medium: 90, low: 180 };

export function computeDueDate(priority: PoamPriority, finalizedAt: string): string {
  const due = new Date(finalizedAt);
  due.setUTCDate(due.getUTCDate() + DUE_DAYS[priority]);
  return due.toISOString().slice(0, 10);
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function selectByIds<T>(
  table: string,
  columns: string,
  ids: Array<string | null>,
  orgId: string | null
): Promise<T[]> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += ID_CHUNK) {
    const chunk = unique.slice(i, i + ID_CHUNK);
    rows.push(
      ...(await selectAllPages<T>((from, to) => {
        const query = supabaseAdmin.from(table).select(columns);
        return (orgId ? query.eq("organization_id", orgId) : query)
          .in("id", chunk)
          .order("id")
          .range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: unknown }>;
      }))
    );
  }
  return rows;
}

async function loadFindings(orgId: string, ids: Array<string | null>): Promise<FindingLookup[]> {
  return selectByIds<FindingLookup>(
    "asset_scan_findings",
    "id, scan_id, asset_id, finding_type, severity",
    ids,
    orgId
  );
}

async function enrichItems(orgId: string, rows: PoamItemRow[]): Promise<PoamItemView[]> {
  const assessments = await selectByIds<{ id: string; control_id: string }>(
    "control_assessments",
    "id, control_id",
    rows.map((r) => r.control_assessment_id),
    orgId
  );
  const controlIdByAssessment = new Map(assessments.map((c) => [c.id, c.control_id]));
  const controls = await selectByIds<{ id: string; code: string; title: string }>(
    "controls",
    "id, code, title",
    assessments.map((c) => c.control_id),
    null
  );
  const assets = await selectByIds<{ id: string; name: string }>(
    "organization_assets",
    "id, name",
    rows.map((r) => r.asset_id),
    orgId
  );
  const findings = await loadFindings(
    orgId,
    rows.map((r) => r.scan_finding_id)
  );

  const controlById = new Map(controls.map((c) => [c.id, c]));
  const assetById = new Map(assets.map((a) => [a.id, a]));
  const findingById = new Map(findings.map((f) => [f.id, f]));

  return rows.map((row) => {
    const controlId = row.control_assessment_id
      ? controlIdByAssessment.get(row.control_assessment_id)
      : undefined;
    const control = controlId ? controlById.get(controlId) : undefined;
    const asset = row.asset_id ? assetById.get(row.asset_id) : undefined;
    const finding = row.scan_finding_id ? findingById.get(row.scan_finding_id) : undefined;
    return {
      ...row,
      scan_backed: row.scan_finding_id !== null && row.asset_id !== null,
      control: control ? { id: control.id, code: control.code, title: control.title } : null,
      asset: asset ? { id: asset.id, name: asset.name } : null,
      finding: finding
        ? { id: finding.id, finding_type: finding.finding_type, severity: finding.severity }
        : null,
    };
  });
}

async function fetchItemInOrg(orgId: string, poamId: string): Promise<PoamItemRow> {
  const { data, error } = await supabaseAdmin
    .from("poam_items")
    .select(POAM_COLUMNS)
    .eq("id", poamId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError(404, "POAM_NOT_FOUND", "POA&M item not found");
  return data as PoamItemRow;
}

function statusChangedError(): AppError {
  return new AppError(
    409,
    "INVALID_STATUS_TRANSITION",
    "POA&M item changed or is final; reload and try again"
  );
}

// Updates the row only while it still has the status that was read.
async function updateItemIfStatus(
  orgId: string,
  item: PoamItemRow,
  patch: Record<string, unknown>
): Promise<PoamItemRow> {
  const { data, error } = await supabaseAdmin
    .from("poam_items")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", item.id)
    .eq("organization_id", orgId)
    .eq("status", item.status)
    .select(POAM_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw statusChangedError();
  return data as PoamItemRow;
}

function comparePriority(a: PoamItemRow, b: PoamItemRow): number {
  const byPriority = SEVERITY_RANK[b.priority] - SEVERITY_RANK[a.priority];
  if (byPriority !== 0) return byPriority;
  const byDue = (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31");
  if (byDue !== 0) return byDue;
  return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
}

export async function listPoamItems(orgId: string, filters: ListPoamQuery): Promise<PoamItemView[]> {
  const rows = await selectAllPages<PoamItemRow>((from, to) => {
    let query = supabaseAdmin
      .from("poam_items")
      .select(POAM_COLUMNS)
      .eq("organization_id", orgId);
    if (filters.status) query = query.eq("status", filters.status);
    if (filters.priority) query = query.eq("priority", filters.priority);
    if (filters.owner_user_id) query = query.eq("owner_user_id", filters.owner_user_id);
    if (filters.assessment_id) query = query.eq("assessment_id", filters.assessment_id);
    return query.order("id").range(from, to);
  });
  return enrichItems(orgId, [...rows].sort(comparePriority));
}

interface FinalizedAssessment {
  id: string;
  finalized_at: string;
  finalized_by: string | null;
}

async function fetchFinalizedAssessment(
  orgId: string,
  assessmentId: string
): Promise<FinalizedAssessment> {
  const { data, error } = await supabaseAdmin
    .from("assessments")
    .select("id, status, finalized_at, finalized_by")
    .eq("id", assessmentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
  if (data.status !== "finalized" || !data.finalized_at) {
    throw new AppError(
      409,
      "ASSESSMENT_NOT_FINALIZED",
      "POA&M items are generated from finalized assessments only"
    );
  }
  return data as FinalizedAssessment;
}

type NewPoamItem = Omit<PoamItemRow, "id" | "created_at" | "updated_at">;

interface Candidate {
  key: string;
  row: NewPoamItem;
}

function blankItem(
  orgId: string,
  assessmentId: string
): Omit<NewPoamItem, "title" | "description" | "priority" | "due_date"> {
  return {
    organization_id: orgId,
    assessment_id: assessmentId,
    control_assessment_id: null,
    scan_finding_id: null,
    asset_id: null,
    owner_user_id: null,
    status: "open",
    acceptance_reason: null,
    accepted_by: null,
    reverified_scan_id: null,
    resolution_note: null,
    resolved_by: null,
    resolved_at: null,
  };
}

async function buildCandidates(
  orgId: string,
  assessment: FinalizedAssessment
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];

  const controlAssessments = await selectAllPages<{
    id: string;
    control_id: string;
    target_maturity: unknown;
    effective_maturity: unknown;
    residual_score: unknown;
  }>((from, to) =>
    supabaseAdmin
      .from("control_assessments")
      .select("id, control_id, target_maturity, effective_maturity, residual_score")
      .eq("organization_id", orgId)
      .eq("assessment_id", assessment.id)
      .eq("is_applicable", true)
      .order("id")
      .range(from, to)
  );
  const gaps = controlAssessments.filter((ca) => {
    const effective = toNumber(ca.effective_maturity);
    const target = toNumber(ca.target_maturity);
    return effective !== null && target !== null && effective < target;
  });
  const controls = await selectByIds<{ id: string; code: string; title: string }>(
    "controls",
    "id, code, title",
    gaps.map((g) => g.control_id),
    null
  );
  const controlById = new Map(controls.map((c) => [c.id, c]));

  for (const gap of gaps) {
    const control = controlById.get(gap.control_id);
    if (!control) continue;
    const residual = toNumber(gap.residual_score);
    const tier = residual === null ? null : classifyRiskTier(residual);
    const priority: PoamPriority = tier ? (tier.toLowerCase() as PoamPriority) : "medium";
    candidates.push({
      key: `control:${gap.control_id}`,
      row: {
        ...blankItem(orgId, assessment.id),
        control_assessment_id: gap.id,
        title: `Close maturity gap: ${control.code} ${control.title}`,
        description: `Effective maturity ${toNumber(gap.effective_maturity)} is below the target of ${toNumber(gap.target_maturity)}.${
          tier ? ` Residual risk ${residual} (${tier}).` : ""
        }`,
        priority,
        due_date: computeDueDate(priority, assessment.finalized_at),
      },
    });
  }

  const live = await loadAssetScanContextsFromSnapshots(assessment.id, orgId);
  const { snapshots } = live;
  // A retry must see what the audit saw, so frozen findings win over the live ones.
  const openFindings = getFrozenOpenFindings(snapshots) ?? live.openFindings;
  const assetNameById = new Map(
    snapshots.map((s) => [s.source_asset_id, String(s.snapshot_json?.name ?? "asset")])
  );
  const groups = new Map<string, typeof openFindings>();
  for (const finding of openFindings) {
    if (!finding.asset_id) continue;
    if (finding.severity !== "high" && finding.severity !== "critical") continue;
    const key = `finding:${finding.asset_id}:${finding.finding_type}`;
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  }
  for (const [key, group] of groups) {
    const sorted = [...group].sort(
      (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.id.localeCompare(b.id)
    );
    const [top, ...others] = sorted;
    const priority: PoamPriority = top.severity;
    const assetName = assetNameById.get(top.asset_id ?? "") ?? "asset";
    const also =
      others.length > 0
        ? `\n\nAlso detected on this asset (same finding type): ${others.map((o) => o.title).join("; ")}.`
        : "";
    candidates.push({
      key,
      row: {
        ...blankItem(orgId, assessment.id),
        scan_finding_id: top.id,
        asset_id: top.asset_id,
        title: `${top.title} (${assetName})`,
        description: `${top.description}\n\nRecommended fix: ${top.remediation_hint}${also}`,
        priority,
        due_date: computeDueDate(priority, assessment.finalized_at),
      },
    });
  }

  return candidates;
}

interface KeyedItem {
  row: PoamItemRow;
  keys: string[];
}

// Gap keys per item: control:<control_id> and finding:<asset_id>:<finding_type>.
async function keyItems(orgId: string, rows: PoamItemRow[]): Promise<KeyedItem[]> {
  const assessments = await selectByIds<{ id: string; control_id: string }>(
    "control_assessments",
    "id, control_id",
    rows.map((i) => i.control_assessment_id),
    orgId
  );
  const findings = await loadFindings(
    orgId,
    rows.map((i) => i.scan_finding_id)
  );
  const controlIdByAssessment = new Map(assessments.map((c) => [c.id, c.control_id]));
  const findingById = new Map(findings.map((f) => [f.id, f]));

  return rows.map((row) => {
    const keys: string[] = [];
    const controlId = row.control_assessment_id
      ? controlIdByAssessment.get(row.control_assessment_id)
      : undefined;
    if (controlId) keys.push(`control:${controlId}`);
    const finding = row.scan_finding_id ? findingById.get(row.scan_finding_id) : undefined;
    if (finding) keys.push(`finding:${finding.asset_id}:${finding.finding_type}`);
    return { row, keys };
  });
}

async function loadAllItems(orgId: string): Promise<PoamItemRow[]> {
  return selectAllPages<PoamItemRow>((from, to) =>
    supabaseAdmin
      .from("poam_items")
      .select(POAM_COLUMNS)
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to)
  );
}

// Keys of items that already cover a gap: any item of this assessment, or an active item of another one.
async function loadCoveredKeys(orgId: string, assessmentId: string): Promise<Set<string>> {
  const existing = await loadAllItems(orgId);
  const relevant = existing.filter(
    (item) => item.assessment_id === assessmentId || ACTIVE_STATUSES.has(item.status)
  );
  return new Set((await keyItems(orgId, relevant)).flatMap((k) => k.keys));
}

// Items of other audits (any status, so closed or accepted ones stay on record) that cover gaps this audit has no item for.
// When several match one gap, the active one wins, then the newest.
export async function listTrackedInEarlierAudits(
  orgId: string,
  assessmentId: string
): Promise<PoamItemView[]> {
  const assessment = await fetchFinalizedAssessment(orgId, assessmentId);
  const all = await loadAllItems(orgId);
  const ownKeys = new Set(
    (await keyItems(orgId, all.filter((item) => item.assessment_id === assessmentId))).flatMap(
      (k) => k.keys
    )
  );
  const wanted = new Set(
    (await buildCandidates(orgId, assessment)).map((c) => c.key).filter((key) => !ownKeys.has(key))
  );

  const others = await keyItems(
    orgId,
    all.filter((item) => item.assessment_id !== assessmentId)
  );
  const better = (a: PoamItemRow, b: PoamItemRow): boolean => {
    const aActive = ACTIVE_STATUSES.has(a.status);
    if (aActive !== ACTIVE_STATUSES.has(b.status)) return aActive;
    return a.created_at !== b.created_at ? a.created_at > b.created_at : a.id > b.id;
  };
  const bestByGap = new Map<string, PoamItemRow>();
  for (const { row, keys } of others) {
    for (const key of keys) {
      if (!wanted.has(key)) continue;
      const known = bestByGap.get(key);
      if (!known || better(row, known)) bestByGap.set(key, row);
    }
  }
  const matching = new Map([...bestByGap.values()].map((row) => [row.id, row]));
  return enrichItems(orgId, [...matching.values()].sort(comparePriority));
}

async function insertCandidates(rows: NewPoamItem[]): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await supabaseAdmin.from("poam_items").insert(rows);
  if (error) throw error;
}

async function hasGeneratedEntry(orgId: string, assessmentId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("audit_logs")
    .select("id")
    .eq("organization_id", orgId)
    .eq("entity_type", "assessment")
    .eq("entity_id", assessmentId)
    .eq("action", "POAM_GENERATED")
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

export interface PoamGenerationResult {
  createdCount: number;
  skippedDuplicates: number;
  alreadyGenerated: boolean;
}

export async function generatePoamOnFinalize(
  assessmentId: string,
  orgId: string,
  actor?: { userId: string; ipAddress: string | null }
): Promise<PoamGenerationResult> {
  const assessment = await fetchFinalizedAssessment(orgId, assessmentId);
  if (await hasGeneratedEntry(orgId, assessmentId)) {
    return { createdCount: 0, skippedDuplicates: 0, alreadyGenerated: true };
  }
  const actorUserId = actor?.userId ?? assessment.finalized_by;
  const ipAddress = actor?.ipAddress ?? null;

  const audit = async (action: string, after: unknown): Promise<void> => {
    if (!actorUserId) return;
    await writeAuditLog({
      organizationId: orgId,
      actorUserId,
      entityType: "assessment",
      entityId: assessmentId,
      action,
      after,
      ipAddress,
    });
  };

  try {
    const [candidates, covered] = await Promise.all([
      buildCandidates(orgId, assessment),
      loadCoveredKeys(orgId, assessmentId),
    ]);
    const fresh = candidates.filter((c) => !covered.has(c.key));
    await insertCandidates(fresh.map((c) => c.row));
    const result = {
      createdCount: fresh.length,
      skippedDuplicates: candidates.length - fresh.length,
    };
    await audit("POAM_GENERATED", result);
    return { ...result, alreadyGenerated: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    try {
      await audit("POAM_GENERATION_FAILED", { error: message });
    } catch {
      // Diagnostic only: isPoamGenerationMissing does not depend on this entry.
    }
    throw err;
  }
}

// Missing = finalized but no POAM_GENERATED entry; works even when no failure could be logged.
export async function isPoamGenerationMissing(
  orgId: string,
  assessmentId: string
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from("assessments")
    .select("status")
    .eq("id", assessmentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.status !== "finalized") return false;
  return !(await hasGeneratedEntry(orgId, assessmentId));
}

let hookRegistered = false;

// Finalize awaits its hooks after the status is final, so this one must never throw.
export function registerPoamHooks(): void {
  if (hookRegistered) return;
  hookRegistered = true;
  registerAssessmentFinalizedHook(async (assessmentId, orgId) => {
    try {
      await generatePoamOnFinalize(assessmentId, orgId);
    } catch {
      // Failure is already audit-logged; POST /poam/generate repairs it.
    }
  });
}

registerPoamHooks();

const CONTRIBUTOR_STATUSES: ReadonlySet<PoamStatus> = new Set([
  "open",
  "in_progress",
  "pending_reverify",
]);

function forbidden(): AppError {
  return new AppError(
    403,
    "INSUFFICIENT_ROLE",
    "You do not have permission to perform this action"
  );
}

function assertCanPatch(role: OrgRole, actorUserId: string, item: PoamItemRow, input: UpdatePoamInput): void {
  const touchesOwnerOrDue = input.owner_user_id !== undefined || input.due_date !== undefined;
  const target = input.status;

  if (role === "contributor") {
    if (item.owner_user_id !== actorUserId) throw forbidden();
    if (touchesOwnerOrDue) throw forbidden();
    if (target && !CONTRIBUTOR_STATUSES.has(target)) throw forbidden();
  }
  if (role === "auditor" && (touchesOwnerOrDue || target !== "remediated")) throw forbidden();
  if (target === "accepted_risk" && role !== "org_admin") throw forbidden();
  if (target === "remediated" && role !== "auditor") throw forbidden();
  if (target === "remediated" && item.owner_user_id === actorUserId) {
    throw new AppError(
      403,
      "SEPARATION_OF_DUTIES_VIOLATION",
      "You own this item, so another auditor must sign it off. A clean re-scan can still close it."
    );
  }
}

export async function updatePoamItem(params: {
  orgId: string;
  poamId: string;
  actorUserId: string;
  role: OrgRole;
  input: UpdatePoamInput;
  ipAddress: string | null;
}): Promise<PoamItemView> {
  const { orgId, actorUserId, input } = params;
  const item = await fetchItemInOrg(orgId, params.poamId);

  assertCanPatch(params.role, actorUserId, item, input);

  if (FINAL_STATUSES.has(item.status)) throw statusChangedError();
  const target = input.status;
  if (target && !ALLOWED_MOVES[item.status].includes(target)) {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Cannot move a POA&M item from ${item.status} to ${target}`
    );
  }

  const patch: Record<string, unknown> = {};
  const now = new Date().toISOString();

  if (target === "accepted_risk") {
    const reason = (input.acceptance_reason ?? "").trim();
    if (reason.length < MIN_REASON_LEN) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        `acceptance_reason must be at least ${MIN_REASON_LEN} characters`
      );
    }
    patch.acceptance_reason = reason;
    patch.accepted_by = actorUserId;
    patch.resolved_at = now;
  }
  if (target === "remediated") {
    const note = (input.resolution_note ?? "").trim();
    if (note.length < MIN_REASON_LEN) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        `resolution_note must be at least ${MIN_REASON_LEN} characters`
      );
    }
    patch.resolution_note = note;
    patch.resolved_by = actorUserId;
    patch.resolved_at = now;
  }
  if (target) patch.status = target;

  if (input.owner_user_id !== undefined) {
    if (input.owner_user_id !== null) {
      const { data: member, error: memberError } = await supabaseAdmin
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("user_id", input.owner_user_id)
        .maybeSingle();
      if (memberError) throw memberError;
      if (!member) {
        throw new AppError(422, "OWNER_NOT_IN_ORG", "owner_user_id must belong to a member of this organization");
      }
    }
    patch.owner_user_id = input.owner_user_id;
  }
  if (input.due_date !== undefined) patch.due_date = input.due_date;

  const updated = await updateItemIfStatus(orgId, item, patch);

  if (target) {
    await writeAuditLog({
      organizationId: orgId,
      actorUserId,
      entityType: "poam_item",
      entityId: item.id,
      action: "POAM_STATUS_CHANGED",
      before: { status: item.status },
      after: {
        status: updated.status,
        ...(target === "accepted_risk" ? { acceptance_reason: updated.acceptance_reason } : {}),
        ...(target === "remediated"
          ? { resolution_note: updated.resolution_note, resolved_by: updated.resolved_by }
          : {}),
      },
      ipAddress: params.ipAddress,
    });
  }
  if (input.owner_user_id !== undefined || input.due_date !== undefined) {
    await writeAuditLog({
      organizationId: orgId,
      actorUserId,
      entityType: "poam_item",
      entityId: item.id,
      action: "POAM_UPDATED",
      before: { owner_user_id: item.owner_user_id, due_date: item.due_date },
      after: { owner_user_id: updated.owner_user_id, due_date: updated.due_date },
      ipAddress: params.ipAddress,
    });
  }

  const [view] = await enrichItems(orgId, [updated]);
  return view;
}

export interface ReverifyResult {
  verified: boolean;
  inconclusive: boolean;
  message: string;
  remainingFinding: { id: string; finding_type: string; severity: PoamPriority; title: string } | null;
  scan: { id: string; scanned_at: string; scan_profile: string; score: number } | null;
  item: PoamItemView;
}

export async function reverifyPoamItem(params: {
  orgId: string;
  poamId: string;
  actorUserId: string;
  role: OrgRole;
  ipAddress: string | null;
}): Promise<ReverifyResult> {
  const { orgId, actorUserId } = params;
  const item = await fetchItemInOrg(orgId, params.poamId);

  if (params.role === "contributor" && item.owner_user_id !== actorUserId) throw forbidden();
  if (!item.scan_finding_id || !item.asset_id) {
    throw new AppError(
      422,
      "POAM_NOT_SCAN_BACKED",
      "Only items created from a scan finding can be re-verified by scan"
    );
  }
  if (FINAL_STATUSES.has(item.status)) throw statusChangedError();

  const [linked] = await loadFindings(orgId, [item.scan_finding_id]);
  if (!linked) {
    throw new AppError(422, "POAM_NOT_SCAN_BACKED", "The linked scan finding no longer exists");
  }

  const [originalScan] = await selectByIds<{ id: string; target_url: string | null }>(
    "asset_scans",
    "id, target_url",
    [linked.scan_id],
    orgId
  );
  const originalTarget = originalScan?.target_url ?? null;

  const inconclusive = async (message: string, scan: ReverifyResult["scan"]): Promise<ReverifyResult> => {
    const [view] = await enrichItems(orgId, [item]);
    return { verified: false, inconclusive: true, message, remainingFinding: null, scan, item: view };
  };
  const ADDRESS_CHANGED =
    "The asset's address changed since this finding was recorded, so a scan cannot confirm it. The item was left as it is; an auditor can close it with a written reason.";

  const currentAsset = await fetchAssetInOrg(orgId, item.asset_id);
  if (
    currentAsset.status !== "retired" &&
    currentAsset.url &&
    !isSameScanTarget(currentAsset.url, originalTarget)
  ) {
    return inconclusive(ADDRESS_CHANGED, null);
  }

  const { scan, findings } = await scanAsset(orgId, item.asset_id, actorUserId, params.ipAddress);
  const scanSummary = {
    id: scan.id,
    scanned_at: scan.scanned_at,
    scan_profile: scan.scan_profile,
    score: scan.score,
  };

  const remaining = findings.find((f) => f.finding_type === linked.finding_type);
  if (remaining) {
    const current =
      item.status === "pending_reverify"
        ? await updateItemIfStatus(orgId, item, { status: "in_progress" })
        : item;
    if (current !== item) {
      await writeAuditLog({
        organizationId: orgId,
        actorUserId,
        entityType: "poam_item",
        entityId: item.id,
        action: "POAM_STATUS_CHANGED",
        before: { status: item.status },
        after: { status: current.status, reverify_scan_id: scan.id },
        ipAddress: params.ipAddress,
      });
    }
    const [view] = await enrichItems(orgId, [current]);
    return {
      verified: false,
      inconclusive: false,
      message: "The finding is still present in the new scan.",
      remainingFinding: {
        id: remaining.id,
        finding_type: remaining.finding_type,
        severity: remaining.severity,
        title: remaining.title,
      },
      scan: scanSummary,
      item: view,
    };
  }

  if (!isSameScanTarget(scan.target_url, originalTarget)) {
    return inconclusive(ADDRESS_CHANGED, scanSummary);
  }
  if (!isScanConclusiveForFinding(linked.finding_type, scan.observations_json, scan.scan_profile)) {
    return inconclusive(
      "The scan could not check this finding (the site blocked or did not answer the request, or the checks were incomplete), so the item was left as it is. Try again later.",
      scanSummary
    );
  }

  const closed = await updateItemIfStatus(orgId, item, {
    status: "remediated",
    reverified_scan_id: scan.id,
    resolved_at: new Date().toISOString(),
  });
  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "poam_item",
    entityId: item.id,
    action: "POAM_STATUS_CHANGED",
    before: { status: item.status },
    after: { status: closed.status, reverified_scan_id: scan.id, resolved_at: closed.resolved_at },
    ipAddress: params.ipAddress,
  });
  const [view] = await enrichItems(orgId, [closed]);
  return {
    verified: true,
    inconclusive: false,
    message: "The finding is no longer detected; the item is closed.",
    remainingFinding: null,
    scan: scanSummary,
    item: view,
  };
}
