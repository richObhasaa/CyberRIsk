import { selectAllPages } from "../../db/paginate";
import { supabaseAdmin } from "../../db/supabase";
import { AppError } from "../../middleware/errorHandler";
import {
  CONTROL_ASSESSMENT_COLUMNS,
  DOMAIN_RESULT_COLUMNS,
  SNAPSHOT_COLUMNS,
  controlHasConflict,
  controlHasOverride,
  fetchAssessmentInOrg,
  getFrozenOpenFindings,
  loadAssetScanContextsFromSnapshots,
  loadFrameworkControls,
  normalizeControlAssessment,
  toNumber,
  type AssetSnapshotRow,
  type CanonicalDomainResult,
  type ControlAssessmentRow,
  type DomainResultRow,
} from "../assessments/assessment.service";
import {
  isPoamGenerationMissing,
  listPoamItems,
  listTrackedInEarlierAudits,
} from "../poam/poam.service";
import { buildExecutiveSummary } from "./executive-summary";

export async function getAssessmentReport(orgId: string, assessmentId: string) {
  const assessment = await fetchAssessmentInOrg(orgId, assessmentId);
  if (assessment.status !== "finalized") {
    throw new AppError(
      409,
      "ASSESSMENT_NOT_FINALIZED",
      "The report is available once the assessment is finalized"
    );
  }

  const bundle = await loadFrameworkControls(assessment.framework_id);

  const resultRows = await selectAllPages<DomainResultRow>((from, to) =>
    supabaseAdmin
      .from("assessment_domain_results")
      .select(DOMAIN_RESULT_COLUMNS)
      .eq("assessment_id", assessment.id)
      .order("id")
      .range(from, to)
  );
  const resultByDomainId = new Map(resultRows.map((r) => [r.domain_id, r]));
  const domains: CanonicalDomainResult[] = bundle.domains.map((domain) => {
    const r = resultByDomainId.get(domain.id);
    return {
      domain_id: domain.id,
      domain_code: domain.code,
      domain_name: domain.name,
      sort_order: domain.sort_order,
      avg_claimed_maturity: r ? toNumber(r.avg_claimed_maturity) : null,
      avg_effective_maturity: r ? toNumber(r.avg_effective_maturity) : null,
      avg_target_maturity: r ? toNumber(r.avg_target_maturity) : null,
      maturity_gap: r ? toNumber(r.maturity_gap) : null,
      avg_residual_risk: r ? toNumber(r.avg_residual_risk) : null,
      open_conflicts_count: r?.open_conflicts_count ?? 0,
      unverified_count: r?.unverified_count ?? 0,
    };
  });

  const controlAssessments = (
    await selectAllPages<ControlAssessmentRow>((from, to) =>
      supabaseAdmin
        .from("control_assessments")
        .select(CONTROL_ASSESSMENT_COLUMNS)
        .eq("assessment_id", assessment.id)
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to)
    )
  ).map(normalizeControlAssessment);

  const snapshots = await selectAllPages<AssetSnapshotRow>((from, to) =>
    supabaseAdmin
      .from("assessment_asset_snapshots")
      .select(SNAPSHOT_COLUMNS)
      .eq("assessment_id", assessment.id)
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to)
  );

  // Audits finalized before freezing existed have no frozen findings: derive them live and say so.
  const frozenFindings = getFrozenOpenFindings(snapshots);
  const live = frozenFindings === null
    ? await loadAssetScanContextsFromSnapshots(assessment.id, orgId)
    : null;
  const findings = frozenFindings ?? live?.openFindings ?? [];

  const assetNameById = new Map(
    snapshots.map((s) => [s.source_asset_id, String(s.snapshot_json?.name ?? "")])
  );
  const openFindings = findings.map((f) => ({
    ...f,
    asset_name: assetNameById.get(f.asset_id ?? "") ?? "",
  }));
  const findingCountByAssetId = new Map<string, number>();
  for (const f of findings) {
    findingCountByAssetId.set(f.asset_id ?? "", (findingCountByAssetId.get(f.asset_id ?? "") ?? 0) + 1);
  }

  const assetSnapshots = snapshots.map((snap) => {
    const meta = snap.snapshot_json ?? {};
    const liveScan = live && snap.latest_scan_id ? live.scanById.get(snap.latest_scan_id) : undefined;
    return {
      id: snap.id,
      source_asset_id: snap.source_asset_id,
      name: String(meta.name ?? ""),
      asset_type: String(meta.asset_type ?? ""),
      url: typeof meta.url === "string" ? meta.url : null,
      environment: String(meta.environment ?? ""),
      confidentiality: String(meta.confidentiality ?? ""),
      integrity: String(meta.integrity ?? ""),
      availability: String(meta.availability ?? ""),
      cia_impact_score: toNumber(meta.cia_impact_score),
      is_high_cia: meta.is_high_cia === true,
      latest_scan_id: snap.latest_scan_id,
      latest_scan_score: live ? toNumber(liveScan?.score) : toNumber(meta.latest_scan_score),
      latest_scan_at: live
        ? (liveScan?.scanned_at ?? null)
        : typeof meta.latest_scan_at === "string"
          ? meta.latest_scan_at
          : null,
      snapshotted_at: snap.snapshotted_at,
      open_findings_count: findingCountByAssetId.get(snap.source_asset_id) ?? 0,
    };
  });

  const conflictsAndOverrides = controlAssessments
    .filter((ca) => controlHasConflict(ca) || controlHasOverride(ca))
    .map((ca) => {
      const control = bundle.controlById.get(ca.control_id);
      return {
        control_id: ca.control_id,
        control_code: control?.code ?? "",
        control_title: control?.title ?? "",
        domain_code: bundle.domainByControlId.get(ca.control_id)?.code ?? null,
        has_conflict: controlHasConflict(ca),
        has_override: controlHasOverride(ca),
        flags: ca.flags_json,
        claimed_maturity: ca.claimed_maturity,
        effective_maturity: ca.effective_maturity,
        auditor_override_maturity: ca.auditor_override_maturity,
        auditor_override_reason: ca.auditor_override_reason,
        auditor_review_status: ca.auditor_review_status,
        auditor_comment: ca.auditor_comment,
      };
    })
    .sort((a, b) => a.control_code.localeCompare(b.control_code));

  const summaryFrozen = (assessment.executive_summary ?? "").trim().length > 0;
  const executiveSummary = summaryFrozen
    ? (assessment.executive_summary as string)
    : buildExecutiveSummary({
        riskTier: assessment.overall_risk_tier,
        overallMaturity: assessment.overall_maturity,
        overallResidualRisk: assessment.overall_residual_risk,
        domains: domains.map((d) => ({
          code: d.domain_code,
          name: d.domain_name,
          avgEffective: d.avg_effective_maturity,
          avgTarget: d.avg_target_maturity,
          gap: d.maturity_gap,
        })),
        openFindings: openFindings.map((f) => ({
          severity: f.severity,
          title: f.title,
          assetName: f.asset_name,
        })),
        overrideCount: controlAssessments.filter(controlHasOverride).length,
        conflictCount: controlAssessments.filter(controlHasConflict).length,
      });

  const reviewSummary = {
    totalControls: controlAssessments.length,
    reviewedControls: controlAssessments.filter(
      (ca) => ca.auditor_review_status !== "pending"
    ).length,
    approvedControls: controlAssessments.filter(
      (ca) => ca.auditor_review_status === "approved"
    ).length,
    overriddenControls: controlAssessments.filter(controlHasOverride).length,
    notApplicableControls: controlAssessments.filter((ca) => !ca.is_applicable).length,
  };

  const poamItems = await listPoamItems(orgId, { assessment_id: assessment.id });
  const trackedInEarlierAudits = await listTrackedInEarlierAudits(orgId, assessment.id);
  const poamGenerationMissing = await isPoamGenerationMissing(orgId, assessment.id);

  return {
    assessment,
    domains,
    assetSnapshots,
    openFindings,
    conflictsAndOverrides,
    reviewSummary,
    executiveSummary,
    frozen: { findings: frozenFindings !== null, executiveSummary: summaryFrozen },
    poamItems,
    trackedInEarlierAudits,
    poamItemsLive: true,
    poamGenerationMissing,
  };
}
