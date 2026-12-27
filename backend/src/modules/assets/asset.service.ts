import { selectAllPages } from "../../db/paginate";
import { supabaseAdmin } from "../../db/supabase";
import {
  computeScanDiff,
  type DiffableFinding,
  type FindingSeverity,
  type ScanDiffResult,
} from "../../engine/scan.diff";
import { AppError } from "../../middleware/errorHandler";
import { writeAuditLog } from "../audit-log/auditLog.service";
import { isScanConclusiveForFinding } from "../scanner/conclusive";
import { isSameScanTarget } from "../scanner/targetHost";
import { FINDING_CONTROL_MAP } from "../scanner/controlMap";
import {
  runPassiveScan,
  type ScanExecutionResult,
  type ScanProfile,
} from "../scanner/scanner.service";
import { STANDARD_WEB_PORTS } from "../scanner/ssrfGuard";
import type { CreateAssetInput, UpdateAssetInput } from "./asset.schemas";

export type CiaLevel = "low" | "medium" | "high";
export type AssetStatus = "active" | "retired";

const ID_CHUNK = 50;
const LATEST_SCAN_BATCH = 10;

const CIA_SCORE_MAP: Record<CiaLevel, number> = {
  low: 1,
  medium: 3,
  high: 5,
};

export interface AssetRow {
  id: string;
  organization_id: string;
  name: string;
  asset_type: string;
  url: string | null;
  hostname: string | null;
  owner: string | null;
  location: string | null;
  environment: string;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
  cia_impact_score: number;
  status: AssetStatus;
  created_at: string;
  updated_at: string;
}

export interface ScanRow {
  id: string;
  organization_id: string;
  asset_id: string | null;
  scan_profile: ScanProfile;
  target_url: string;
  resolved_ip: string | null;
  score: number;
  summary_counts_json: Record<FindingSeverity, number>;
  observations_json: Record<string, unknown>;
  diff_from_scan_id: string | null;
  diff_json: ScanDiffResult | null;
  triggered_by: string;
  scanned_at: string;
}

export interface FindingRow {
  id: string;
  scan_id: string;
  organization_id: string;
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

const ASSET_COLUMNS =
  "id, organization_id, name, asset_type, url, hostname, owner, location, environment, confidentiality, integrity, availability, cia_impact_score, status, created_at, updated_at";

const SCAN_COLUMNS =
  "id, organization_id, asset_id, scan_profile, target_url, resolved_ip, score, summary_counts_json, observations_json, diff_from_scan_id, diff_json, triggered_by, scanned_at";

const FINDING_COLUMNS =
  "id, scan_id, organization_id, asset_id, control_code, finding_type, severity, title, description, remediation_hint, evidence_detail_json, status";

export function calculateAssetImpact(
  c: CiaLevel,
  i: CiaLevel,
  a: CiaLevel
): { ciaImpactScore: number; isHighCIA: boolean } {
  const cVal = CIA_SCORE_MAP[c];
  const iVal = CIA_SCORE_MAP[i];
  const aVal = CIA_SCORE_MAP[a];
  const peak = Math.max(cVal, iVal, aVal);
  const avg = (cVal + iVal + aVal) / 3;
  return {
    ciaImpactScore: Number((peak * 0.6 + avg * 0.4).toFixed(2)),
    isHighCIA: c === "high" || i === "high" || a === "high",
  };
}

function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.+$/, "");
}

export function isHostnameVerified(
  hostname: string,
  verifiedDomains: string[]
): boolean {
  const host = normalizeHost(hostname);
  if (!host) {
    return false;
  }
  return verifiedDomains.some((raw) => {
    const domain = normalizeHost(raw);
    return domain.length > 0 && (host === domain || host.endsWith(`.${domain}`));
  });
}

