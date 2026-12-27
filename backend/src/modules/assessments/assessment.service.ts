import { supabaseAdmin } from "../../db/supabase";
import { selectAllPages } from "../../db/paginate";
import {
  aggregateAssessmentSummary,
  aggregateDomainResults,
  calculateControlRisk,
  type DomainControlInput,
  type DomainRollupResult,
} from "../../engine/risk.engine";
import {
  evaluateControlRules,
  type AssetScanContext,
  type AssetScanFindingContext,
  type LinkedEvidenceContext,
  type VerificationFlag,
} from "../../engine/rules.engine";
import type { FindingSeverity } from "../../engine/scan.diff";
import { AppError } from "../../middleware/errorHandler";
import type { AudienceTag, OrgRole } from "../../middleware/requireAuth";
import { fetchLatestScanPerAsset, registerAssetScannedHook } from "../assets/asset.service";
import { writeAuditLog } from "../audit-log/auditLog.service";
import { buildExecutiveSummary } from "../reports/executive-summary";
import { checkedControlCodes } from "../scanner/conclusive";
import { isSameScanTarget } from "../scanner/targetHost";
import type { ScanProfile } from "../scanner/scanner.service";
import {
  registerEvidenceDeletedHook,
  registerEvidenceVerifiedHook,
} from "../evidence/evidence.service";
import type {
  CreateAssessmentInput,
  FinalizeAssessmentInput,
  ReviewAssessmentInput,
  ScopingInput,
  UpdateControlAssessmentInput,
} from "./assessment.schemas";

export type AssessmentStatus =
  | "draft"
  | "submitted"
  | "revision_required"
  | "finalized";

export type EditorAction =
  | "create"
  | "scoping"
  | "asset_scope"
  | "control_edit"
  | "submit";

export type AuditorReviewStatus = "pending" | "approved" | "revision_required";

export type AssessmentFinalizedHook = (
  assessmentId: string,
  orgId: string
) => Promise<void>;

export interface AssessmentRow {
  id: string;
  organization_id: string;
  framework_id: string;
  title: string;
  period_start: string;
  period_end: string;
  scoping_answers_json: Record<string, boolean>;
  target_maturity_default: number;
  status: AssessmentStatus;
  created_by: string;
  submitted_by: string | null;
  submitted_at: string | null;
  finalized_by: string | null;
  finalized_at: string | null;
  overall_maturity: number | null;
  overall_residual_risk: number | null;
  overall_risk_tier: string | null;
  executive_summary: string | null;
  auditor_summary: string | null;
  carried_from_assessment_id: string | null;
  created_at: string;
  updated_at: string;
}

interface FrameworkDomainRow {
  id: string;
  framework_id: string;
  code: string;
  name: string;
  sort_order: number;
}

interface FrameworkRequirementRow {
  id: string;
  domain_id: string;
  code: string;
  title: string;
  description: string | null;
}

interface ControlRow {
  id: string;
  code: string;
  title: string;
  plain_question: string;
  audience_tag: AudienceTag;
  applicable_asset_types: string[];
  scoping_tags: string[];
  rubric_json: unknown;
  weight: number;
  default_target_maturity: number;
}

export interface ControlAssessmentRow {
  id: string;
  assessment_id: string;
  organization_id: string;
  control_id: string;
  assigned_to: string | null;
  is_applicable: boolean;
  na_justification: string | null;
  target_maturity: number;
  claimed_maturity: number | null;
  effective_maturity: number | null;
  inherent_likelihood: number | null;
  inherent_impact: number | null;
  inherent_score: number | null;
  residual_score: number | null;
  flags_json: VerificationFlag[];
  evidence_snapshot_json: unknown | null;
  contributor_note: string | null;
  auditor_override_maturity: number | null;
  auditor_override_reason: string | null;
  auditor_review_status: AuditorReviewStatus;
  auditor_comment: string | null;
  last_edited_by: string | null;
  carried_over_unconfirmed: boolean;
  updated_at: string;
}

interface OrgAssetRow {
  id: string;
  organization_id: string;
  name: string;
  asset_type: string;
  url: string | null;
  hostname: string | null;
  owner: string | null;
  location: string | null;
  environment: string;
  confidentiality: "low" | "medium" | "high";
  integrity: "low" | "medium" | "high";
  availability: "low" | "medium" | "high";
  cia_impact_score: number;
  status: "active" | "retired";
}

export interface AssetSnapshotRow {
  id: string;
  assessment_id: string;
  organization_id: string;
  source_asset_id: string;
  snapshot_json: Record<string, unknown>;
  latest_scan_id: string | null;
  snapshotted_at: string;
}

export interface ScanRow {
  id: string;
  asset_id: string | null;
  score: number | null;
  scanned_at: string;
}

export interface CanonicalDomainResult {
  domain_id: string;
  domain_code: string;
  domain_name: string;
  sort_order: number;
  avg_claimed_maturity: number | null;
  avg_effective_maturity: number | null;
  avg_target_maturity: number | null;
  maturity_gap: number | null;
  avg_residual_risk: number | null;
  open_conflicts_count: number;
  unverified_count: number;
}

export interface ScanFindingRow {
  id: string;
  scan_id: string;
  asset_id: string | null;
  control_code: string;
  finding_type: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  remediation_hint: string;
  evidence_detail_json: Record<string, unknown>;
  status: "open" | "resolved";
}

interface EvidenceArtifactRow {
  id: string;
  organization_id: string;
  title: string;
  doc_type: string;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256_hash: string;
  evidence_date: string;
  expires_at: string;
  auditor_status: "pending" | "verified" | "rejected";
  auditor_note: string | null;
  verified_by: string | null;
  verified_at: string | null;
  uploaded_by: string;
}

interface EvidenceLinkRow {
  control_assessment_id: string;
  evidence_id: string;
  linked_by: string;
  linked_at: string;
}

export interface DomainResultRow {
  id: string;
  assessment_id: string;
  domain_id: string;
  avg_claimed_maturity: number | null;
  avg_effective_maturity: number | null;
  avg_target_maturity: number | null;
  maturity_gap: number | null;
  avg_residual_risk: number | null;
  open_conflicts_count: number;
  unverified_count: number;
}

interface LinkedEvidenceWithMeta extends EvidenceArtifactRow {
  linked_by: string;
  linked_at: string;
}

export interface FrameworkControlBundle {
  domains: FrameworkDomainRow[];
  controls: ControlRow[];
  controlById: Map<string, ControlRow>;
  domainByControlId: Map<string, FrameworkDomainRow>;
  requirementsByControlId: Map<
    string,
    Array<{
      id: string;
      code: string;
      title: string;
      description: string | null;
      domain_id: string;
      domain_code: string;
    }>
  >;
}

const ASSESSMENT_COLUMNS =
  "id, organization_id, framework_id, title, period_start, period_end, scoping_answers_json, target_maturity_default, status, created_by, submitted_by, submitted_at, finalized_by, finalized_at, overall_maturity, overall_residual_risk, overall_risk_tier, executive_summary, auditor_summary, carried_from_assessment_id, created_at, updated_at";

export const CONTROL_ASSESSMENT_COLUMNS =
  "id, assessment_id, organization_id, control_id, assigned_to, is_applicable, na_justification, target_maturity, claimed_maturity, effective_maturity, inherent_likelihood, inherent_impact, inherent_score, residual_score, flags_json, evidence_snapshot_json, contributor_note, auditor_override_maturity, auditor_override_reason, auditor_review_status, auditor_comment, last_edited_by, carried_over_unconfirmed, updated_at";

const CONTROL_COLUMNS =
  "id, code, title, plain_question, audience_tag, applicable_asset_types, scoping_tags, rubric_json, weight, default_target_maturity";

const EVIDENCE_COLUMNS =
  "id, organization_id, title, doc_type, storage_path, original_filename, mime_type, size_bytes, sha256_hash, evidence_date, expires_at, auditor_status, auditor_note, verified_by, verified_at, uploaded_by";

const ASSET_COLUMNS =
  "id, organization_id, name, asset_type, url, hostname, owner, location, environment, confidentiality, integrity, availability, cia_impact_score, status";

export const SNAPSHOT_COLUMNS =
  "id, assessment_id, organization_id, source_asset_id, snapshot_json, latest_scan_id, snapshotted_at";

export const DOMAIN_RESULT_COLUMNS =
  "id, assessment_id, domain_id, avg_claimed_maturity, avg_effective_maturity, avg_target_maturity, maturity_gap, avg_residual_risk, open_conflicts_count, unverified_count";

const MIN_OVERRIDE_REASON_LEN = 15;
const AUTO_EXCLUDED_JUSTIFICATION = "Excluded by scoping";

const assessmentFinalizedHooks: AssessmentFinalizedHook[] = [];

export function registerAssessmentFinalizedHook(
  fn: AssessmentFinalizedHook
): () => void {
  assessmentFinalizedHooks.push(fn);
  return () => {
    const idx = assessmentFinalizedHooks.indexOf(fn);
    if (idx >= 0) {
      assessmentFinalizedHooks.splice(idx, 1);
    }
  };
}

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function toFlagsArray(value: unknown): VerificationFlag[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is VerificationFlag =>
      item === "UNVERIFIED_CLAIM" ||
      item === "EVIDENCE_CONFLICT" ||
      item === "STALE_EVIDENCE"
  );
}

export function normalizeControlAssessment(raw: ControlAssessmentRow): ControlAssessmentRow {
  return {
    ...raw,
    carried_over_unconfirmed: raw.carried_over_unconfirmed === true,
    target_maturity: toNumber(raw.target_maturity) ?? 3.0,
    claimed_maturity: toNumber(raw.claimed_maturity),
    effective_maturity: toNumber(raw.effective_maturity),
    inherent_likelihood: toNumber(raw.inherent_likelihood),
    inherent_impact: toNumber(raw.inherent_impact),
    inherent_score: toNumber(raw.inherent_score),
    residual_score: toNumber(raw.residual_score),
    auditor_override_maturity: toNumber(raw.auditor_override_maturity),
    flags_json: toFlagsArray(raw.flags_json),
  };
}

function normalizeAssessment(raw: AssessmentRow): AssessmentRow {
  return {
    ...raw,
    scoping_answers_json: raw.scoping_answers_json ?? {},
    target_maturity_default: toNumber(raw.target_maturity_default) ?? 3.0,
    overall_maturity: toNumber(raw.overall_maturity),
    overall_residual_risk: toNumber(raw.overall_residual_risk),
  };
}

function normalizeControl(raw: ControlRow): ControlRow {
  return {
    ...raw,
    applicable_asset_types: toStringArray(raw.applicable_asset_types),
    scoping_tags: toStringArray(raw.scoping_tags),
    weight: toNumber(raw.weight) ?? 1.0,
    default_target_maturity: toNumber(raw.default_target_maturity) ?? 3.0,
  };
}

function isHighCia(asset: {
  confidentiality?: unknown;
  integrity?: unknown;
  availability?: unknown;
  is_high_cia?: unknown;
}): boolean {
  if (typeof asset.is_high_cia === "boolean") return asset.is_high_cia;
  return (
    asset.confidentiality === "high" ||
    asset.integrity === "high" ||
    asset.availability === "high"
  );
}

function buildAssetSnapshotJson(asset: OrgAssetRow): Record<string, unknown> {
  return {
    id: asset.id,
    name: asset.name,
    asset_type: asset.asset_type,
    url: asset.url,
    hostname: asset.hostname,
    owner: asset.owner,
    location: asset.location,
    environment: asset.environment,
    confidentiality: asset.confidentiality,
    integrity: asset.integrity,
    availability: asset.availability,
    cia_impact_score: toNumber(asset.cia_impact_score) ?? 3.0,
    is_high_cia: isHighCia(asset),
    status: asset.status,
  };
}

const FROZEN_SNAPSHOT_KEYS = ["open_findings", "latest_scan_score", "latest_scan_at"] as const;

function stripFrozenKeys(json: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...json };
  for (const key of FROZEN_SNAPSHOT_KEYS) delete rest[key];
  return rest;
}

// Findings frozen into the snapshots at finalization; null when any snapshot predates freezing.
export function getFrozenOpenFindings(snapshots: AssetSnapshotRow[]): ScanFindingRow[] | null {
  const all: ScanFindingRow[] = [];
  for (const snapshot of snapshots) {
    const frozen = snapshot.snapshot_json?.open_findings;
    if (!Array.isArray(frozen)) return null;
    all.push(...(frozen as ScanFindingRow[]));
  }
  return all;
}

export const controlHasConflict = (ca: ControlAssessmentRow): boolean =>
  ca.is_applicable && ca.flags_json.includes("EVIDENCE_CONFLICT");

export const controlHasOverride = (ca: ControlAssessmentRow): boolean =>
  ca.is_applicable && ca.auditor_override_maturity !== null;

function periodsOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && aEnd >= bStart;
}

export async function fetchAssessmentInOrg(
  orgId: string,
  assessmentId: string
): Promise<AssessmentRow> {
  const { data, error } = await supabaseAdmin
    .from("assessments")
    .select(ASSESSMENT_COLUMNS)
    .eq("id", assessmentId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
  }
  return normalizeAssessment(data as AssessmentRow);
}

function statusChangedError(): AppError {
  return new AppError(
    409,
    "INVALID_STATUS_TRANSITION",
    "Assessment status changed while this request was in progress; reload and try again"
  );
}

