import type { FindingSeverity } from "./scan.diff";

export type VerificationFlag = "UNVERIFIED_CLAIM" | "EVIDENCE_CONFLICT" | "STALE_EVIDENCE";

export interface LinkedEvidenceContext {
  id: string;
  expiresAt: string; // ISO date YYYY-MM-DD or timestamp
  auditorStatus: "pending" | "verified" | "rejected";
}

export interface AssetScanFindingContext {
  controlCode: string;
  severity: FindingSeverity;
  status: "open" | "resolved";
}

export interface AssetScanContext {
  assetId: string;
  assetType: string;
  hasUrl: boolean;
  isHighCIA: boolean;
  ciaImpactScore: number;
  latestScanAt: string | null;
  openFindings: AssetScanFindingContext[];
  // Control codes the latest scan really probed; unchecked controls cannot be passing.
  checkedControlCodes: string[];
}

export interface ControlRuleInput {
  controlCode: string;
  applicableAssetTypes: string[];
  isApplicable: boolean;
  claimedMaturity: number | null; // 1..5 or null
  linkedEvidence: LinkedEvidenceContext[];
  inScopeAssets: AssetScanContext[];
  periodStart: string;
  periodEnd: string;
  isDraft: boolean;
  auditorOverrideMaturity: number | null;
  auditorOverrideReason: string | null;
  now?: Date;
}

export interface RuleEvaluationResult {
  flags: VerificationFlag[];
  effectiveMaturity: number | null;
  overridden: boolean;
  passingLinkedScan: boolean;
}

const SCANNABLE_TYPES = new Set(["web_app", "api"]);
const DRAFT_FRESHNESS_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_OVERRIDE_REASON_LEN = 15;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function toDateOnly(value: string): string {
  if (ISO_DATE_ONLY.test(value)) {
    return value;
  }
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return value.slice(0, 10);
}

function hasOpenHighOrCriticalFinding(
  asset: AssetScanContext,
  controlCode: string
): boolean {
  return asset.openFindings.some(
    (finding) =>
      finding.status === "open" &&
      finding.controlCode === controlCode &&
      (finding.severity === "high" || finding.severity === "critical")
  );
}

export function isPassingLinkedScan(input: {
  applicableAssetTypes: string[];
  inScopeAssets: AssetScanContext[];
  controlCode: string;
  periodStart: string;
  isDraft: boolean;
  now?: Date;
}): boolean {
  const hasScannableType = input.applicableAssetTypes.some((t) =>
    SCANNABLE_TYPES.has(t)
  );
  if (!hasScannableType) {
    return false;
  }

  const matching = input.inScopeAssets.filter(
    (asset) =>
      asset.hasUrl &&
      input.applicableAssetTypes.includes(asset.assetType) &&
      SCANNABLE_TYPES.has(asset.assetType)
  );
  if (matching.length === 0) {
    return false;
  }

  const now = input.now ?? new Date();
  const cutoff = input.isDraft
    ? new Date(now.getTime() - DRAFT_FRESHNESS_MS)
    : new Date(input.periodStart);

  return matching.every(
    (asset) =>
      asset.latestScanAt !== null &&
      new Date(asset.latestScanAt) >= cutoff &&
      asset.checkedControlCodes.includes(input.controlCode) &&
      !hasOpenHighOrCriticalFinding(asset, input.controlCode)
  );
}

export function evaluateControlRules(
  input: ControlRuleInput
): RuleEvaluationResult {
  // R1: Not Applicable
  if (!input.isApplicable) {
    return {
      flags: [],
      effectiveMaturity: null,
      overridden: false,
      passingLinkedScan: false,
    };
  }

  const flags: VerificationFlag[] = [];
  const periodEndDate = toDateOnly(input.periodEnd);

  // R2: Stale Evidence (date-only comparison avoids timezone off-by-one)
  const hasStaleEvidence = input.linkedEvidence.some(
    (evidence) => toDateOnly(evidence.expiresAt) < periodEndDate
  );
  if (hasStaleEvidence) {
    flags.push("STALE_EVIDENCE");
  }

  const freshNonRejected = input.linkedEvidence.filter(
    (evidence) =>
      evidence.auditorStatus !== "rejected" &&
      toDateOnly(evidence.expiresAt) >= periodEndDate
  );

  const passingLinkedScan = isPassingLinkedScan({
    applicableAssetTypes: input.applicableAssetTypes,
    inScopeAssets: input.inScopeAssets,
    controlCode: input.controlCode,
    periodStart: input.periodStart,
    isDraft: input.isDraft,
    now: input.now,
  });

  if (input.claimedMaturity === null) {
    return {
      flags,
      effectiveMaturity: null,
      overridden: false,
      passingLinkedScan,
    };
  }

  let effective = input.claimedMaturity;

  // R3: Soft Evidence Gate
  if (
    input.claimedMaturity >= 3 &&
    freshNonRejected.length === 0 &&
    !passingLinkedScan
  ) {
    flags.push("UNVERIFIED_CLAIM");
    effective = Math.min(effective, 2.5);
  }

  // R4: Scan Contradiction on High-CIA assets
  const hasHighCiaConflict = input.inScopeAssets.some(
    (asset) =>
      asset.isHighCIA && hasOpenHighOrCriticalFinding(asset, input.controlCode)
  );
  if (input.claimedMaturity >= 4 && hasHighCiaConflict) {
    flags.push("EVIDENCE_CONFLICT");
    effective = Math.min(effective, 2.0);
  }

  // R5: Auditor Override (preserves flags for transparency)
  let overridden = false;
  if (
    input.auditorOverrideMaturity !== null &&
    (input.auditorOverrideReason ?? "").trim().length >= MIN_OVERRIDE_REASON_LEN
  ) {
    effective = input.auditorOverrideMaturity;
    overridden = true;
  }

  return {
    flags,
    effectiveMaturity: Number(effective.toFixed(2)),
    overridden,
    passingLinkedScan,
  };
}