export function extractHostname(
  url?: string | null,
  hostname?: string | null
): string | null {
  if (hostname && hostname.trim().length > 0) {
    return normalizeHost(hostname);
  }
  if (url && url.trim().length > 0) {
    try {
      const parsed = new URL(url.trim());
      const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
      return host.startsWith("[") && host.endsWith("]")
        ? host.slice(1, -1)
        : host;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getVerifiedDomains(orgId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("organization_domains")
    .select("domain")
    .eq("organization_id", orgId)
    .not("verified_at", "is", null);

  if (error) {
    throw error;
  }

  return ((data ?? []) as Array<{ domain: string }>).map((row) => row.domain);
}

export async function fetchAssetInOrg(orgId: string, assetId: string): Promise<AssetRow> {
  const { data, error } = await supabaseAdmin
    .from("organization_assets")
    .select(ASSET_COLUMNS)
    .eq("id", assetId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    throw new AppError(404, "ASSET_NOT_FOUND", "Asset not found");
  }

  return data as AssetRow;
}

export async function persistScanResult(params: {
  organizationId: string;
  assetId: string | null;
  triggeredBy: string;
  result: ScanExecutionResult;
  diff?: ScanDiffResult | null;
}): Promise<{ scan: ScanRow; findings: FindingRow[] }> {
  const { organizationId, assetId, triggeredBy, result, diff = null } = params;

  const { data: scanData, error: scanError } = await supabaseAdmin
    .from("asset_scans")
    .insert({
      organization_id: organizationId,
      asset_id: assetId,
      scan_profile: result.scanProfile,
      target_url: result.targetUrl,
      resolved_ip: result.resolvedIp,
      score: result.score,
      summary_counts_json: result.summaryCounts,
      observations_json: result.observations,
      diff_from_scan_id: diff?.diffFromScanId ?? null,
      diff_json: diff,
      triggered_by: triggeredBy,
      scanned_at: result.scannedAt,
    })
    .select(SCAN_COLUMNS)
    .single();

  if (scanError || !scanData) {
    throw scanError ?? new Error("Failed to persist scan");
  }
  const savedScanId = (scanData as ScanRow).id;

  const scan = scanData as ScanRow;
  let findings: FindingRow[] = [];

  if (result.findings.length > 0) {
    const findingRows = result.findings.map((finding) => ({
      scan_id: scan.id,
      organization_id: organizationId,
      asset_id: assetId,
      control_code: finding.controlCode,
      finding_type: finding.findingType,
      severity: finding.severity,
      title: finding.title,
      description: finding.description,
      remediation_hint: finding.remediationHint,
      evidence_detail_json: finding.evidenceDetail,
      status: "open" as const,
    }));

    const { data: insertedFindings, error: findingsError } = await supabaseAdmin
      .from("asset_scan_findings")
      .insert(findingRows)
      .select(FINDING_COLUMNS);

    if (findingsError) {
      // A scan without its findings would read as a clean scan, so it must not stay behind.
      await supabaseAdmin
        .from("asset_scans")
        .delete()
        .eq("id", savedScanId)
        .eq("organization_id", organizationId);
      throw findingsError;
    }

    findings = (insertedFindings ?? []) as FindingRow[];
  }

  return { scan, findings };
}

// One newest-scan row per asset; a single select over all scans would stop at the 1000-row cap.
export async function fetchLatestScanPerAsset<T>(
  orgId: string,
  assetIds: string[],
  columns: string
): Promise<Map<string, T>> {
  const latestByAsset = new Map<string, T>();
  for (let i = 0; i < assetIds.length; i += LATEST_SCAN_BATCH) {
    await Promise.all(
      assetIds.slice(i, i + LATEST_SCAN_BATCH).map(async (assetId) => {
        const { data, error } = await supabaseAdmin
          .from("asset_scans")
          .select(columns)
          .eq("organization_id", orgId)
          .eq("asset_id", assetId)
          .order("scanned_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        if (data) latestByAsset.set(assetId, data as T);
      })
    );
  }
  return latestByAsset;
}

export async function listAssets(orgId: string, status?: AssetStatus) {
  let query = supabaseAdmin
    .from("organization_assets")
    .select(ASSET_COLUMNS)
    .eq("organization_id", orgId);

  if (status) {
    query = query.eq("status", status);
  }

  const { data: assetRows, error } = await query.order("created_at", {
    ascending: false,
  });

  if (error) {
    throw error;
  }

  const assets = (assetRows ?? []) as AssetRow[];
  if (assets.length === 0) {
    return [];
  }

  const verifiedDomains = await getVerifiedDomains(orgId);
  const assetIds = assets.map((a) => a.id);

  const latestScanByAsset = await fetchLatestScanPerAsset<Record<string, unknown>>(
    orgId,
    assetIds,
    "id, asset_id, scan_profile, target_url, score, summary_counts_json, diff_from_scan_id, diff_json, scanned_at"
  );

  return assets.map((asset) => {
    const host = asset.url
      ? extractHostname(asset.url, null)
      : extractHostname(null, asset.hostname);
    return {
      ...asset,
      latest_scan: latestScanByAsset.get(asset.id) ?? null,
      domain_verified: host ? isHostnameVerified(host, verifiedDomains) : false,
    };
  });
}

export async function createAsset(
  orgId: string,
  actorUserId: string,
  input: CreateAssetInput,
  ipAddress: string | null
): Promise<AssetRow> {
  const hostname = extractHostname(input.url ?? null, input.hostname ?? null);
  const { ciaImpactScore } = calculateAssetImpact(
    input.confidentiality,
    input.integrity,
    input.availability
  );
  const now = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("organization_assets")
    .insert({
      organization_id: orgId,
      name: input.name,
      asset_type: input.asset_type,
      url: input.url ?? null,
      hostname,
      owner: input.owner ?? null,
      location: input.location ?? null,
      environment: input.environment ?? "prod",
      confidentiality: input.confidentiality,
      integrity: input.integrity,
      availability: input.availability,
      cia_impact_score: ciaImpactScore,
      status: "active",
      updated_at: now,
    })
    .select(ASSET_COLUMNS)
    .single();

  if (error || !data) {
    throw error ?? new Error("Failed to create asset");
  }

  const asset = data as AssetRow;

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_asset",
    entityId: asset.id,
    action: "ASSET_CREATED",
    after: {
      name: asset.name,
      asset_type: asset.asset_type,
      url: asset.url,
      hostname: asset.hostname,
      cia_impact_score: asset.cia_impact_score,
      status: asset.status,
    },
    ipAddress,
  });

  return asset;
}

export async function updateAsset(
  orgId: string,
  assetId: string,
  actorUserId: string,
  input: UpdateAssetInput,
  ipAddress: string | null
): Promise<AssetRow> {
  const existing = await fetchAssetInOrg(orgId, assetId);

  if (existing.status === "retired") {
    throw new AppError(409, "ASSET_RETIRED", "Retired assets cannot be modified");
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (input.name !== undefined) patch.name = input.name;
  if (input.asset_type !== undefined) patch.asset_type = input.asset_type;
  if (input.url !== undefined) patch.url = input.url;
  if (input.hostname !== undefined) {
    patch.hostname = input.hostname ? normalizeHost(input.hostname) : null;
  } else if (input.url !== undefined && input.url !== null && !existing.hostname) {
    patch.hostname = extractHostname(input.url, null);
  }
  if (input.owner !== undefined) patch.owner = input.owner;
  if (input.location !== undefined) patch.location = input.location;
  if (input.environment !== undefined) patch.environment = input.environment;

  const nextC = input.confidentiality ?? existing.confidentiality;
  const nextI = input.integrity ?? existing.integrity;
  const nextA = input.availability ?? existing.availability;
  const ciaChanged =
    input.confidentiality !== undefined ||
    input.integrity !== undefined ||
    input.availability !== undefined;

  if (ciaChanged) {
    patch.confidentiality = nextC;
    patch.integrity = nextI;
    patch.availability = nextA;
    patch.cia_impact_score = calculateAssetImpact(nextC, nextI, nextA).ciaImpactScore;
  }

  const { data, error } = await supabaseAdmin
    .from("organization_assets")
    .update(patch)
    .eq("id", assetId)
    .eq("organization_id", orgId)
    .select(ASSET_COLUMNS)
    .single();

  if (error || !data) {
    throw error ?? new Error("Failed to update asset");
  }

  const updated = data as AssetRow;

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_asset",
    entityId: updated.id,
    action: "ASSET_UPDATED",
    before: existing,
    after: updated,
    ipAddress,
  });

  return updated;
}

export async function retireAsset(
  orgId: string,
  assetId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<AssetRow> {
  const existing = await fetchAssetInOrg(orgId, assetId);

  const { data, error } = await supabaseAdmin
    .from("organization_assets")
    .update({
      status: "retired",
      updated_at: new Date().toISOString(),
    })
    .eq("id", assetId)
    .eq("organization_id", orgId)
    .select(ASSET_COLUMNS)
    .single();

  if (error || !data) {
    throw error ?? new Error("Failed to retire asset");
  }

  const updated = data as AssetRow;

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_asset",
    entityId: updated.id,
    action: "ASSET_RETIRED",
    before: { status: existing.status },
    after: { status: updated.status },
    ipAddress,
  });

  return updated;
}