async function recordEditor(
  assessmentId: string,
  userId: string,
  firstAction: EditorAction
): Promise<void> {
  const { error } = await supabaseAdmin
    .from("assessment_editors")
    .upsert(
      {
        assessment_id: assessmentId,
        user_id: userId,
        first_action: firstAction,
      },
      { onConflict: "assessment_id,user_id", ignoreDuplicates: true }
    );

  if (error) throw error;
}

async function assertAuditorNotEditor(
  assessmentId: string,
  userId: string
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("assessment_editors")
    .select("assessment_id, user_id")
    .eq("assessment_id", assessmentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (data) {
    throw new AppError(
      403,
      "SEPARATION_OF_DUTIES_VIOLATION",
      "Users who created, scoped, edited, or submitted an assessment cannot review or finalize it"
    );
  }
}

export async function loadFrameworkControls(
  frameworkId: string
): Promise<FrameworkControlBundle> {
  const { data: domainRows, error: domainError } = await supabaseAdmin
    .from("framework_domains")
    .select("id, framework_id, code, name, sort_order")
    .eq("framework_id", frameworkId)
    .order("sort_order", { ascending: true });

  if (domainError) throw domainError;
  const domains = (domainRows ?? []) as FrameworkDomainRow[];

  const controlById = new Map<string, ControlRow>();
  const domainByControlId = new Map<string, FrameworkDomainRow>();
  const requirementsByControlId = new Map<
    string,
    Array<{
      id: string;
      code: string;
      title: string;
      description: string | null;
      domain_id: string;
      domain_code: string;
    }>
  >();

  if (domains.length === 0) {
    return {
      domains,
      controls: [],
      controlById,
      domainByControlId,
      requirementsByControlId,
    };
  }

  const domainById = new Map(domains.map((d) => [d.id, d]));
  const domainIds = domains.map((d) => d.id);

  const { data: reqRows, error: reqError } = await supabaseAdmin
    .from("framework_requirements")
    .select("id, domain_id, code, title, description")
    .in("domain_id", domainIds);

  if (reqError) throw reqError;
  const requirements = (reqRows ?? []) as FrameworkRequirementRow[];
  if (requirements.length === 0) {
    return {
      domains,
      controls: [],
      controlById,
      domainByControlId,
      requirementsByControlId,
    };
  }

  const reqById = new Map(requirements.map((r) => [r.id, r]));
  const reqIds = requirements.map((r) => r.id);

  const { data: mappingRows, error: mapError } = await supabaseAdmin
    .from("control_framework_mappings")
    .select("control_id, requirement_id")
    .in("requirement_id", reqIds);

  if (mapError) throw mapError;
  const mappings = (mappingRows ?? []) as Array<{
    control_id: string;
    requirement_id: string;
  }>;

  const controlIds = Array.from(new Set(mappings.map((m) => m.control_id)));
  if (controlIds.length === 0) {
    return {
      domains,
      controls: [],
      controlById,
      domainByControlId,
      requirementsByControlId,
    };
  }

  const { data: controlRows, error: ctrlError } = await supabaseAdmin
    .from("controls")
    .select(CONTROL_COLUMNS)
    .in("id", controlIds)
    .order("code", { ascending: true });

  if (ctrlError) throw ctrlError;
  const controls = ((controlRows ?? []) as ControlRow[]).map(normalizeControl);
  for (const control of controls) {
    controlById.set(control.id, control);
  }

  const tempReqsByControlId = new Map<
    string,
    Array<{
      id: string;
      code: string;
      title: string;
      description: string | null;
      domain_id: string;
      domain_code: string;
      sort_order: number;
    }>
  >();

  for (const mapping of mappings) {
    const req = reqById.get(mapping.requirement_id);
    if (!req) continue;
    const domain = domainById.get(req.domain_id);
    if (!domain) continue;

    const list = tempReqsByControlId.get(mapping.control_id) ?? [];
    list.push({
      id: req.id,
      code: req.code,
      title: req.title,
      description: req.description,
      domain_id: req.domain_id,
      domain_code: domain.code,
      sort_order: domain.sort_order,
    });
    tempReqsByControlId.set(mapping.control_id, list);
  }

  for (const control of controls) {
    const sorted = (tempReqsByControlId.get(control.id) ?? []).sort(
      (a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)
    );
    requirementsByControlId.set(
      control.id,
      sorted.map(({ sort_order: _sortOrder, ...item }) => item)
    );
    const firstDomainId = sorted[0]?.domain_id;
    const primaryDomain = firstDomainId ? domainById.get(firstDomainId) : undefined;
    if (primaryDomain) {
      domainByControlId.set(control.id, primaryDomain);
    }
  }

  return {
    domains,
    controls,
    controlById,
    domainByControlId,
    requirementsByControlId,
  };
}

async function fetchLatestScanByAssetId(
  orgId: string,
  assetIds: string[]
): Promise<Map<string, ScanRow>> {
  const latestByAsset = new Map<string, ScanRow>();
  if (assetIds.length === 0) return latestByAsset;
  return fetchLatestScanPerAsset<ScanRow>(orgId, assetIds, "id, asset_id, score, scanned_at");
}

async function syncAssetSnapshots(
  orgId: string,
  assessmentId: string,
  assetIds?: string[]
): Promise<AssetSnapshotRow[]> {
  let assets: OrgAssetRow[];

  if (assetIds !== undefined) {
    if (assetIds.length === 0) {
      assets = [];
    } else {
      const uniqueIds = Array.from(new Set(assetIds));
      const { data, error } = await supabaseAdmin
        .from("organization_assets")
        .select(ASSET_COLUMNS)
        .eq("organization_id", orgId)
        .eq("status", "active")
        .in("id", uniqueIds);

      if (error) throw error;
      assets = (data ?? []) as OrgAssetRow[];

      const foundIds = new Set(assets.map((a) => a.id));
      const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
      if (missingIds.length > 0) {
        throw new AppError(
          422,
          "INVALID_ASSET_SELECTION",
          `Assets not found or inactive in organization: ${missingIds.join(", ")}`
        );
      }
    }
  } else {
    const { data, error } = await supabaseAdmin
      .from("organization_assets")
      .select(ASSET_COLUMNS)
      .eq("organization_id", orgId)
      .eq("status", "active")
      .eq("environment", "prod");

    if (error) throw error;
    assets = (data ?? []) as OrgAssetRow[];
  }

  const latestByAsset = await fetchLatestScanByAssetId(
    orgId,
    assets.map((a) => a.id)
  );

  const { data: existingRows, error: existingError } = await supabaseAdmin
    .from("assessment_asset_snapshots")
    .select(SNAPSHOT_COLUMNS)
    .eq("assessment_id", assessmentId)
    .eq("organization_id", orgId);

  if (existingError) throw existingError;
  const existing = (existingRows ?? []) as AssetSnapshotRow[];
  const desiredIds = new Set(assets.map((a) => a.id));

  const toRemove = existing.filter((row) => !desiredIds.has(row.source_asset_id));
  if (toRemove.length > 0) {
    const { error: deleteError } = await supabaseAdmin
      .from("assessment_asset_snapshots")
      .delete()
      .in(
        "id",
        toRemove.map((r) => r.id)
      );
    if (deleteError) throw deleteError;
  }

  if (assets.length === 0) {
    return [];
  }

  const now = new Date().toISOString();
  const upsertRows = assets.map((asset) => ({
    assessment_id: assessmentId,
    organization_id: orgId,
    source_asset_id: asset.id,
    snapshot_json: buildAssetSnapshotJson(asset),
    latest_scan_id: latestByAsset.get(asset.id)?.id ?? null,
    snapshotted_at: now,
  }));

  const { data: savedRows, error: upsertError } = await supabaseAdmin
    .from("assessment_asset_snapshots")
    .upsert(upsertRows, { onConflict: "assessment_id,source_asset_id" })
    .select(SNAPSHOT_COLUMNS);

  if (upsertError) throw upsertError;
  return (savedRows ?? []) as AssetSnapshotRow[];
}

async function refreshSnapshotScanRefs(
  orgId: string,
  assessmentId: string,
  assetTypes?: Set<string>
): Promise<AssetSnapshotRow[]> {
  const { data: existingRows, error: existingError } = await supabaseAdmin
    .from("assessment_asset_snapshots")
    .select(SNAPSHOT_COLUMNS)
    .eq("assessment_id", assessmentId)
    .eq("organization_id", orgId);

  if (existingError) throw existingError;
  const existing = (existingRows ?? []) as AssetSnapshotRow[];
  if (existing.length === 0) return [];

  const targetSnapshots = assetTypes
    ? existing.filter((snap) =>
        assetTypes.has(String(snap.snapshot_json?.asset_type ?? ""))
      )
    : existing;

  if (targetSnapshots.length === 0) return existing;

  const targetAssetIds = targetSnapshots.map((s) => s.source_asset_id);
  const latestByAsset = await fetchLatestScanByAssetId(orgId, targetAssetIds);
  const now = new Date().toISOString();

  const updatedById = new Map<string, AssetSnapshotRow>();
  for (const snap of targetSnapshots) {
    const newScanId = latestByAsset.get(snap.source_asset_id)?.id ?? null;
    if (newScanId !== snap.latest_scan_id) {
      const { data, error } = await supabaseAdmin
        .from("assessment_asset_snapshots")
        .update({
          latest_scan_id: newScanId,
          snapshot_json: stripFrozenKeys(snap.snapshot_json ?? {}),
          snapshotted_at: now,
        })
        .eq("id", snap.id)
        .select(SNAPSHOT_COLUMNS)
        .single();
      if (error) throw error;
      updatedById.set(snap.id, data as AssetSnapshotRow);
    }
  }

  return existing.map((snap) => updatedById.get(snap.id) ?? snap);
}

export async function loadAssetScanContextsFromSnapshots(
  assessmentId: string,
  orgId: string
): Promise<{
  snapshots: AssetSnapshotRow[];
  scanById: Map<string, ScanRow>;
  scanContexts: AssetScanContext[];
  openFindings: ScanFindingRow[];
}> {
  const { data: snapRows, error: snapError } = await supabaseAdmin
    .from("assessment_asset_snapshots")
    .select(SNAPSHOT_COLUMNS)
    .eq("assessment_id", assessmentId)
    .eq("organization_id", orgId);

  if (snapError) throw snapError;
  const snapshots = (snapRows ?? []) as AssetSnapshotRow[];

  const assetIds = snapshots.map((s) => s.source_asset_id);
  const scanById = new Map<string, ScanRow>();
  const findingsByAssetId = new Map<string, ScanFindingRow[]>();

  const latestScanFacts = new Map<
    string,
    { observations: Record<string, unknown>; profile: ScanProfile; targetUrl: string | null }
  >();
  const typesInSnapshotScan = new Map<string, Set<string>>();

  if (assetIds.length > 0) {
    // Findings still open on the asset count even if a later scan could not re-check them.
    const findingRows = await selectAllPages<ScanFindingRow>((from, to) =>
      supabaseAdmin
        .from("asset_scan_findings")
        .select(
          "id, scan_id, asset_id, control_code, finding_type, severity, title, description, remediation_hint, evidence_detail_json, status"
        )
        .eq("organization_id", orgId)
        .in("asset_id", assetIds)
        .eq("status", "open")
        .order("id")
        .range(from, to)
    );
    for (const finding of findingRows) {
      const list = findingsByAssetId.get(finding.asset_id ?? "") ?? [];
      list.push(finding);
      findingsByAssetId.set(finding.asset_id ?? "", list);
    }

    const scanRows = await selectAllPages<ScanRow>((from, to) =>
      supabaseAdmin
        .from("asset_scans")
        .select("id, asset_id, score, scanned_at")
        .eq("organization_id", orgId)
        .in("asset_id", assetIds)
        .order("id")
        .range(from, to)
    );
    for (const scan of scanRows) {
      scanById.set(scan.id, scan);
    }

    // One latest scan per snapshot, so this id list is bounded by the asset count.
    const latestIds = snapshots
      .map((s) => s.latest_scan_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    if (latestIds.length > 0) {
      const { data: factRows, error: factError } = await supabaseAdmin
        .from("asset_scans")
        .select("id, scan_profile, observations_json, target_url")
        .eq("organization_id", orgId)
        .in("id", latestIds);
      if (factError) throw factError;
      for (const row of (factRows ?? []) as Array<{
        id: string;
        scan_profile: ScanProfile;
        observations_json: Record<string, unknown> | null;
        target_url: string | null;
      }>) {
        latestScanFacts.set(row.id, {
          observations: row.observations_json ?? {},
          profile: row.scan_profile,
          targetUrl: row.target_url,
        });
      }

      const snapshotScanFindings = await selectAllPages<{ scan_id: string; finding_type: string }>(
        (from, to) =>
          supabaseAdmin
            .from("asset_scan_findings")
            .select("scan_id, finding_type")
            .eq("organization_id", orgId)
            .in("scan_id", latestIds)
            .order("id")
            .range(from, to)
      );
      for (const row of snapshotScanFindings) {
        const types = typesInSnapshotScan.get(row.scan_id) ?? new Set<string>();
        types.add(row.finding_type);
        typesInSnapshotScan.set(row.scan_id, types);
      }
    }
  }

  const scannedAtOf = (scanId: string): string => scanById.get(scanId)?.scanned_at ?? "";

  // Per finding type keep only the newest scan's rows. Scans after the snapshot's scan count only for
  // finding types that the snapshot's own scan already had, so a finding that comes back is not lost.
  const currentFindingsFor = (snapshot: AssetSnapshotRow): ScanFindingRow[] => {
    const latest = snapshot.latest_scan_id
      ? scanById.get(snapshot.latest_scan_id)
      : undefined;
    if (!latest) return [];
    const knownTypes = typesInSnapshotScan.get(latest.id);
    const candidates = (findingsByAssetId.get(snapshot.source_asset_id) ?? []).filter((f) => {
      const scannedAt = scannedAtOf(f.scan_id);
      if (scannedAt === "") return false;
      return scannedAt <= latest.scanned_at || (knownTypes?.has(f.finding_type) ?? false);
    });
    const newestScanByType = new Map<string, string>();
    for (const f of candidates) {
      const known = newestScanByType.get(f.finding_type);
      if (!known || scannedAtOf(f.scan_id) > scannedAtOf(known)) {
        newestScanByType.set(f.finding_type, f.scan_id);
      }
    }
    return candidates.filter((f) => newestScanByType.get(f.finding_type) === f.scan_id);
  };

  const allOpenFindings: ScanFindingRow[] = [];
  const findingsBySnapshotId = new Map<string, ScanFindingRow[]>();
  for (const snapshot of snapshots) {
    const current = currentFindingsFor(snapshot);
    findingsBySnapshotId.set(snapshot.id, current);
    allOpenFindings.push(...current);
  }

  const scanContexts: AssetScanContext[] = snapshots.map((snapshot) => {
    const meta = snapshot.snapshot_json ?? {};
    const scan = snapshot.latest_scan_id
      ? scanById.get(snapshot.latest_scan_id)
      : undefined;
    const findings: AssetScanFindingContext[] = (
      findingsBySnapshotId.get(snapshot.id) ?? []
    ).map((f) => ({
      controlCode: f.control_code,
      severity: f.severity,
      status: f.status,
    }));

    const facts = snapshot.latest_scan_id
      ? latestScanFacts.get(snapshot.latest_scan_id)
      : undefined;
    const rawUrl = typeof meta.url === "string" ? meta.url.trim() : "";

    return {
      assetId: snapshot.source_asset_id,
      assetType: String(meta.asset_type ?? ""),
      hasUrl: rawUrl.length > 0,
      isHighCIA: isHighCia(meta),
      ciaImpactScore: toNumber(meta.cia_impact_score) ?? 3.0,
      latestScanAt: scan?.scanned_at ?? null,
      openFindings: findings,
      checkedControlCodes:
        facts && isSameScanTarget(facts.targetUrl, rawUrl)
          ? checkedControlCodes(facts.observations, facts.profile)
          : [],
    };
  });

  return {
    snapshots,
    scanById,
    scanContexts,
    openFindings: allOpenFindings,
  };
}

async function loadLinkedEvidenceMap(
  controlAssessmentIds: string[]
): Promise<Map<string, LinkedEvidenceWithMeta[]>> {
  const result = new Map<string, LinkedEvidenceWithMeta[]>();
  if (controlAssessmentIds.length === 0) return result;

  const { data: linkRows, error: linkError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .select("control_assessment_id, evidence_id, linked_by, linked_at")
    .in("control_assessment_id", controlAssessmentIds);

  if (linkError) throw linkError;
  const links = (linkRows ?? []) as EvidenceLinkRow[];
  if (links.length === 0) return result;

  const evidenceIds = Array.from(new Set(links.map((l) => l.evidence_id)));
  const { data: artifactRows, error: artifactError } = await supabaseAdmin
    .from("evidence_artifacts")
    .select(EVIDENCE_COLUMNS)
    .in("id", evidenceIds);

  if (artifactError) throw artifactError;
  const artifactById = new Map(
    ((artifactRows ?? []) as EvidenceArtifactRow[]).map((a) => [a.id, a])
  );

  for (const link of links) {
    const artifact = artifactById.get(link.evidence_id);
    if (!artifact) continue;
    const list = result.get(link.control_assessment_id) ?? [];
    list.push({
      ...artifact,
      linked_by: link.linked_by,
      linked_at: link.linked_at,
    });
    result.set(link.control_assessment_id, list);
  }

  return result;
}

function evaluateSingleControl(params: {
  control: ControlRow;
  controlAssessment: ControlAssessmentRow;
  linkedEvidence: LinkedEvidenceWithMeta[];
  scanContexts: AssetScanContext[];
  periodStart: string;
  periodEnd: string;
  isDraft: boolean;
  baseLikelihood?: number;
}) {
  const evidenceContexts: LinkedEvidenceContext[] = params.linkedEvidence.map(
    (e) => ({
      id: e.id,
      expiresAt: e.expires_at,
      auditorStatus: e.auditor_status,
    })
  );

  const ruleResult = evaluateControlRules({
    controlCode: params.control.code,
    applicableAssetTypes: params.control.applicable_asset_types,
    isApplicable: params.controlAssessment.is_applicable,
    claimedMaturity: params.controlAssessment.claimed_maturity,
    linkedEvidence: evidenceContexts,
    inScopeAssets: params.scanContexts,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    isDraft: params.isDraft,
    auditorOverrideMaturity: params.controlAssessment.auditor_override_maturity,
    auditorOverrideReason: params.controlAssessment.auditor_override_reason,
  });

  if (!params.controlAssessment.is_applicable) {
    return {
      flags_json: [] as VerificationFlag[],
      effective_maturity: null,
      inherent_impact: null,
      inherent_likelihood: null,
      inherent_score: null,
      residual_score: null,
    };
  }

  const openFindingsForControl: Array<{ severity: FindingSeverity }> = [];
  for (const asset of params.scanContexts) {
    for (const finding of asset.openFindings) {
      if (finding.status === "open" && finding.controlCode === params.control.code) {
        openFindingsForControl.push({ severity: finding.severity });
      }
    }
  }

  const riskResult = calculateControlRisk({
    applicableAssetTypes: params.control.applicable_asset_types,
    inScopeAssets: params.scanContexts.map((a) => ({
      assetType: a.assetType,
      ciaImpactScore: a.ciaImpactScore,
    })),
    openFindingsForControl,
    baseLikelihood: params.baseLikelihood,
    effectiveMaturity: ruleResult.effectiveMaturity,
  });

  return {
    flags_json: ruleResult.flags,
    effective_maturity: ruleResult.effectiveMaturity,
    inherent_impact: riskResult.inherentImpact,
    inherent_likelihood: riskResult.inherentLikelihood,
    inherent_score: riskResult.inherentScore,
    residual_score: riskResult.residualScore,
  };
}

async function persistDomainRollups(
  assessmentId: string,
  frameworkBundle: FrameworkControlBundle,
  controlAssessments: ControlAssessmentRow[]
): Promise<DomainRollupResult[]> {
  const inputs: DomainControlInput[] = [];

  for (const ca of controlAssessments) {
    const control = frameworkBundle.controlById.get(ca.control_id);
    const domain = frameworkBundle.domainByControlId.get(ca.control_id);
    if (!control || !domain) continue;

    inputs.push({
      domainId: domain.id,
      domainCode: domain.code,
      isApplicable: ca.is_applicable,
      weight: control.weight,
      claimedMaturity: ca.claimed_maturity,
      effectiveMaturity: ca.effective_maturity,
      targetMaturity: ca.target_maturity,
      residualScore: ca.residual_score,
      flags: ca.flags_json,
    });
  }

  const rollups = aggregateDomainResults(inputs);
  if (rollups.length === 0) return [];

  const rows = rollups.map((rollup) => ({
    assessment_id: assessmentId,
    domain_id: rollup.domainId,
    avg_claimed_maturity: rollup.avgClaimedMaturity,
    avg_effective_maturity: rollup.avgEffectiveMaturity,
    avg_target_maturity: rollup.avgTargetMaturity,
    maturity_gap: rollup.maturityGap,
    avg_residual_risk: rollup.avgResidualRisk,
    open_conflicts_count: rollup.openConflictsCount,
    unverified_count: rollup.unverifiedCount,
  }));

  const { error } = await supabaseAdmin
    .from("assessment_domain_results")
    .upsert(rows, { onConflict: "assessment_id,domain_id" });

  if (error) throw error;
  return rollups;
}

function assertAssessmentEditableForControlWrite(assessment: AssessmentRow): void {
  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Finalized assessments are immutable"
    );
  }
  if (assessment.status === "submitted") {
    throw new AppError(
      409,
      "ASSESSMENT_NOT_EDITABLE",
      "Assessment cannot be edited while submitted for auditor review"
    );
  }
}

function assertContributorAccess(params: {
  role: OrgRole;
  audienceTag: AudienceTag | null;
  userId: string;
  controlAssessment: ControlAssessmentRow;
  control: ControlRow;
}): void {
  if (params.role !== "contributor") return;

  const isAssignedDirectly = params.controlAssessment.assigned_to === params.userId;
  const matchesAudience =
    params.audienceTag !== null &&
    params.audienceTag === params.control.audience_tag;
  const unassignedAndGeneralContributor =
    params.controlAssessment.assigned_to === null && params.audienceTag === null;

  if (!isAssignedDirectly && !matchesAudience && !unassignedAndGeneralContributor) {
    throw new AppError(
      403,
      "CONTROL_NOT_ASSIGNED",
      "You are not assigned to edit this control"
    );
  }
}

async function fetchControlAssessmentPair(
  orgId: string,
  assessmentId: string,
  controlId: string
): Promise<{ controlAssessment: ControlAssessmentRow; control: ControlRow }> {
  const { data: caRow, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", assessmentId)
    .eq("organization_id", orgId)
    .eq("control_id", controlId)
    .maybeSingle();

  if (caError) throw caError;
  if (!caRow) {
    throw new AppError(
      404,
      "CONTROL_ASSESSMENT_NOT_FOUND",
      "Control assessment not found"
    );
  }

  const { data: ctrlRow, error: ctrlError } = await supabaseAdmin
    .from("controls")
    .select(CONTROL_COLUMNS)
    .eq("id", controlId)
    .maybeSingle();

  if (ctrlError) throw ctrlError;
  if (!ctrlRow) {
    throw new AppError(404, "CONTROL_NOT_FOUND", "Control not found");
  }

  return {
    controlAssessment: normalizeControlAssessment(caRow as ControlAssessmentRow),
    control: normalizeControl(ctrlRow as ControlRow),
  };
}

async function reevaluateControlsForAssessment(params: {
  orgId: string;
  assessment: AssessmentRow;
  targetControlAssessmentIds?: Set<string>;
  isDraftOverride?: boolean;
}): Promise<{
  allControlAssessments: ControlAssessmentRow[];
  frameworkBundle: FrameworkControlBundle;
}> {
  const frameworkBundle = await loadFrameworkControls(params.assessment.framework_id);
  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", params.assessment.id)
    .eq("organization_id", params.orgId);

  if (caError) throw caError;
  const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
    normalizeControlAssessment
  );

  const { scanContexts } = await loadAssetScanContextsFromSnapshots(
    params.assessment.id,
    params.orgId
  );

  const toEvaluate = params.targetControlAssessmentIds
    ? controlAssessments.filter((ca) =>
        params.targetControlAssessmentIds!.has(ca.id)
      )
    : controlAssessments;

  const evidenceMap = await loadLinkedEvidenceMap(toEvaluate.map((ca) => ca.id));
  const isDraft = params.isDraftOverride ?? params.assessment.status === "draft";
  const now = new Date().toISOString();

  const updatedById = new Map<string, ControlAssessmentRow>();

  for (const ca of toEvaluate) {
    const control = frameworkBundle.controlById.get(ca.control_id);
    if (!control) continue;

    const evaluated = evaluateSingleControl({
      control,
      controlAssessment: ca,
      linkedEvidence: evidenceMap.get(ca.id) ?? [],
      scanContexts,
      periodStart: params.assessment.period_start,
      periodEnd: params.assessment.period_end,
      isDraft,
    });

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("control_assessments")
      .update({
        ...evaluated,
        updated_at: now,
      })
      .eq("id", ca.id)
      .select(CONTROL_ASSESSMENT_COLUMNS)
      .single();

    if (updateError) throw updateError;
    updatedById.set(ca.id, normalizeControlAssessment(updated as ControlAssessmentRow));
  }

  return {
    allControlAssessments: controlAssessments.map(
      (ca) => updatedById.get(ca.id) ?? ca
    ),
    frameworkBundle,
  };
}

export async function listAssessments(orgId: string): Promise<AssessmentRow[]> {
  const { data, error } = await supabaseAdmin
    .from("assessments")
    .select(ASSESSMENT_COLUMNS)
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return ((data ?? []) as AssessmentRow[]).map(normalizeAssessment);
}

export interface EvidenceRenewalEntry {
  evidence_id: string;
  title: string;
  expires_at: string;
  controls: Array<{ id: string; code: string; title: string }>;
}

export interface CarryForwardSummary {
  clonedControls: number;
  skippedRetiredAssets: number;
  expiredEvidenceSkipped: EvidenceRenewalEntry[];
  rejectedEvidenceSkipped: EvidenceRenewalEntry[];
  unconfirmedControls: number;
}

const LINK_CHUNK = 50;

function chunk<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += LINK_CHUNK) chunks.push(items.slice(i, i + LINK_CHUNK));
  return chunks;
}

