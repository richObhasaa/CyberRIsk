# M3 Task 1 Brief — Pure Deterministic Verification Rules (`rules.engine.ts`) & SP 800-30 Risk Engine (`risk.engine.ts`)

## Global Constraints
- **Pure Zero-I/O TypeScript:** `rules.engine.ts` and `risk.engine.ts` MUST NOT perform any DB, HTTP, filesystem, or LLM calls.
- **No Auto-Commit / No Auto-Docker / No Subagents.**

## Files to Create
- `backend/src/engine/rules.engine.ts`
- `backend/src/engine/risk.engine.ts`
- `backend/tests/m3/engine.test.ts`

## Exact Interfaces & Formulas

1. `backend/src/engine/rules.engine.ts`:
   ```ts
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
   ```
   - `export function isPassingLinkedScan(input: { applicableAssetTypes: string[]; inScopeAssets: AssetScanContext[]; controlCode: string; periodStart: string; isDraft: boolean; now?: Date }): boolean`:
     - Scannable types are `new Set(["web_app", "api"])`.
     - Must have at least one scannable type in `applicableAssetTypes`.
     - Filter `matching = inScopeAssets.filter(a => a.hasUrl && applicableAssetTypes.includes(a.assetType) && SCANNABLE_TYPES.has(a.assetType))`.
     - If `matching.length === 0` → `false`.
     - Freshness cutoff: `isDraft ? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) : new Date(periodStart)`.
     - Returns `true` iff **every** asset in `matching` has `latestScanAt !== null && new Date(latestScanAt) >= cutoff` AND zero findings in `openFindings` with `status === "open" && controlCode === input.controlCode && (severity === "high" || severity === "critical")`.
   - `export function evaluateControlRules(input: ControlRuleInput): RuleEvaluationResult`:
     - **R1 (Not Applicable):** If `!input.isApplicable` → `{ flags: [], effectiveMaturity: null, overridden: false, passingLinkedScan: false }`.
     - If `input.claimedMaturity === null` → evaluate stale evidence only (`R2`), return `{ flags, effectiveMaturity: null, overridden: false, passingLinkedScan }`.
     - **R2 (Stale Evidence):** Compare date strings / timestamps cleanly (`expiresAt < periodEnd`, comparing date-only `YYYY-MM-DD` cleanly so timezone offsets never cause off-by-one bugs!). If any linked evidence has `expiresAt < periodEnd`, add `"STALE_EVIDENCE"`. Fresh non-rejected evidence = `linkedEvidence.filter(e => e.auditorStatus !== "rejected" && expiresAt >= periodEnd)`.
     - Start with `let effective = input.claimedMaturity;`.
     - **R3 (Soft Evidence Gate — `UNVERIFIED_CLAIM`):** Compute `passingLinkedScan`. If `input.claimedMaturity >= 3 && freshNonRejected.length === 0 && !passingLinkedScan`: add `"UNVERIFIED_CLAIM"`, set `effective = Math.min(effective, 2.5)`.
     - **R4 (Scan Contradiction — `EVIDENCE_CONFLICT`):** Check if any asset in `inScopeAssets` has `asset.isHighCIA && asset.openFindings.some(f => f.status === "open" && f.controlCode === input.controlCode && (f.severity === "high" || f.severity === "critical"))`. If `input.claimedMaturity >= 4` AND that high-CIA conflict exists: add `"EVIDENCE_CONFLICT"`, set `effective = Math.min(effective, 2.0)`.
     - **R5 (Auditor Override):** If `input.auditorOverrideMaturity !== null && (input.auditorOverrideReason ?? "").trim().length >= 15`: preserve existing `flags` for transparency, set `effective = input.auditorOverrideMaturity`, `overridden = true`. (If `auditorOverrideMaturity !== null` with `< 15` chars reason, ignore override — keep deterministic cap and `overridden = false`.)
     - Return `{ flags, effectiveMaturity: Number(effective.toFixed(2)), overridden, passingLinkedScan }`.