export async function listAssetScans(orgId: string, assetId: string): Promise<ScanRow[]> {
  // Confirm asset exists in org; intentionally allowed even when status === "retired".
  await fetchAssetInOrg(orgId, assetId);

  const { data, error } = await supabaseAdmin
    .from("asset_scans")
    .select(SCAN_COLUMNS)
    .eq("organization_id", orgId)
    .eq("asset_id", assetId)
    .order("scanned_at", { ascending: false });

  if (error) {
    throw error;
  }

  return (data ?? []) as ScanRow[];
}

export interface AssetScannedEvent {
  organizationId: string;
  assetId: string;
}

export type AssetScannedHook = (event: AssetScannedEvent) => Promise<void> | void;

const assetScannedHooks: AssetScannedHook[] = [];

export function registerAssetScannedHook(fn: AssetScannedHook): () => void {
  assetScannedHooks.push(fn);
  return () => {
    const idx = assetScannedHooks.indexOf(fn);
    if (idx >= 0) assetScannedHooks.splice(idx, 1);
  };
}

// The scan is already saved, so a failing hook is logged and never fails the request.
export async function notifyAssetScanned(event: AssetScannedEvent): Promise<void> {
  for (const hook of assetScannedHooks) {
    try {
      await hook(event);
    } catch (err) {
      console.error("[Assetra] asset scanned hook failed", event.assetId, err);
    }
  }
}