async function loadCarrySource(
  orgId: string,
  frameworkId: string,
  sourceId: string
): Promise<AssessmentRow> {
  const source = await fetchAssessmentInOrg(orgId, sourceId);
  if (source.status !== "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_NOT_FINALIZED",
      "Only a finalized assessment can be carried forward"
    );
  }
  if (source.framework_id !== frameworkId) {
    throw new AppError(
      422,
      "FRAMEWORK_MISMATCH",
      "The source assessment uses a different framework"
    );
  }
  return source;
}

async function loadCarriedAssetIds(
  orgId: string,
  sourceId: string
): Promise<{ activeIds: string[]; skipped: number }> {
  const snapshots = await selectAllPages<{ source_asset_id: string }>((from, to) =>
    supabaseAdmin
      .from("assessment_asset_snapshots")
      .select("source_asset_id")
      .eq("assessment_id", sourceId)
      .eq("organization_id", orgId)
      .order("source_asset_id")
      .range(from, to)
  );
  const active = await selectAllPages<{ id: string }>((from, to) =>
    supabaseAdmin
      .from("organization_assets")
      .select("id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("id")
      .range(from, to)
  );
  const activeSet = new Set(active.map((a) => a.id));
  const activeIds = snapshots.map((s) => s.source_asset_id).filter((id) => activeSet.has(id));
  return { activeIds, skipped: snapshots.length - activeIds.length };
}

// Sorts a source audit's evidence links into carry / expired / rejected for a new period end.
export async function classifySourceEvidence(params: {
  orgId: string;
  sourceAssessmentId: string;
  periodEnd: string;
  controlById: Map<string, ControlRow>;
}): Promise<{
  expired: EvidenceRenewalEntry[];
  rejected: EvidenceRenewalEntry[];
  carry: Array<{ control_id: string; evidence_id: string }>;
}> {
  const sourceCas = await selectAllPages<{ id: string; control_id: string }>((from, to) =>
    supabaseAdmin
      .from("control_assessments")
      .select("id, control_id")
      .eq("assessment_id", params.sourceAssessmentId)
      .eq("organization_id", params.orgId)
      .order("id")
      .range(from, to)
  );
  const controlIdByCaId = new Map(sourceCas.map((ca) => [ca.id, ca.control_id]));

  const links: EvidenceLinkRow[] = [];
  for (const ids of chunk(sourceCas.map((ca) => ca.id))) {
    links.push(
      ...(await selectAllPages<EvidenceLinkRow>((from, to) =>
        supabaseAdmin
          .from("control_assessment_evidence")
          .select("control_assessment_id, evidence_id, linked_by, linked_at")
          .in("control_assessment_id", ids)
          .order("control_assessment_id")
          .order("evidence_id")
          .range(from, to)
      ))
    );
  }

  type Artifact = Pick<EvidenceArtifactRow, "id" | "title" | "expires_at" | "auditor_status">;
  const artifacts = new Map<string, Artifact>();
  for (const ids of chunk(Array.from(new Set(links.map((l) => l.evidence_id))))) {
    const rows = await selectAllPages<Artifact>((from, to) =>
      supabaseAdmin
        .from("evidence_artifacts")
        .select("id, title, expires_at, auditor_status")
        .eq("organization_id", params.orgId)
        .in("id", ids)
        .order("id")
        .range(from, to)
    );
    for (const row of rows) artifacts.set(row.id, row);
  }

  const expired = new Map<string, EvidenceRenewalEntry>();
  const rejected = new Map<string, EvidenceRenewalEntry>();
  const carry: Array<{ control_id: string; evidence_id: string }> = [];
  for (const link of links) {
    const artifact = artifacts.get(link.evidence_id);
    const control = params.controlById.get(controlIdByCaId.get(link.control_assessment_id) ?? "");
    if (!artifact || !control) continue;
    const expiresAt = String(artifact.expires_at).slice(0, 10);
    const bucket = expiresAt < params.periodEnd ? expired : artifact.auditor_status === "rejected" ? rejected : null;
    if (!bucket) {
      carry.push({ control_id: control.id, evidence_id: artifact.id });
      continue;
    }
    const entry = bucket.get(artifact.id) ?? {
      evidence_id: artifact.id,
      title: artifact.title,
      expires_at: expiresAt,
      controls: [],
    };
    if (!entry.controls.some((c) => c.id === control.id)) {
      entry.controls.push({ id: control.id, code: control.code, title: control.title });
    }
    bucket.set(artifact.id, entry);
  }

  const sorted = (map: Map<string, EvidenceRenewalEntry>): EvidenceRenewalEntry[] =>
    [...map.values()]
      .map((e) => ({ ...e, controls: [...e.controls].sort((a, b) => a.code.localeCompare(b.code)) }))
      .sort((a, b) => a.title.localeCompare(b.title) || a.evidence_id.localeCompare(b.evidence_id));
  return { expired: sorted(expired), rejected: sorted(rejected), carry };
}

async function discardDraft(orgId: string, assessmentId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("assessments")
      .delete()
      .eq("id", assessmentId)
      .eq("organization_id", orgId)
      .eq("status", "draft");
    if (error) console.error("[Assetra] could not discard draft assessment", assessmentId);
  } catch {
    console.error("[Assetra] could not discard draft assessment", assessmentId);
  }
}