2. `backend/src/engine/risk.engine.ts`:
   ```ts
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
   ```
   - `export function classifyRiskTier(score: number): RiskTier`: `<= 5 -> "LOW"`, `<= 10 -> "MEDIUM"`, `<= 15 -> "HIGH"`, `> 15 -> "CRITICAL"`.
   - `export function calculateControlRisk(input: { applicableAssetTypes: string[]; inScopeAssets: AssetImpactContext[]; openFindingsForControl: Array<{ severity: FindingSeverity }>; baseLikelihood?: number; effectiveMaturity: number | null }): ControlRiskResult`:
     - **Impact:** Filter `inScopeAssets` matching `applicableAssetTypes`. If non-empty, `inherentImpact = max(matching.ciaImpactScore)`. Else if `inScopeAssets.length > 0`, `inherentImpact = max(inScopeAssets.ciaImpactScore)`. Else `3.0`.
     - **Likelihood:** Start at `base = clamp(input.baseLikelihood ?? 3.0, 1, 5)`. Inspect highest severity in `openFindingsForControl`: `critical` -> `+1.5`, `high` -> `+1.0`, `medium` -> `+0.5`, else `+0`. Clamp `inherentLikelihood = Number(Math.min(5, base + delta).toFixed(2))`.
     - `inherentScore = Number((inherentLikelihood * inherentImpact).toFixed(2))`.
     - If `effectiveMaturity === null`: return `{ inherentImpact, inherentLikelihood, inherentScore, controlEffectiveness: null, residualScore: null, riskTier: null }`.
     - `controlEffectiveness = Number((effectiveMaturity / 5).toFixed(4))`.
     - `residualScore = Number((inherentScore * (1 - controlEffectiveness * 0.85)).toFixed(2))` *(max 85% risk reduction at Maturity 5 — never 0.00!)*.
     - `riskTier = classifyRiskTier(residualScore)`.
   - `export interface DomainControlInput { domainId: string; domainCode: string; isApplicable: boolean; weight: number; claimedMaturity: number | null; effectiveMaturity: number | null; targetMaturity: number; residualScore: number | null; flags: VerificationFlag[]; }`
   - `export interface DomainRollupResult { domainId: string; domainCode: string; avgClaimedMaturity: number | null; avgEffectiveMaturity: number | null; avgTargetMaturity: number | null; maturityGap: number | null; avgResidualRisk: number | null; openConflictsCount: number; unverifiedCount: number; }`
   - `export function aggregateDomainResults(controls: DomainControlInput[]): DomainRollupResult[]` — excludes `isApplicable === false`, weights maturity by `weight`, computes `maturityGap = Math.max(0, Number((avgTarget - avgEffective).toFixed(2)))`.
   - `export function aggregateAssessmentSummary(domains: DomainRollupResult[]): { overallMaturity: number | null; overallResidualRisk: number | null; overallRiskTier: RiskTier | null; }`

## Tests (`backend/tests/m3/engine.test.ts`)
Verify every single rule (`R1..R5`), `isPassingLinkedScan`, `calculateControlRisk`, `classifyRiskTier`, `aggregateDomainResults`, and `aggregateAssessmentSummary`:
- R1 (`isApplicable=false` -> `effectiveMaturity: null`, excluded from domain rollups).
- R2 (expired evidence `< periodEnd` adds `STALE_EVIDENCE` and does NOT satisfy R3; `expiresAt === periodEnd` is valid).
- R3 (`claimed=4`, no evidence, no passing scan -> `UNVERIFIED_CLAIM`, `2.5`; fresh scan with only `low` `CAA_MISSING` -> passes R3, no flag, `4.0`).
- R4 (`claimed=4` + High-CIA asset with open `high` finding -> `EVIDENCE_CONFLICT`, `2.0`; Low-CIA asset with open `high` finding does NOT trigger R4).
- R5 (14-char reason ignored -> stays capped; 15+ char reason overrides to `auditorOverrideMaturity` while keeping `EVIDENCE_CONFLICT` badge + `overridden: true`).
- Risk math: `inherent=20, effectiveMaturity=5 -> residual=3.00 (LOW)`; `inherent=20, effectiveMaturity=2 -> residual=13.20 (HIGH)`; exposure likelihood bumps `+1.5/+1.0/+0.5` capped at `5.0`.
- Domain rollup weighting, gap calculation, and overall summary.

Run `cd backend; npx vitest run tests/m3/engine.test.ts; npm run lint` and write report to `.superpowers/sdd/m3/task-1-report.md`.