// A scan of one address cannot clear findings that an earlier scan recorded for another address.
async function resolveFindingsOfSameTarget(params: {
  orgId: string;
  assetId: string;
  newScanId: string;
  targetUrl: string;
  types: string[];
}): Promise<void> {
  const open = await selectAllPages<{ id: string; scan_id: string }>((from, to) =>
    supabaseAdmin
      .from("asset_scan_findings")
      .select("id, scan_id")
      .eq("organization_id", params.orgId)
      .eq("asset_id", params.assetId)
      .eq("status", "open")
      .neq("scan_id", params.newScanId)
      .in("finding_type", params.types)
      .order("id")
      .range(from, to)
  );
  if (open.length === 0) return;

  const scanIds = [...new Set(open.map((f) => f.scan_id))];
  const sameTargetScanIds = new Set<string>();
  for (let i = 0; i < scanIds.length; i += ID_CHUNK) {
    const { data, error } = await supabaseAdmin
      .from("asset_scans")
      .select("id, target_url")
      .eq("organization_id", params.orgId)
      .in("id", scanIds.slice(i, i + ID_CHUNK));
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ id: string; target_url: string | null }>) {
      if (isSameScanTarget(row.target_url, params.targetUrl)) sameTargetScanIds.add(row.id);
    }
  }

  const resolvableIds = open.filter((f) => sameTargetScanIds.has(f.scan_id)).map((f) => f.id);
  for (let i = 0; i < resolvableIds.length; i += ID_CHUNK) {
    const { error } = await supabaseAdmin
      .from("asset_scan_findings")
      .update({ status: "resolved" })
      .eq("organization_id", params.orgId)
      .in("id", resolvableIds.slice(i, i + ID_CHUNK));
    if (error) throw error;
  }
}