export async function createAssessment(
  orgId: string,
  actorUserId: string,
  input: CreateAssessmentInput,
  ipAddress: string | null
): Promise<{ assessment: AssessmentRow; carryForwardSummary: CarryForwardSummary | null }> {
  if (input.period_start > input.period_end) {
    throw new AppError(
      422,
      "VALIDATION_ERROR",
      "period_start must be on or before period_end"
    );
  }

  const { data: framework, error: fwError } = await supabaseAdmin
    .from("frameworks")
    .select("id, code, name, version, is_active")
    .eq("code", input.framework_code)
    .eq("is_active", true)
    .maybeSingle();

  if (fwError) throw fwError;
  if (!framework) {
    throw new AppError(404, "FRAMEWORK_NOT_FOUND", "Framework not found");
  }

  const source = input.carry_from_assessment_id
    ? await loadCarrySource(orgId, framework.id, input.carry_from_assessment_id)
    : null;

  const { data: existingRows, error: overlapError } = await supabaseAdmin
    .from("assessments")
    .select("id, period_start, period_end, status")
    .eq("organization_id", orgId)
    .eq("framework_id", framework.id);

  if (overlapError) throw overlapError;
  const overlapping = (
    (existingRows ?? []) as Array<{
      id: string;
      period_start: string;
      period_end: string;
      status: string;
    }>
  ).some((row) =>
    periodsOverlap(
      input.period_start,
      input.period_end,
      row.period_start,
      row.period_end
    )
  );

  if (overlapping) {
    throw new AppError(
      409,
      "PERIOD_OVERLAP",
      "An assessment for this framework already overlaps the selected period"
    );
  }

  const now = new Date().toISOString();
  const { data: created, error: createError } = await supabaseAdmin
    .from("assessments")
    .insert({
      organization_id: orgId,
      framework_id: framework.id,
      title: input.title,
      period_start: input.period_start,
      period_end: input.period_end,
      scoping_answers_json: source?.scoping_answers_json ?? {},
      target_maturity_default: input.target_maturity_default,
      status: "draft",
      created_by: actorUserId,
      carried_from_assessment_id: source?.id ?? null,
      created_at: now,
      updated_at: now,
    })
    .select(ASSESSMENT_COLUMNS)
    .single();

  if (createError || !created) {
    throw createError ?? new Error("Failed to create assessment");
  }

  const assessment = normalizeAssessment(created as AssessmentRow);

  try {
    await recordEditor(assessment.id, actorUserId, "create");

    let skippedRetiredAssets = 0;
    let assetIds = input.asset_ids;
    if (source && assetIds === undefined) {
      const carried = await loadCarriedAssetIds(orgId, source.id);
      assetIds = carried.activeIds;
      skippedRetiredAssets = carried.skipped;
    }
    await syncAssetSnapshots(orgId, assessment.id, assetIds);

    const frameworkBundle = await loadFrameworkControls(framework.id);
    const sourceCaByControlId = new Map<string, ControlAssessmentRow>();
    if (source) {
      const sourceRows = await selectAllPages<ControlAssessmentRow>((from, to) =>
        supabaseAdmin
          .from("control_assessments")
          .select(CONTROL_ASSESSMENT_COLUMNS)
          .eq("assessment_id", source.id)
          .eq("organization_id", orgId)
          .order("id")
          .range(from, to)
      );
      for (const row of sourceRows) {
        sourceCaByControlId.set(row.control_id, normalizeControlAssessment(row));
      }
    }

    let unconfirmedControls = 0;
    const seedRows = frameworkBundle.controls.map((control) => {
      const prior = sourceCaByControlId.get(control.id);
      const answered =
        prior !== undefined &&
        (prior.claimed_maturity !== null ||
          (!prior.is_applicable && prior.na_justification !== AUTO_EXCLUDED_JUSTIFICATION));
      if (answered) unconfirmedControls += 1;
      return {
        assessment_id: assessment.id,
        organization_id: orgId,
        control_id: control.id,
        assigned_to: null,
        is_applicable: prior?.is_applicable ?? true,
        na_justification: prior?.na_justification ?? null,
        target_maturity: prior?.target_maturity ?? input.target_maturity_default,
        claimed_maturity: prior?.claimed_maturity ?? null,
        effective_maturity: null,
        inherent_likelihood: null,
        inherent_impact: null,
        inherent_score: null,
        residual_score: null,
        flags_json: [],
        evidence_snapshot_json: null,
        contributor_note: prior?.contributor_note ?? null,
        auditor_override_maturity: null,
        auditor_override_reason: null,
        auditor_review_status: "pending",
        auditor_comment: null,
        last_edited_by: null,
        carried_over_unconfirmed: answered,
        updated_at: now,
      };
    });

    let carryForwardSummary: CarryForwardSummary | null = source
      ? {
          clonedControls: 0,
          skippedRetiredAssets,
          expiredEvidenceSkipped: [],
          rejectedEvidenceSkipped: [],
          unconfirmedControls: 0,
        }
      : null;
    if (seedRows.length > 0) {
      const { data: seeded, error: seedError } = await supabaseAdmin
        .from("control_assessments")
        .insert(seedRows)
        .select("id, control_id");

      if (seedError) throw seedError;

      if (source) {
        const newCaByControlId = new Map(
          ((seeded ?? []) as Array<{ id: string; control_id: string }>).map((r) => [
            r.control_id,
            r.id,
          ])
        );
        const clonedCaIds = new Set<string>();
        for (const controlId of sourceCaByControlId.keys()) {
          const newId = newCaByControlId.get(controlId);
          if (newId) clonedCaIds.add(newId);
        }

        const evidence = await classifySourceEvidence({
          orgId,
          sourceAssessmentId: source.id,
          periodEnd: assessment.period_end,
          controlById: frameworkBundle.controlById,
        });
        const linkedAt = new Date().toISOString();
        const freshLinks = evidence.carry.flatMap((c) => {
          const caId = newCaByControlId.get(c.control_id);
          return caId
            ? [
                {
                  control_assessment_id: caId,
                  evidence_id: c.evidence_id,
                  linked_by: actorUserId,
                  linked_at: linkedAt,
                },
              ]
            : [];
        });
        if (freshLinks.length > 0) {
          const { error: linkError } = await supabaseAdmin
            .from("control_assessment_evidence")
            .insert(freshLinks);
          if (linkError) throw linkError;
        }
        if (clonedCaIds.size > 0) {
          await reevaluateControlsForAssessment({
            orgId,
            assessment,
            targetControlAssessmentIds: clonedCaIds,
          });
        }
        carryForwardSummary = {
          clonedControls: clonedCaIds.size,
          skippedRetiredAssets,
          expiredEvidenceSkipped: evidence.expired,
          rejectedEvidenceSkipped: evidence.rejected,
          unconfirmedControls,
        };
      }
    }

    await writeAuditLog({
      organizationId: orgId,
      actorUserId,
      entityType: "assessment",
      entityId: assessment.id,
      action: "ASSESSMENT_CREATED",
      after: {
        title: assessment.title,
        framework_code: input.framework_code,
        period_start: assessment.period_start,
        period_end: assessment.period_end,
        target_maturity_default: assessment.target_maturity_default,
        control_count: frameworkBundle.controls.length,
        ...(source ? { carried_from_assessment_id: source.id, carry_forward: carryForwardSummary && {
                  ...carryForwardSummary,
                  expiredEvidenceSkipped: carryForwardSummary.expiredEvidenceSkipped.length,
                  rejectedEvidenceSkipped: carryForwardSummary.rejectedEvidenceSkipped.length,
                },
              }
            : {}),
      },
      ipAddress,
    });

    return { assessment, carryForwardSummary };
  } catch (err) {
    await discardDraft(orgId, assessment.id);
    throw err;
  }
}

// Carried-over controls whose source evidence is expired or rejected and that have no valid replacement yet.
async function loadNeedsFreshEvidence(
  orgId: string,
  assessment: AssessmentRow,
  bundle: FrameworkControlBundle,
  controlAssessments: ControlAssessmentRow[],
  evidenceMap: Map<string, LinkedEvidenceWithMeta[]>
): Promise<Array<EvidenceRenewalEntry & { reason: "expired" | "rejected" }>> {
  const editable = assessment.status === "draft" || assessment.status === "revision_required";
  if (!editable || !assessment.carried_from_assessment_id) return [];

  const classified = await classifySourceEvidence({
    orgId,
    sourceAssessmentId: assessment.carried_from_assessment_id,
    periodEnd: assessment.period_end,
    controlById: bundle.controlById,
  });
  const caByControlId = new Map(controlAssessments.map((ca) => [ca.control_id, ca]));
  const stillNeeded = (controlId: string): boolean => {
    const ca = caByControlId.get(controlId);
    if (!ca || !ca.is_applicable) return false;
    return !(evidenceMap.get(ca.id) ?? []).some(
      (e) =>
        e.auditor_status !== "rejected" &&
        String(e.expires_at).slice(0, 10) >= assessment.period_end
    );
  };

  return [
    ...classified.expired.map((e) => ({ ...e, reason: "expired" as const })),
    ...classified.rejected.map((e) => ({ ...e, reason: "rejected" as const })),
  ]
    .map((e) => ({ ...e, controls: e.controls.filter((c) => stillNeeded(c.id)) }))
    .filter((e) => e.controls.length > 0)
    .sort((a, b) => a.title.localeCompare(b.title) || a.evidence_id.localeCompare(b.evidence_id));
}

