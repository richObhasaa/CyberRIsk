import type { FindingSeverity } from "./scan.diff";
import type { VerificationFlag } from "./rules.engine";

export type RiskTier = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface AssetImpactContext {
  assetType: string;
  ciaImpactScore: number;
}

export interface ControlRiskResult {
  inherentImpact: number;
  inherentLikelihood: number;
  inherentScore: number;
  controlEffectiveness: number | null;
  residualScore: number | null;
  riskTier: RiskTier | null;
}

export interface DomainControlInput {
  domainId: string;
  domainCode: string;
  isApplicable: boolean;
  weight: number;
  claimedMaturity: number | null;
  effectiveMaturity: number | null;
  targetMaturity: number;
  residualScore: number | null;
  flags: VerificationFlag[];
}

export interface DomainRollupResult {
  domainId: string;
  domainCode: string;
  avgClaimedMaturity: number | null;
  avgEffectiveMaturity: number | null;
  avgTargetMaturity: number | null;
  maturityGap: number | null;
  avgResidualRisk: number | null;
  openConflictsCount: number;
  unverifiedCount: number;
}

const SEVERITY_LIKELIHOOD_DELTA: Record<FindingSeverity, number> = {
  low: 0,
  medium: 0.5,
  high: 1.0,
  critical: 1.5,
};

const MAX_RISK_REDUCTION = 0.85;

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export function classifyRiskTier(score: number): RiskTier {
  if (score <= 5) return "LOW";
  if (score <= 10) return "MEDIUM";
  if (score <= 15) return "HIGH";
  return "CRITICAL";
}

export function calculateControlRisk(input: {
  applicableAssetTypes: string[];
  inScopeAssets: AssetImpactContext[];
  openFindingsForControl: Array<{ severity: FindingSeverity }>;
  baseLikelihood?: number;
  effectiveMaturity: number | null;
}): ControlRiskResult {
  const matchingAssets = input.inScopeAssets.filter((asset) =>
    input.applicableAssetTypes.includes(asset.assetType)
  );
  const impactPool =
    matchingAssets.length > 0 ? matchingAssets : input.inScopeAssets;
  const inherentImpact =
    impactPool.length > 0
      ? Math.max(...impactPool.map((asset) => asset.ciaImpactScore))
      : 3.0;

  const base = Math.min(5, Math.max(1, input.baseLikelihood ?? 3.0));
  let delta = 0;
  for (const finding of input.openFindingsForControl) {
    const bump = SEVERITY_LIKELIHOOD_DELTA[finding.severity];
    if (bump > delta) {
      delta = bump;
    }
  }
  const inherentLikelihood = round2(Math.min(5, base + delta));
  const inherentScore = round2(inherentLikelihood * inherentImpact);

  if (input.effectiveMaturity === null) {
    return {
      inherentImpact,
      inherentLikelihood,
      inherentScore,
      controlEffectiveness: null,
      residualScore: null,
      riskTier: null,
    };
  }

  const controlEffectiveness = Number((input.effectiveMaturity / 5).toFixed(4));
  const residualScore = round2(
    inherentScore * (1 - controlEffectiveness * MAX_RISK_REDUCTION)
  );
  const riskTier = classifyRiskTier(residualScore);

  return {
    inherentImpact,
    inherentLikelihood,
    inherentScore,
    controlEffectiveness,
    residualScore,
    riskTier,
  };
}

function weightedAverage(
  controls: DomainControlInput[],
  getValue: (control: DomainControlInput) => number | null
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;

  for (const control of controls) {
    const value = getValue(control);
    if (value === null || control.weight <= 0) {
      continue;
    }
    weightedSum += value * control.weight;
    totalWeight += control.weight;
  }

  if (totalWeight === 0) {
    return null;
  }

  return round2(weightedSum / totalWeight);
}

function simpleAverage(values: Array<number | null>): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value !== null) {
      sum += value;
      count += 1;
    }
  }
  if (count === 0) {
    return null;
  }
  return round2(sum / count);
}

export function aggregateDomainResults(
  controls: DomainControlInput[]
): DomainRollupResult[] {
  const byDomain = new Map<
    string,
    { domainCode: string; controls: DomainControlInput[] }
  >();

  for (const control of controls) {
    let entry = byDomain.get(control.domainId);
    if (!entry) {
      entry = { domainCode: control.domainCode, controls: [] };
      byDomain.set(control.domainId, entry);
    }
    if (control.isApplicable) {
      entry.controls.push(control);
    }
  }

  const results: DomainRollupResult[] = [];
  for (const [domainId, entry] of byDomain) {
    const applicable = entry.controls;
    const avgClaimedMaturity = weightedAverage(
      applicable,
      (c) => c.claimedMaturity
    );
    const avgEffectiveMaturity = weightedAverage(
      applicable,
      (c) => c.effectiveMaturity
    );
    const avgTargetMaturity = weightedAverage(
      applicable,
      (c) => c.targetMaturity
    );
    const maturityGap =
      avgTargetMaturity !== null && avgEffectiveMaturity !== null
        ? Math.max(0, round2(avgTargetMaturity - avgEffectiveMaturity))
        : null;
    const avgResidualRisk = simpleAverage(
      applicable.map((c) => c.residualScore)
    );
    const openConflictsCount = applicable.filter((c) =>
      c.flags.includes("EVIDENCE_CONFLICT")
    ).length;
    const unverifiedCount = applicable.filter((c) =>
      c.flags.includes("UNVERIFIED_CLAIM")
    ).length;

    results.push({
      domainId,
      domainCode: entry.domainCode,
      avgClaimedMaturity,
      avgEffectiveMaturity,
      avgTargetMaturity,
      maturityGap,
      avgResidualRisk,
      openConflictsCount,
      unverifiedCount,
    });
  }

  return results;
}

export function aggregateAssessmentSummary(domains: DomainRollupResult[]): {
  overallMaturity: number | null;
  overallResidualRisk: number | null;
  overallRiskTier: RiskTier | null;
} {
  const overallMaturity = simpleAverage(
    domains.map((d) => d.avgEffectiveMaturity)
  );
  const overallResidualRisk = simpleAverage(
    domains.map((d) => d.avgResidualRisk)
  );
  const overallRiskTier =
    overallResidualRisk === null ? null : classifyRiskTier(overallResidualRisk);

  return {
    overallMaturity,
    overallResidualRisk,
    overallRiskTier,
  };
}