export async function scanAsset(
  orgId: string,
  assetId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<{
  domainVerified: boolean;
  scan: ScanRow;
  findings: FindingRow[];
  diff: ScanDiffResult;
}> {
  const asset = await fetchAssetInOrg(orgId, assetId);

  if (asset.status === "retired") {
    throw new AppError(409, "ASSET_RETIRED", "Retired assets cannot be scanned");
  }

  if (!asset.url) {
    throw new AppError(
      400,
      "ASSET_URL_REQUIRED",
      "Asset must have a URL before running a scan"
    );
  }

  // Never trust user-supplied asset.hostname for the port-scan authorization gate.
  const hostname = extractHostname(asset.url, null);
  const verifiedDomains = await getVerifiedDomains(orgId);
  const domainVerified = hostname
    ? isHostnameVerified(hostname, verifiedDomains)
    : false;
  const profile: ScanProfile = domainVerified
    ? "passive_plus_ports"
    : "passive_only";

  const result = await runPassiveScan({
    targetUrl: asset.url,
    profile,
    ...(domainVerified ? {} : { allowedPorts: STANDARD_WEB_PORTS }),
  });

  // Fetch prior latest scan and its findings to compute diff.
  const { data: priorScanRow, error: priorScanError } = await supabaseAdmin
    .from("asset_scans")
    .select("id, score")
    .eq("organization_id", orgId)
    .eq("asset_id", assetId)
    .order("scanned_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (priorScanError) {
    throw priorScanError;
  }

  let previousForDiff: { id: string; score: number; findings: DiffableFinding[] } | null =
    null;

  if (priorScanRow) {
    const { data: priorFindingsRows, error: priorFindingsError } = await supabaseAdmin
      .from("asset_scan_findings")
      .select("finding_type, control_code, severity, title")
      .eq("scan_id", priorScanRow.id)
      .eq("organization_id", orgId);

    if (priorFindingsError) {
      throw priorFindingsError;
    }

    previousForDiff = {
      id: priorScanRow.id,
      score: priorScanRow.score,
      findings: ((priorFindingsRows ?? []) as Array<{
        finding_type: string;
        control_code: string;
        severity: FindingSeverity;
        title: string;
      }>).map((row) => ({
        findingType: row.finding_type,
        controlCode: row.control_code,
        severity: row.severity,
        title: row.title,
      })),
    };
  }

  const currentDiffable: DiffableFinding[] = result.findings.map((finding) => ({
    findingType: finding.findingType,
    controlCode: finding.controlCode,
    severity: finding.severity,
    title: finding.title,
  }));

  const isConclusive = (findingType: string) =>
    isScanConclusiveForFinding(findingType, result.observations, profile);

  const rawDiff = computeScanDiff(
    { score: result.score, findings: currentDiffable },
    previousForDiff
  );
  const diff: ScanDiffResult = {
    ...rawDiff,
    resolvedFindings: rawDiff.resolvedFindings.filter((f) => isConclusive(f.findingType)),
  };

  const { scan, findings } = await persistScanResult({
    organizationId: orgId,
    assetId,
    triggeredBy: actorUserId,
    result,
    diff,
  });

  // Only resolve prior open findings AFTER the new scan and findings persist cleanly.
  const currentFindingTypes = new Set(currentDiffable.map((f) => f.findingType));
  const resolvableTypes = Object.keys(FINDING_CONTROL_MAP).filter(
    (type) => !currentFindingTypes.has(type) && isConclusive(type)
  );

  if (resolvableTypes.length > 0) {
    await resolveFindingsOfSameTarget({
      orgId,
      assetId,
      newScanId: scan.id,
      targetUrl: scan.target_url,
      types: resolvableTypes,
    });
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "asset_scan",
    entityId: scan.id,
    action: "ASSET_SCANNED",
    after: {
      asset_id: assetId,
      scan_profile: scan.scan_profile,
      domain_verified: domainVerified,
      score: scan.score,
      diff_from_scan_id: diff.diffFromScanId,
      findings_count: findings.length,
    },
    ipAddress,
  });

  await notifyAssetScanned({ organizationId: orgId, assetId });

  return { domainVerified, scan, findings, diff };
}