// Evidence as it was when the audit was finalized; null for audits finalized before it was stored.
function frozenLinkedEvidence(
  ca: ControlAssessmentRow,
  orgId: string
): LinkedEvidenceWithMeta[] | null {
  if (!Array.isArray(ca.evidence_snapshot_json)) return null;
  return (ca.evidence_snapshot_json as Array<Omit<LinkedEvidenceWithMeta, "organization_id">>).map(
    (entry) => ({ ...entry, organization_id: orgId })
  );
}

export async function getAssessmentDetail(orgId: string, assessmentId: string) {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);
  const frameworkBundle = await loadFrameworkControls(assessment.framework_id);

  const { data: domainResultRows, error: drError } = await supabaseAdmin
    .from("assessment_domain_results")
    .select(DOMAIN_RESULT_COLUMNS)
    .eq("assessment_id", assessment.id);

  if (drError) throw drError;
  const domainResultById = new Map(
    ((domainResultRows ?? []) as DomainResultRow[]).map((r) => [r.domain_id, r])
  );

  const domains: CanonicalDomainResult[] = frameworkBundle.domains.map((domain) => {
    const result = domainResultById.get(domain.id);
    return {
      domain_id: domain.id,
      domain_code: domain.code,
      domain_name: domain.name,
      sort_order: domain.sort_order,
      avg_claimed_maturity: result ? toNumber(result.avg_claimed_maturity) : null,
      avg_effective_maturity: result ? toNumber(result.avg_effective_maturity) : null,
      avg_target_maturity: result ? toNumber(result.avg_target_maturity) : null,
      maturity_gap: result ? toNumber(result.maturity_gap) : null,
      avg_residual_risk: result ? toNumber(result.avg_residual_risk) : null,
      open_conflicts_count: result?.open_conflicts_count ?? 0,
      unverified_count: result?.unverified_count ?? 0,
    };
  });

  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", assessment.id)
    .eq("organization_id", orgId);

  if (caError) throw caError;
  const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
    normalizeControlAssessment
  );

  const evidenceMap = await loadLinkedEvidenceMap(
    controlAssessments.map((ca) => ca.id)
  );
  const { snapshots, scanById, openFindings: liveFindings } =
    await loadAssetScanContextsFromSnapshots(assessment.id, orgId);

  // A finalized audit shows what was frozen at finalization, not what scans and reviews say today.
  const finalized = assessment.status === "finalized";
  const openFindings = (finalized ? getFrozenOpenFindings(snapshots) : null) ?? liveFindings;
  const judgedOn = finalized && assessment.finalized_at
    ? assessment.finalized_at.slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const openFindingsByControlCode = new Map<string, ScanFindingRow[]>();
  for (const finding of openFindings) {
    const list = openFindingsByControlCode.get(finding.control_code) ?? [];
    list.push(finding);
    openFindingsByControlCode.set(finding.control_code, list);
  }

  const controls = controlAssessments
    .map((ca) => {
      const control = frameworkBundle.controlById.get(ca.control_id);
      if (!control) return null;
      const domain = frameworkBundle.domainByControlId.get(ca.control_id);
      const requirements =
        frameworkBundle.requirementsByControlId.get(ca.control_id) ?? [];

      return {
        id: control.id,
        code: control.code,
        title: control.title,
        plain_question: control.plain_question,
        audience_tag: control.audience_tag,
        applicable_asset_types: control.applicable_asset_types,
        scoping_tags: control.scoping_tags,
        rubric_json: control.rubric_json,
        weight: control.weight,
        default_target_maturity: control.default_target_maturity,
        domain_id: domain?.id ?? null,
        domain_code: domain?.code ?? null,
        requirements,
        controlAssessment: ca,
        linkedEvidence: (
          (finalized ? frozenLinkedEvidence(ca, orgId) : null) ?? evidenceMap.get(ca.id) ?? []
        ).map((ev) => ({
          ...ev,
          is_expired: ev.expires_at < judgedOn,
        })),
        openScanFindings: openFindingsByControlCode.get(control.code) ?? [],
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.code.localeCompare(b.code));

  const openFindingCountByAssetId = new Map<string, number>();
  for (const finding of openFindings) {
    const assetId = finding.asset_id ?? "";
    openFindingCountByAssetId.set(
      assetId,
      (openFindingCountByAssetId.get(assetId) ?? 0) + 1
    );
  }

  const assetSnapshots = snapshots.map((snap) => {
    const meta = snap.snapshot_json ?? {};
    const latestScan = snap.latest_scan_id
      ? scanById.get(snap.latest_scan_id)
      : undefined;
    return {
      id: snap.id,
      assessment_id: snap.assessment_id,
      source_asset_id: snap.source_asset_id,
      asset_id: snap.source_asset_id,
      name: String(meta.name ?? ""),
      asset_type: String(meta.asset_type ?? ""),
      url: typeof meta.url === "string" ? meta.url : null,
      environment: String(meta.environment ?? "prod"),
      confidentiality: String(meta.confidentiality ?? ""),
      integrity: String(meta.integrity ?? ""),
      availability: String(meta.availability ?? ""),
      cia_impact_score: toNumber(meta.cia_impact_score) ?? 3.0,
      latest_scan_id: snap.latest_scan_id,
      latest_scan_score: latestScan ? toNumber(latestScan.score) : null,
      latest_scan_at: latestScan?.scanned_at ?? null,
      snapshotted_at: snap.snapshotted_at,
      open_findings_count: openFindingCountByAssetId.get(snap.source_asset_id) ?? 0,
      snapshot_json: meta,
    };
  });

  const snapshottedAssetIds = new Set(snapshots.map((s) => s.source_asset_id));
  const activeProdAssets = await selectAllPages<OrgAssetRow>((from, to) =>
    supabaseAdmin
      .from("organization_assets")
      .select(ASSET_COLUMNS)
      .eq("organization_id", orgId)
      .eq("status", "active")
      .eq("environment", "prod")
      .order("id")
      .range(from, to)
  );
  const excludedProd = activeProdAssets.filter((a) => !snapshottedAssetIds.has(a.id));
  const excludedCountsByAssetId = new Map<
    string,
    { open: number; highOrCritical: number }
  >();
  if (excludedProd.length > 0) {
    const excludedIds = excludedProd.map((a) => a.id);
    const excludedOpenFindings = await selectAllPages<{
      asset_id: string | null;
      severity: FindingSeverity;
    }>((from, to) =>
      supabaseAdmin
        .from("asset_scan_findings")
        .select("asset_id, severity")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .in("asset_id", excludedIds)
        .order("id")
        .range(from, to)
    );
    for (const f of excludedOpenFindings) {
      const assetId = f.asset_id ?? "";
      const current = excludedCountsByAssetId.get(assetId) ?? {
        open: 0,
        highOrCritical: 0,
      };
      current.open += 1;
      if (f.severity === "high" || f.severity === "critical") {
        current.highOrCritical += 1;
      }
      excludedCountsByAssetId.set(assetId, current);
    }
  }
  const excludedProdAssets = excludedProd.map((asset) => {
    const counts = excludedCountsByAssetId.get(asset.id) ?? {
      open: 0,
      highOrCritical: 0,
    };
    return {
      id: asset.id,
      name: asset.name,
      asset_type: asset.asset_type,
      url: asset.url,
      environment: asset.environment,
      confidentiality: asset.confidentiality,
      integrity: asset.integrity,
      availability: asset.availability,
      cia_impact_score: toNumber(asset.cia_impact_score) ?? 3.0,
      open_findings_count: counts.open,
      high_or_critical_findings_count: counts.highOrCritical,
    };
  });

  return {
    assessment,
    domains,
    controls,
    assetSnapshots,
    excludedProdAssets,
    needsFreshEvidence: await loadNeedsFreshEvidence(
      orgId,
      assessment,
      frameworkBundle,
      controlAssessments,
      evidenceMap
    ),
  };
}

export async function updateScoping(
  orgId: string,
  assessmentId: string,
  actorUserId: string,
  input: ScopingInput,
  ipAddress: string | null
): Promise<AssessmentRow> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);

  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Finalized assessments are immutable"
    );
  }
  if (assessment.status === "revision_required") {
    throw new AppError(
      409,
      "CONTROL_LOCKED_IN_REVISION",
      "Scoping and asset scope cannot be modified during revision_required"
    );
  }
  if (assessment.status === "submitted") {
    throw new AppError(
      409,
      "ASSESSMENT_NOT_EDITABLE",
      "Scoping cannot be modified while assessment is submitted"
    );
  }

  const nextScopingAnswers: Record<string, boolean> = {
    ...assessment.scoping_answers_json,
    ...(input.scoping_answers ?? {}),
  };

  if (input.asset_ids !== undefined) {
    await syncAssetSnapshots(orgId, assessment.id, input.asset_ids);
  }

  const changedControlAssessmentIds = new Set<string>();
  const now = new Date().toISOString();

  if (input.scoping_answers !== undefined) {
    const frameworkBundle = await loadFrameworkControls(assessment.framework_id);
    const { data: caRows, error: caError } = await supabaseAdmin
      .from("control_assessments")
      .select(CONTROL_ASSESSMENT_COLUMNS)
      .eq("assessment_id", assessment.id)
      .eq("organization_id", orgId);

    if (caError) throw caError;
    const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
      normalizeControlAssessment
    );

    for (const ca of controlAssessments) {
      const control = frameworkBundle.controlById.get(ca.control_id);
      if (!control || control.scoping_tags.length === 0) continue;

      const allExplicitlyFalse = control.scoping_tags.every(
        (tag) => nextScopingAnswers[tag] === false
      );

      if (allExplicitlyFalse && ca.is_applicable) {
        const nextJustification =
          (ca.na_justification ?? "").trim().length > 0
            ? ca.na_justification
            : AUTO_EXCLUDED_JUSTIFICATION;

        const { error } = await supabaseAdmin
          .from("control_assessments")
          .update({
            is_applicable: false,
            na_justification: nextJustification,
            updated_at: now,
          })
          .eq("id", ca.id);
        if (error) throw error;
        changedControlAssessmentIds.add(ca.id);
      } else if (
        !allExplicitlyFalse &&
        !ca.is_applicable &&
        ca.na_justification === AUTO_EXCLUDED_JUSTIFICATION
      ) {
        const { error } = await supabaseAdmin
          .from("control_assessments")
          .update({
            is_applicable: true,
            na_justification: null,
            updated_at: now,
          })
          .eq("id", ca.id);
        if (error) throw error;
        changedControlAssessmentIds.add(ca.id);
      }
    }
  }

  const { data: updatedAssessment, error: updateError } = await supabaseAdmin
    .from("assessments")
    .update({
      scoping_answers_json: nextScopingAnswers,
      updated_at: now,
    })
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", assessment.status)
    .select(ASSESSMENT_COLUMNS)
    .maybeSingle();

  if (updateError) throw updateError;
  if (!updatedAssessment) throw statusChangedError();

  const normalized = normalizeAssessment(updatedAssessment as AssessmentRow);
  const editorAction: EditorAction =
    input.scoping_answers !== undefined ? "scoping" : "asset_scope";
  await recordEditor(assessment.id, actorUserId, editorAction);

  if (input.asset_ids !== undefined) {
    await reevaluateControlsForAssessment({ orgId, assessment: normalized });
  } else if (changedControlAssessmentIds.size > 0) {
    await reevaluateControlsForAssessment({
      orgId,
      assessment: normalized,
      targetControlAssessmentIds: changedControlAssessmentIds,
    });
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_SCOPING_UPDATED",
    before: { scoping_answers_json: assessment.scoping_answers_json },
    after: {
      scoping_answers_json: nextScopingAnswers,
      asset_ids: input.asset_ids,
    },
    ipAddress,
  });

  return normalized;
}

export async function updateControlAssessment(params: {
  orgId: string;
  assessmentId: string;
  controlId: string;
  actorUserId: string;
  role: OrgRole;
  audienceTag: AudienceTag | null;
  input: UpdateControlAssessmentInput;
  ipAddress?: string | null;
}): Promise<ControlAssessmentRow> {
  const assessment = await fetchAssessmentInOrg(params.orgId, params.assessmentId);
  assertAssessmentEditableForControlWrite(assessment);

  const { controlAssessment, control } = await fetchControlAssessmentPair(
    params.orgId,
    assessment.id,
    params.controlId
  );

  if (
    assessment.status === "revision_required" &&
    controlAssessment.auditor_review_status !== "revision_required"
  ) {
    throw new AppError(
      409,
      "CONTROL_LOCKED_IN_REVISION",
      "Only controls marked revision_required may be edited during revision_required"
    );
  }

  assertContributorAccess({
    role: params.role,
    audienceTag: params.audienceTag,
    userId: params.actorUserId,
    controlAssessment,
    control,
  });

  if (params.role === "contributor") {
    if (
      params.input.assigned_to !== undefined ||
      params.input.target_maturity !== undefined
    ) {
      throw new AppError(
        403,
        "INSUFFICIENT_ROLE",
        "Only org_admin or security_lead may change assigned_to or target_maturity"
      );
    }
  }

  const nextState: ControlAssessmentRow = {
    ...controlAssessment,
    is_applicable: params.input.is_applicable ?? controlAssessment.is_applicable,
    na_justification:
      params.input.na_justification !== undefined
        ? params.input.na_justification
        : controlAssessment.na_justification,
    target_maturity:
      params.input.target_maturity !== undefined
        ? params.input.target_maturity
        : controlAssessment.target_maturity,
    claimed_maturity:
      params.input.claimed_maturity !== undefined
        ? params.input.claimed_maturity
        : controlAssessment.claimed_maturity,
    contributor_note:
      params.input.contributor_note !== undefined
        ? params.input.contributor_note
        : controlAssessment.contributor_note,
    assigned_to:
      params.input.assigned_to !== undefined
        ? params.input.assigned_to
        : controlAssessment.assigned_to,
  };

  // Autosave re-sends the full answer, so only a different answer or an explicit confirm counts.
  const answerChanged =
    (params.input.claimed_maturity !== undefined &&
      params.input.claimed_maturity !== controlAssessment.claimed_maturity) ||
    (params.input.is_applicable !== undefined &&
      params.input.is_applicable !== controlAssessment.is_applicable);
  const stillUnconfirmed =
    controlAssessment.carried_over_unconfirmed &&
    !answerChanged &&
    params.input.confirm_carried_over !== true;

  await recordEditor(assessment.id, params.actorUserId, "control_edit");

  const { scanContexts } = await loadAssetScanContextsFromSnapshots(
    assessment.id,
    params.orgId
  );
  const evidenceMap = await loadLinkedEvidenceMap([controlAssessment.id]);

  const evaluated = evaluateSingleControl({
    control,
    controlAssessment: nextState,
    linkedEvidence: evidenceMap.get(controlAssessment.id) ?? [],
    scanContexts,
    periodStart: assessment.period_start,
    periodEnd: assessment.period_end,
    isDraft: assessment.status === "draft",
    baseLikelihood: params.input.inherent_likelihood ?? undefined,
  });

  const now = new Date().toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from("control_assessments")
    .update({
      is_applicable: nextState.is_applicable,
      na_justification: nextState.na_justification,
      target_maturity: nextState.target_maturity,
      claimed_maturity: nextState.claimed_maturity,
      contributor_note: nextState.contributor_note,
      assigned_to: nextState.assigned_to,
      carried_over_unconfirmed: stillUnconfirmed,
      effective_maturity: evaluated.effective_maturity,
      flags_json: evaluated.flags_json,
      inherent_impact: evaluated.inherent_impact,
      inherent_likelihood: evaluated.inherent_likelihood,
      inherent_score: evaluated.inherent_score,
      residual_score: evaluated.residual_score,
      last_edited_by: params.actorUserId,
      updated_at: now,
    })
    .eq("id", controlAssessment.id)
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .single();

  if (error || !updated) {
    throw error ?? new Error("Failed to update control assessment");
  }

  const normalized = normalizeControlAssessment(updated as ControlAssessmentRow);

  await writeAuditLog({
    organizationId: params.orgId,
    actorUserId: params.actorUserId,
    entityType: "control_assessment",
    entityId: controlAssessment.id,
    action: "CONTROL_ASSESSMENT_UPDATED",
    before: {
      is_applicable: controlAssessment.is_applicable,
      na_justification: controlAssessment.na_justification,
      target_maturity: controlAssessment.target_maturity,
      claimed_maturity: controlAssessment.claimed_maturity,
      contributor_note: controlAssessment.contributor_note,
      assigned_to: controlAssessment.assigned_to,
      carried_over_unconfirmed: controlAssessment.carried_over_unconfirmed,
    },
    after: {
      assessment_id: assessment.id,
      control_id: control.id,
      is_applicable: normalized.is_applicable,
      na_justification: normalized.na_justification,
      target_maturity: normalized.target_maturity,
      claimed_maturity: normalized.claimed_maturity,
      contributor_note: normalized.contributor_note,
      assigned_to: normalized.assigned_to,
      carried_over_unconfirmed: normalized.carried_over_unconfirmed,
    },
    ipAddress: params.ipAddress ?? null,
  });

  return normalized;
}

async function reevaluateSingleControlAssessment(params: {
  orgId: string;
  assessment: AssessmentRow;
  controlAssessment: ControlAssessmentRow;
  control: ControlRow;
  actorUserId: string;
}): Promise<ControlAssessmentRow> {
  const { scanContexts } = await loadAssetScanContextsFromSnapshots(
    params.assessment.id,
    params.orgId
  );
  const evidenceMap = await loadLinkedEvidenceMap([params.controlAssessment.id]);

  const evaluated = evaluateSingleControl({
    control: params.control,
    controlAssessment: params.controlAssessment,
    linkedEvidence: evidenceMap.get(params.controlAssessment.id) ?? [],
    scanContexts,
    periodStart: params.assessment.period_start,
    periodEnd: params.assessment.period_end,
    isDraft: params.assessment.status === "draft",
  });

  const now = new Date().toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from("control_assessments")
    .update({
      ...evaluated,
      last_edited_by: params.actorUserId,
      updated_at: now,
    })
    .eq("id", params.controlAssessment.id)
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .single();

  if (error || !updated) {
    throw error ?? new Error("Failed to update control assessment");
  }

  return normalizeControlAssessment(updated as ControlAssessmentRow);
}

export async function linkEvidenceToControl(params: {
  orgId: string;
  assessmentId: string;
  controlId: string;
  evidenceId: string;
  actorUserId: string;
  role: OrgRole;
  audienceTag: AudienceTag | null;
  ipAddress?: string | null;
}): Promise<ControlAssessmentRow> {
  const assessment = await fetchAssessmentInOrg(params.orgId, params.assessmentId);
  assertAssessmentEditableForControlWrite(assessment);

  const { controlAssessment, control } = await fetchControlAssessmentPair(
    params.orgId,
    assessment.id,
    params.controlId
  );

  if (
    assessment.status === "revision_required" &&
    controlAssessment.auditor_review_status !== "revision_required"
  ) {
    throw new AppError(
      409,
      "CONTROL_LOCKED_IN_REVISION",
      "Only controls marked revision_required may be edited during revision_required"
    );
  }

  assertContributorAccess({
    role: params.role,
    audienceTag: params.audienceTag,
    userId: params.actorUserId,
    controlAssessment,
    control,
  });

  const { data: evidenceRow, error: evError } = await supabaseAdmin
    .from("evidence_artifacts")
    .select("id, organization_id")
    .eq("id", params.evidenceId)
    .eq("organization_id", params.orgId)
    .maybeSingle();

  if (evError) throw evError;
  if (!evidenceRow) {
    throw new AppError(404, "EVIDENCE_NOT_FOUND", "Evidence artifact not found");
  }

  const { error: linkError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .upsert(
      {
        control_assessment_id: controlAssessment.id,
        evidence_id: params.evidenceId,
        linked_by: params.actorUserId,
        linked_at: new Date().toISOString(),
      },
      { onConflict: "control_assessment_id,evidence_id", ignoreDuplicates: true }
    );

  if (linkError) throw linkError;

  await recordEditor(assessment.id, params.actorUserId, "control_edit");

  const result = await reevaluateSingleControlAssessment({
    orgId: params.orgId,
    assessment,
    controlAssessment,
    control,
    actorUserId: params.actorUserId,
  });

  await writeAuditLog({
    organizationId: params.orgId,
    actorUserId: params.actorUserId,
    entityType: "control_assessment",
    entityId: controlAssessment.id,
    action: "CONTROL_EVIDENCE_LINKED",
    after: {
      assessment_id: assessment.id,
      control_id: control.id,
      evidence_id: params.evidenceId,
    },
    ipAddress: params.ipAddress ?? null,
  });

  return result;
}

export async function unlinkEvidenceFromControl(params: {
  orgId: string;
  assessmentId: string;
  controlId: string;
  evidenceId: string;
  actorUserId: string;
  role: OrgRole;
  audienceTag: AudienceTag | null;
  ipAddress?: string | null;
}): Promise<ControlAssessmentRow> {
  const assessment = await fetchAssessmentInOrg(params.orgId, params.assessmentId);
  assertAssessmentEditableForControlWrite(assessment);

  const { controlAssessment, control } = await fetchControlAssessmentPair(
    params.orgId,
    assessment.id,
    params.controlId
  );

  if (
    assessment.status === "revision_required" &&
    controlAssessment.auditor_review_status !== "revision_required"
  ) {
    throw new AppError(
      409,
      "CONTROL_LOCKED_IN_REVISION",
      "Only controls marked revision_required may be edited during revision_required"
    );
  }

  assertContributorAccess({
    role: params.role,
    audienceTag: params.audienceTag,
    userId: params.actorUserId,
    controlAssessment,
    control,
  });

  const { data: evidenceRow, error: evError } = await supabaseAdmin
    .from("evidence_artifacts")
    .select("id, organization_id")
    .eq("id", params.evidenceId)
    .eq("organization_id", params.orgId)
    .maybeSingle();

  if (evError) throw evError;
  if (!evidenceRow) {
    throw new AppError(404, "EVIDENCE_NOT_FOUND", "Evidence artifact not found");
  }

  const { error: deleteError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .delete()
    .eq("control_assessment_id", controlAssessment.id)
    .eq("evidence_id", params.evidenceId);

  if (deleteError) throw deleteError;

  await recordEditor(assessment.id, params.actorUserId, "control_edit");

  const result = await reevaluateSingleControlAssessment({
    orgId: params.orgId,
    assessment,
    controlAssessment,
    control,
    actorUserId: params.actorUserId,
  });

  await writeAuditLog({
    organizationId: params.orgId,
    actorUserId: params.actorUserId,
    entityType: "control_assessment",
    entityId: controlAssessment.id,
    action: "CONTROL_EVIDENCE_UNLINKED",
    before: {
      assessment_id: assessment.id,
      control_id: control.id,
      evidence_id: params.evidenceId,
    },
    ipAddress: params.ipAddress ?? null,
  });

  return result;
}

export async function submitAssessment(
  orgId: string,
  assessmentId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<{ assessment: AssessmentRow; droppedAssets: Array<{ id: string; name: string }> }> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);

  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Finalized assessments are immutable"
    );
  }
  if (assessment.status !== "draft" && assessment.status !== "revision_required") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      `Cannot submit assessment from status '${assessment.status}'`
    );
  }

  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", assessment.id)
    .eq("organization_id", orgId);

  if (caError) throw caError;
  const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
    normalizeControlAssessment
  );

  const missingApplicable: string[] = [];
  const missingNaJustification: string[] = [];
  const unconfirmedCarriedOver = controlAssessments
    .filter((ca) => ca.carried_over_unconfirmed)
    .map((ca) => ca.control_id);
  for (const ca of controlAssessments) {
    if (ca.is_applicable && ca.claimed_maturity === null) {
      missingApplicable.push(ca.control_id);
    } else if (!ca.is_applicable && (ca.na_justification ?? "").trim().length === 0) {
      missingNaJustification.push(ca.control_id);
    }
  }

  if (
    missingApplicable.length > 0 ||
    missingNaJustification.length > 0 ||
    unconfirmedCarriedOver.length > 0
  ) {
    throw new AppError(
      422,
      "INCOMPLETE_ASSESSMENT",
      "All applicable controls must have claimed_maturity, all N/A controls must have na_justification, and carried-over answers must be confirmed",
      {
        missing_claimed_maturity: missingApplicable,
        missing_na_justification: missingNaJustification,
        unconfirmed_carried_over: unconfirmedCarriedOver,
      }
    );
  }

  const frameworkBundle = await loadFrameworkControls(assessment.framework_id);
  let targetControlAssessmentIds: Set<string> | undefined;
  const droppedAssets: Array<{ id: string; name: string }> = [];

  if (assessment.status === "draft") {
    const { data: existingSnaps, error: snapErr } = await supabaseAdmin
      .from("assessment_asset_snapshots")
      .select("source_asset_id")
      .eq("assessment_id", assessment.id)
      .eq("organization_id", orgId);
    if (snapErr) throw snapErr;
    const snapAssetIds = ((existingSnaps ?? []) as Array<{ source_asset_id: string }>).map(
      (s) => s.source_asset_id
    );
    if (snapAssetIds.length > 0) {
      // An asset retired since scoping can no longer be audited; leave it out and say so.
      const { data: assetRows, error: assetErr } = await supabaseAdmin
        .from("organization_assets")
        .select("id, name, status")
        .eq("organization_id", orgId)
        .in("id", snapAssetIds);
      if (assetErr) throw assetErr;
      const stillActive = new Set<string>();
      const nameById = new Map<string, string>();
      for (const a of (assetRows ?? []) as Array<{ id: string; name: string; status: string }>) {
        nameById.set(a.id, a.name);
        if (a.status === "active") stillActive.add(a.id);
      }
      for (const id of snapAssetIds) {
        if (!stillActive.has(id)) droppedAssets.push({ id, name: nameById.get(id) ?? "" });
      }
      await syncAssetSnapshots(
        orgId,
        assessment.id,
        snapAssetIds.filter((id) => stillActive.has(id))
      );
    }
  } else {
    const unlocked = controlAssessments.filter(
      (ca) => ca.auditor_review_status === "revision_required"
    );
    targetControlAssessmentIds = new Set(unlocked.map((ca) => ca.id));
    const assetTypes = new Set<string>();
    for (const ca of unlocked) {
      const control = frameworkBundle.controlById.get(ca.control_id);
      if (!control) continue;
      for (const t of control.applicable_asset_types) {
        assetTypes.add(t);
      }
    }
    if (assetTypes.size > 0) {
      await refreshSnapshotScanRefs(orgId, assessment.id, assetTypes);
    }
  }

  const { allControlAssessments } = await reevaluateControlsForAssessment({
    orgId,
    assessment,
    targetControlAssessmentIds,
    isDraftOverride: false,
  });

  await persistDomainRollups(assessment.id, frameworkBundle, allControlAssessments);
  await recordEditor(assessment.id, actorUserId, "submit");

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await supabaseAdmin
    .from("assessments")
    .update({
      status: "submitted",
      submitted_by: actorUserId,
      submitted_at: now,
      updated_at: now,
    })
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", assessment.status)
    .select(ASSESSMENT_COLUMNS)
    .maybeSingle();

  if (updateError) throw updateError;
  if (!updated) throw statusChangedError();

  const result = normalizeAssessment(updated as AssessmentRow);

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_SUBMITTED",
    before: { status: assessment.status },
    after: {
      status: result.status,
      submitted_by: actorUserId,
      submitted_at: now,
      ...(droppedAssets.length > 0 ? { dropped_retired_assets: droppedAssets } : {}),
    },
    ipAddress,
  });

  return { assessment: result, droppedAssets };
}

export async function reviewAssessment(
  orgId: string,
  assessmentId: string,
  auditorUserId: string,
  input: ReviewAssessmentInput,
  ipAddress: string | null
): Promise<AssessmentRow> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);

  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Finalized assessments are immutable"
    );
  }
  if (assessment.status !== "submitted") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Assessment must be in submitted status to be reviewed"
    );
  }

  await assertAuditorNotEditor(assessment.id, auditorUserId);

  for (const item of input.control_reviews) {
    if (
      item.auditor_review_status === "revision_required" &&
      (item.auditor_comment ?? "").trim().length === 0
    ) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        "Controls marked revision_required require a non-empty auditor_comment",
        { control_id: item.control_id }
      );
    }

    if (
      item.auditor_override_maturity !== undefined &&
      item.auditor_override_maturity !== null &&
      (item.auditor_override_reason ?? "").trim().length < MIN_OVERRIDE_REASON_LEN
    ) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        `auditor_override_reason must be at least ${MIN_OVERRIDE_REASON_LEN} characters when overriding maturity`,
        { control_id: item.control_id }
      );
    }
  }

  const frameworkBundle = await loadFrameworkControls(assessment.framework_id);
  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", assessment.id)
    .eq("organization_id", orgId);

  if (caError) throw caError;
  const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
    normalizeControlAssessment
  );
  const caByControlId = new Map(controlAssessments.map((ca) => [ca.control_id, ca]));

  for (const item of input.control_reviews) {
    if (!caByControlId.has(item.control_id)) {
      throw new AppError(
        404,
        "CONTROL_ASSESSMENT_NOT_FOUND",
        `Control ${item.control_id} is not part of this assessment`
      );
    }
  }

  if (input.request_revision) {
    const incomingStatusByControlId = new Map(
      input.control_reviews.map((item) => [
        item.control_id,
        item.auditor_review_status,
      ])
    );
    const projectedRevisionCount = controlAssessments.filter((ca) => {
      const nextReviewStatus =
        incomingStatusByControlId.get(ca.control_id) ?? ca.auditor_review_status;
      return nextReviewStatus === "revision_required";
    }).length;
    if (projectedRevisionCount === 0) {
      throw new AppError(
        422,
        "VALIDATION_ERROR",
        "At least one control must be marked revision_required to request revision"
      );
    }
  }

  const { scanContexts } = await loadAssetScanContextsFromSnapshots(
    assessment.id,
    orgId
  );
  const reviewedCaIds = input.control_reviews.map(
    (item) => caByControlId.get(item.control_id)!.id
  );
  const evidenceMap = await loadLinkedEvidenceMap(reviewedCaIds);
  const now = new Date().toISOString();
  const updatedById = new Map<string, ControlAssessmentRow>();

  for (const item of input.control_reviews) {
    const existing = caByControlId.get(item.control_id)!;
    const control = frameworkBundle.controlById.get(item.control_id);
    if (!control) continue;

    const nextOverrideMaturity =
      item.auditor_override_maturity !== undefined
        ? item.auditor_override_maturity
        : existing.auditor_override_maturity;
    const nextOverrideReason =
      item.auditor_override_reason !== undefined
        ? item.auditor_override_reason
        : existing.auditor_override_reason;

    const nextCa: ControlAssessmentRow = {
      ...existing,
      auditor_review_status: item.auditor_review_status,
      auditor_comment:
        item.auditor_comment !== undefined
          ? item.auditor_comment
          : existing.auditor_comment,
      auditor_override_maturity: nextOverrideMaturity,
      auditor_override_reason: nextOverrideReason,
    };

    const evaluated = evaluateSingleControl({
      control,
      controlAssessment: nextCa,
      linkedEvidence: evidenceMap.get(existing.id) ?? [],
      scanContexts,
      periodStart: assessment.period_start,
      periodEnd: assessment.period_end,
      isDraft: false,
    });

    const { data: updatedCa, error: updateCaError } = await supabaseAdmin
      .from("control_assessments")
      .update({
        auditor_review_status: nextCa.auditor_review_status,
        auditor_comment: nextCa.auditor_comment,
        auditor_override_maturity: nextCa.auditor_override_maturity,
        auditor_override_reason: nextCa.auditor_override_reason,
        effective_maturity: evaluated.effective_maturity,
        flags_json: evaluated.flags_json,
        inherent_impact: evaluated.inherent_impact,
        inherent_likelihood: evaluated.inherent_likelihood,
        inherent_score: evaluated.inherent_score,
        residual_score: evaluated.residual_score,
        updated_at: now,
      })
      .eq("id", existing.id)
      .select(CONTROL_ASSESSMENT_COLUMNS)
      .single();

    if (updateCaError || !updatedCa) {
      throw updateCaError ?? new Error("Failed to update control review");
    }

    updatedById.set(
      existing.id,
      normalizeControlAssessment(updatedCa as ControlAssessmentRow)
    );
  }

  const allUpdated = controlAssessments.map((ca) => updatedById.get(ca.id) ?? ca);
  await persistDomainRollups(assessment.id, frameworkBundle, allUpdated);

  const nextStatus: AssessmentStatus = input.request_revision
    ? "revision_required"
    : assessment.status;

  const { data: updatedAssessment, error: updateError } = await supabaseAdmin
    .from("assessments")
    .update({
      status: nextStatus,
      updated_at: now,
    })
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", assessment.status)
    .select(ASSESSMENT_COLUMNS)
    .maybeSingle();

  if (updateError) throw updateError;
  if (!updatedAssessment) throw statusChangedError();

  const result = normalizeAssessment(updatedAssessment as AssessmentRow);

  await writeAuditLog({
    organizationId: orgId,
    actorUserId: auditorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_REVIEWED",
    before: { status: assessment.status },
    after: {
      status: result.status,
      request_revision: input.request_revision,
      reviewed_control_count: input.control_reviews.length,
    },
    ipAddress,
  });

  return result;
}

async function freezeSnapshotFindings(
  orgId: string,
  snapshots: AssetSnapshotRow[],
  scanById: Map<string, ScanRow>,
  openFindings: ScanFindingRow[]
): Promise<void> {
  const findingsByAssetId = new Map<string, ScanFindingRow[]>();
  for (const finding of openFindings) {
    const list = findingsByAssetId.get(finding.asset_id ?? "") ?? [];
    list.push(finding);
    findingsByAssetId.set(finding.asset_id ?? "", list);
  }
  for (const snapshot of snapshots) {
    const scan = snapshot.latest_scan_id ? scanById.get(snapshot.latest_scan_id) : undefined;
    const { error } = await supabaseAdmin
      .from("assessment_asset_snapshots")
      .update({
        snapshot_json: {
          ...snapshot.snapshot_json,
          open_findings: findingsByAssetId.get(snapshot.source_asset_id) ?? [],
          latest_scan_score: scan ? toNumber(scan.score) : null,
          latest_scan_at: scan?.scanned_at ?? null,
        },
      })
      .eq("id", snapshot.id)
      .eq("organization_id", orgId);
    if (error) throw error;
  }
}

export async function finalizeAssessment(
  orgId: string,
  assessmentId: string,
  auditorUserId: string,
  input: FinalizeAssessmentInput,
  ipAddress: string | null
): Promise<{ assessment: AssessmentRow; domains: CanonicalDomainResult[] }> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);

  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Assessment is already finalized"
    );
  }
  if (assessment.status !== "submitted") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Assessment must be in submitted status to be finalized"
    );
  }

  await assertAuditorNotEditor(assessment.id, auditorUserId);

  const frameworkBundle = await loadFrameworkControls(assessment.framework_id);
  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select(CONTROL_ASSESSMENT_COLUMNS)
    .eq("assessment_id", assessment.id)
    .eq("organization_id", orgId);

  if (caError) throw caError;
  const controlAssessments = ((caRows ?? []) as ControlAssessmentRow[]).map(
    normalizeControlAssessment
  );

  const { snapshots, scanById, scanContexts, openFindings } =
    await loadAssetScanContextsFromSnapshots(assessment.id, orgId);
  const evidenceMap = await loadLinkedEvidenceMap(
    controlAssessments.map((ca) => ca.id)
  );

  // Precondition 1: Zero controls in revision_required
  const openRevisions = controlAssessments.filter(
    (ca) => ca.auditor_review_status === "revision_required"
  );
  if (openRevisions.length > 0) {
    throw new AppError(
      409,
      "REVISION_CONTROLS_OPEN",
      "Cannot finalize while controls remain in revision_required",
      { control_ids: openRevisions.map((ca) => ca.control_id) }
    );
  }

  // Re-evaluate all controls so any re-scan resolutions or evidence updates are reflected
  const evaluatedResults = new Map<
    string,
    ReturnType<typeof evaluateSingleControl>
  >();
  for (const ca of controlAssessments) {
    const control = frameworkBundle.controlById.get(ca.control_id);
    if (!control) continue;
    evaluatedResults.set(
      ca.id,
      evaluateSingleControl({
        control,
        controlAssessment: ca,
        linkedEvidence: evidenceMap.get(ca.id) ?? [],
        scanContexts,
        periodStart: assessment.period_start,
        periodEnd: assessment.period_end,
        isDraft: false,
      })
    );
  }

  // Precondition 2: Every control with EVIDENCE_CONFLICT must be resolved by re-scan or explicitly handled
  const unresolvedConflicts: string[] = [];
  for (const ca of controlAssessments) {
    if (!ca.is_applicable) continue;
    const evaluated = evaluatedResults.get(ca.id);
    const flags = evaluated?.flags_json ?? ca.flags_json;
    if (!flags.includes("EVIDENCE_CONFLICT")) continue;

    const approvedCap = ca.auditor_review_status === "approved";
    const hasValidOverride =
      ca.auditor_override_maturity !== null &&
      (ca.auditor_override_reason ?? "").trim().length >= MIN_OVERRIDE_REASON_LEN;

    if (!approvedCap && !hasValidOverride) {
      unresolvedConflicts.push(ca.control_id);
    }
  }
  if (unresolvedConflicts.length > 0) {
    throw new AppError(
      409,
      "UNRESOLVED_EVIDENCE_CONFLICTS",
      "Controls with EVIDENCE_CONFLICT must be approved or overridden before finalization",
      { control_ids: unresolvedConflicts }
    );
  }

  // Precondition 3: Every linked evidence artifact backing a control with claimed_maturity >= 3 must be verified
  const unverifiedControlIds: string[] = [];
  for (const ca of controlAssessments) {
    if (!ca.is_applicable || ca.claimed_maturity === null || ca.claimed_maturity < 3) {
      continue;
    }
    const linked = evidenceMap.get(ca.id) ?? [];
    const hasUnverified = linked.some((e) => e.auditor_status !== "verified");
    if (hasUnverified) {
      unverifiedControlIds.push(ca.control_id);
    }
  }
  if (unverifiedControlIds.length > 0) {
    throw new AppError(
      409,
      "UNVERIFIED_EVIDENCE_PENDING",
      "All linked evidence backing controls with claimed_maturity >= 3 must be verified before finalization",
      { control_ids: unverifiedControlIds }
    );
  }

  // Precondition 4: Every control must have an explicit auditor decision before finalization
  const unreviewedControls = controlAssessments.filter(
    (ca) => ca.auditor_review_status === "pending"
  );
  if (unreviewedControls.length > 0) {
    throw new AppError(
      409,
      "UNREVIEWED_CONTROLS_PENDING",
      "Every control must be reviewed by an auditor before finalization",
      { control_ids: unreviewedControls.map((ca) => ca.control_id) }
    );
  }

  // Freeze evidence_snapshot_json & persist final evaluated fields
  const now = new Date().toISOString();
  const finalizedControls: ControlAssessmentRow[] = [];

  for (const ca of controlAssessments) {
    const linked = evidenceMap.get(ca.id) ?? [];
    const evaluated = evaluatedResults.get(ca.id);
    const snapshot = linked.map((e) => ({
      id: e.id,
      title: e.title,
      doc_type: e.doc_type,
      original_filename: e.original_filename,
      mime_type: e.mime_type,
      size_bytes: e.size_bytes,
      sha256_hash: e.sha256_hash,
      storage_path: e.storage_path,
      evidence_date: e.evidence_date,
      expires_at: e.expires_at,
      auditor_status: e.auditor_status,
      auditor_note: e.auditor_note,
      verified_by: e.verified_by,
      verified_at: e.verified_at,
      uploaded_by: e.uploaded_by,
      linked_by: e.linked_by,
      linked_at: e.linked_at,
    }));

    const updatePayload = {
      ...(evaluated ?? {}),
      evidence_snapshot_json: snapshot,
      updated_at: now,
    };

    const { data: updatedCa, error: updateCaError } = await supabaseAdmin
      .from("control_assessments")
      .update(updatePayload)
      .eq("id", ca.id)
      .select(CONTROL_ASSESSMENT_COLUMNS)
      .single();

    if (updateCaError || !updatedCa) {
      throw updateCaError ?? new Error("Failed to snapshot control assessment");
    }
    finalizedControls.push(
      normalizeControlAssessment(updatedCa as ControlAssessmentRow)
    );
  }

  const domainRollups = await persistDomainRollups(
    assessment.id,
    frameworkBundle,
    finalizedControls
  );
  const summary = aggregateAssessmentSummary(domainRollups);
  const rollupByDomainId = new Map(domainRollups.map((r) => [r.domainId, r]));
  const domains: CanonicalDomainResult[] = frameworkBundle.domains.map((domain) => {
    const r = rollupByDomainId.get(domain.id);
    return {
      domain_id: domain.id,
      domain_code: domain.code,
      domain_name: domain.name,
      sort_order: domain.sort_order,
      avg_claimed_maturity: r?.avgClaimedMaturity ?? null,
      avg_effective_maturity: r?.avgEffectiveMaturity ?? null,
      avg_target_maturity: r?.avgTargetMaturity ?? null,
      maturity_gap: r?.maturityGap ?? null,
      avg_residual_risk: r?.avgResidualRisk ?? null,
      open_conflicts_count: r?.openConflictsCount ?? 0,
      unverified_count: r?.unverifiedCount ?? 0,
    };
  });

  // Freeze findings and the summary before the status flips; both writes overwrite, so a retry is safe.
  await freezeSnapshotFindings(orgId, snapshots, scanById, openFindings);
  const executiveSummary = buildExecutiveSummary({
    riskTier: summary.overallRiskTier,
    overallMaturity: summary.overallMaturity,
    overallResidualRisk: summary.overallResidualRisk,
    domains: domains.map((d) => ({
      code: d.domain_code,
      name: d.domain_name,
      avgEffective: d.avg_effective_maturity,
      avgTarget: d.avg_target_maturity,
      gap: d.maturity_gap,
    })),
    openFindings: openFindings.map((f) => {
      const owner = snapshots.find((s) => s.source_asset_id === f.asset_id);
      return {
        severity: f.severity,
        title: f.title,
        assetName: String(owner?.snapshot_json?.name ?? "asset"),
      };
    }),
    overrideCount: finalizedControls.filter(controlHasOverride).length,
    conflictCount: finalizedControls.filter(controlHasConflict).length,
  });

  const { data: updatedAssessment, error: updateError } = await supabaseAdmin
    .from("assessments")
    .update({
      status: "finalized",
      executive_summary: executiveSummary,
      overall_maturity: summary.overallMaturity,
      overall_residual_risk: summary.overallResidualRisk,
      overall_risk_tier: summary.overallRiskTier,
      auditor_summary: input.auditor_summary,
      finalized_by: auditorUserId,
      finalized_at: now,
      updated_at: now,
    })
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", assessment.status)
    .select(ASSESSMENT_COLUMNS)
    .maybeSingle();

  if (updateError) throw updateError;
  if (!updatedAssessment) throw statusChangedError();

  const result = normalizeAssessment(updatedAssessment as AssessmentRow);

  await writeAuditLog({
    organizationId: orgId,
    actorUserId: auditorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_FINALIZED",
    before: { status: assessment.status },
    after: {
      status: result.status,
      overall_maturity: result.overall_maturity,
      overall_residual_risk: result.overall_residual_risk,
      overall_risk_tier: result.overall_risk_tier,
      auditor_summary: result.auditor_summary,
      finalized_by: auditorUserId,
      finalized_at: now,
    },
    ipAddress,
  });

  for (const hook of assessmentFinalizedHooks) {
    await hook(assessment.id, orgId);
  }

  return { assessment: result, domains };
}

export async function deleteAssessment(
  orgId: string,
  assessmentId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<void> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);
  if (assessment.status !== "draft") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Only draft assessments can be deleted"
    );
  }

  const { data: deleted, error: deleteError } = await supabaseAdmin
    .from("assessments")
    .delete()
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", "draft")
    .select("id")
    .maybeSingle();

  if (deleteError) throw deleteError;
  if (!deleted) throw statusChangedError();

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_DELETED",
    before: {
      title: assessment.title,
      period_start: assessment.period_start,
      period_end: assessment.period_end,
      status: assessment.status,
    },
    ipAddress,
  });
}

export async function withdrawAssessment(
  orgId: string,
  assessmentId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<AssessmentRow> {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);
  if (assessment.status === "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_LOCKED",
      "Finalized assessments are immutable"
    );
  }
  if (assessment.status !== "submitted") {
    throw new AppError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Only submitted assessments can be withdrawn"
    );
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await supabaseAdmin
    .from("assessments")
    .update({
      status: "draft",
      submitted_by: null,
      submitted_at: null,
      updated_at: now,
    })
    .eq("id", assessment.id)
    .eq("organization_id", orgId)
    .eq("status", "submitted")
    .select(ASSESSMENT_COLUMNS)
    .maybeSingle();

  if (updateError) throw updateError;
  if (!updated) throw statusChangedError();

  const normalized = normalizeAssessment(updated as AssessmentRow);

  const { error: resetError } = await supabaseAdmin
    .from("control_assessments")
    .update({
      auditor_review_status: "pending",
      auditor_comment: null,
      auditor_override_maturity: null,
      auditor_override_reason: null,
      updated_at: now,
    })
    .eq("assessment_id", assessment.id)
    .eq("organization_id", orgId);

  if (resetError) throw resetError;

  const { error: clearRollupsError } = await supabaseAdmin
    .from("assessment_domain_results")
    .delete()
    .eq("assessment_id", assessment.id);

  if (clearRollupsError) throw clearRollupsError;

  await reevaluateControlsForAssessment({
    orgId,
    assessment: normalized,
    isDraftOverride: true,
  });

  await recordEditor(assessment.id, actorUserId, "control_edit");

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "assessment",
    entityId: assessment.id,
    action: "ASSESSMENT_WITHDRAWN",
    before: {
      status: "submitted",
      submitted_by: assessment.submitted_by,
      submitted_at: assessment.submitted_at,
    },
    after: { status: "draft" },
    ipAddress,
  });

  return normalized;
}

export async function getAuditorQueue(userId: string) {
  const { data: membershipRows, error: memError } = await supabaseAdmin
    .from("organization_members")
    .select("organization_id, role")
    .eq("user_id", userId)
    .eq("role", "auditor");

  if (memError) throw memError;
  const orgIds = Array.from(
    new Set(
      ((membershipRows ?? []) as Array<{ organization_id: string }>).map(
        (m) => m.organization_id
      )
    )
  );
  if (orgIds.length === 0) {
    return [];
  }

  const { data: orgRows, error: orgError } = await supabaseAdmin
    .from("organizations")
    .select("id, name")
    .in("id", orgIds);
  if (orgError) throw orgError;
  const orgNameById = new Map(
    ((orgRows ?? []) as Array<{ id: string; name: string }>).map((o) => [
      o.id,
      o.name,
    ])
  );

  const { data: assessmentRows, error: asError } = await supabaseAdmin
    .from("assessments")
    .select(ASSESSMENT_COLUMNS)
    .in("organization_id", orgIds)
    .eq("status", "submitted");
  if (asError) throw asError;

  const submitted = ((assessmentRows ?? []) as AssessmentRow[]).map(
    normalizeAssessment
  );
  if (submitted.length === 0) {
    return [];
  }

  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select("assessment_id, is_applicable, flags_json")
    .in(
      "assessment_id",
      submitted.map((a) => a.id)
    );
  if (caError) throw caError;

  const countsByAssessmentId = new Map<
    string,
    { conflicts: number; unverified: number; stale: number }
  >();
  for (const row of (caRows ?? []) as Array<{
    assessment_id: string;
    is_applicable: boolean;
    flags_json: unknown;
  }>) {
    if (!row.is_applicable) continue;
    const flags = toFlagsArray(row.flags_json);
    const counts = countsByAssessmentId.get(row.assessment_id) ?? {
      conflicts: 0,
      unverified: 0,
      stale: 0,
    };
    if (flags.includes("EVIDENCE_CONFLICT")) counts.conflicts += 1;
    if (flags.includes("UNVERIFIED_CLAIM")) counts.unverified += 1;
    if (flags.includes("STALE_EVIDENCE")) counts.stale += 1;
    countsByAssessmentId.set(row.assessment_id, counts);
  }

  return submitted
    .map((assessment) => {
      const counts = countsByAssessmentId.get(assessment.id) ?? {
        conflicts: 0,
        unverified: 0,
        stale: 0,
      };
      return {
        ...assessment,
        organization_name: orgNameById.get(assessment.organization_id) ?? "",
        conflicts_count: counts.conflicts,
        unverified_count: counts.unverified,
        stale_count: counts.stale,
      };
    })
    .sort((a, b) => {
      const priorityDiff =
        b.conflicts_count +
        b.unverified_count -
        (a.conflicts_count + a.unverified_count);
      if (priorityDiff !== 0) return priorityDiff;
      return String(a.submitted_at ?? "").localeCompare(
        String(b.submitted_at ?? "")
      );
    });
}

// Re-evaluate non-finalized control assessments by id; the acting user is recorded as editor first so a failure cannot skip SoD.
async function reevaluateControlAssessmentsById(params: {
  orgId: string;
  controlAssessmentIds: string[];
  actorUserId?: string;
}): Promise<void> {
  if (params.controlAssessmentIds.length === 0) return;

  const { data: caRows, error: caError } = await supabaseAdmin
    .from("control_assessments")
    .select("id, assessment_id")
    .in("id", params.controlAssessmentIds)
    .eq("organization_id", params.orgId);

  if (caError) throw caError;
  const byAssessmentId = new Map<string, Set<string>>();
  for (const row of (caRows ?? []) as Array<{
    id: string;
    assessment_id: string;
  }>) {
    const set = byAssessmentId.get(row.assessment_id) ?? new Set<string>();
    set.add(row.id);
    byAssessmentId.set(row.assessment_id, set);
  }

  const assessmentIds = Array.from(byAssessmentId.keys());
  if (assessmentIds.length === 0) return;

  const { data: assessmentRows, error: asError } = await supabaseAdmin
    .from("assessments")
    .select(ASSESSMENT_COLUMNS)
    .in("id", assessmentIds)
    .eq("organization_id", params.orgId);

  if (asError) throw asError;
  for (const raw of (assessmentRows ?? []) as AssessmentRow[]) {
    const assessment = normalizeAssessment(raw);
    if (assessment.status === "finalized") continue;
    if (params.actorUserId) {
      await recordEditor(assessment.id, params.actorUserId, "control_edit");
    }
    const { allControlAssessments, frameworkBundle } =
      await reevaluateControlsForAssessment({
        orgId: params.orgId,
        assessment,
        targetControlAssessmentIds: byAssessmentId.get(assessment.id),
      });
    if (assessment.status !== "draft") {
      await persistDomainRollups(
        assessment.id,
        frameworkBundle,
        allControlAssessments
      );
    }
  }
}

// A scan changes what drafts that contain the asset know: point them at the newest scan and re-score computed fields only.
registerAssetScannedHook(async ({ organizationId, assetId }) => {
  const { data: snapshotRows, error: snapshotError } = await supabaseAdmin
    .from("assessment_asset_snapshots")
    .select("assessment_id")
    .eq("organization_id", organizationId)
    .eq("source_asset_id", assetId);
  if (snapshotError) throw snapshotError;
  const assessmentIds = [
    ...new Set(((snapshotRows ?? []) as Array<{ assessment_id: string }>).map((r) => r.assessment_id)),
  ];
  if (assessmentIds.length === 0) return;

  const { data: draftRows, error: draftError } = await supabaseAdmin
    .from("assessments")
    .select(ASSESSMENT_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("status", "draft")
    .in("id", assessmentIds);
  if (draftError) throw draftError;

  for (const raw of (draftRows ?? []) as AssessmentRow[]) {
    const draft = normalizeAssessment(raw);
    await refreshSnapshotScanRefs(organizationId, draft.id);
    await reevaluateControlsForAssessment({ orgId: organizationId, assessment: draft });
  }
});

// Re-evaluate linked non-finalized control assessments whenever evidence is verified or rejected.
registerEvidenceVerifiedHook(async ({ organizationId, evidenceId }) => {
  const { data: linkRows, error: linkError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .select("control_assessment_id")
    .eq("evidence_id", evidenceId);

  if (linkError) throw linkError;
  const controlAssessmentIds = Array.from(
    new Set(
      ((linkRows ?? []) as Array<{ control_assessment_id: string }>).map(
        (row) => row.control_assessment_id
      )
    )
  );
  await reevaluateControlAssessmentsById({
    orgId: organizationId,
    controlAssessmentIds,
  });
});

// Re-score controls that lost their evidence when it was deleted.
registerEvidenceDeletedHook(
  async ({ organizationId, actorUserId, controlAssessmentIds }) => {
    await reevaluateControlAssessmentsById({
      orgId: organizationId,
      controlAssessmentIds,
      actorUserId,
    });
  }
);
