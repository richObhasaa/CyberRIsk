"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Info,
  Lock,
  RefreshCw,
  X,
} from "lucide-react";
import ProtectedRoute from "../../../components/ProtectedRoute";
import { useOrg } from "../../../context/OrgContext";
import {
  ApiError,
  assessmentApi,
  orgApi,
  poamApi,
  type AssessmentDomainResult,
  type AssessmentReport,
  type OrgMember,
  type OrgRole,
  type PoamItem,
  type RiskTier,
} from "../../../lib/apiClient";
import { exportAssessmentReportPDF } from "../../../lib/pdf";
import {
  POAM_PRIORITY_BADGE,
  POAM_PRIORITY_LABEL,
  POAM_STATUS_BADGE,
  POAM_STATUS_LABEL,
  buildOwnerLabeler,
  formatDate,
  isOverdue,
  todayUtc,
  type OwnerLabeler,
} from "../../../lib/poamUi";
import { MATURITY_SCALE_MAX, auditorNotes, fmtNum, toNum } from "../../../lib/reportUi";

const TIER_BADGE: Record<RiskTier, string> = {
  LOW: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  MEDIUM: "border-yellow-500/40 bg-yellow-500/15 text-yellow-300",
  HIGH: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  CRITICAL: "border-red-500/40 bg-red-500/15 text-red-300",
};

const SEVERITY_TEXT: Record<string, string> = {
  critical: "text-red-300",
  high: "text-orange-300",
  medium: "text-yellow-300",
  low: "text-emerald-300",
};

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; report: AssessmentReport }
  | { kind: "not_finalized" }
  | { kind: "not_found" }
  | { kind: "error"; message: string };

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function domainLabel(d: AssessmentDomainResult): string {
  return d.domain_name ? `${d.domain_code} ${d.domain_name}` : d.domain_code;
}

/* ---------- Chart ---------- */

const CHART_BAR_MAX = 300;

function MaturityChart({ domains }: { domains: AssessmentDomainResult[] }) {
  return (
    <figure className="space-y-3" aria-label="Current versus target maturity by function">
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-300">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded-sm bg-[#B19EEF]" aria-hidden="true" />
          Current
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-3 h-3 rounded-sm bg-white/30" aria-hidden="true" />
          Target
        </span>
        <span className="text-gray-500">Scale 0 to {MATURITY_SCALE_MAX}</span>
      </div>
      {domains.map((d) => {
        const current = toNum(d.avg_effective_maturity);
        const target = toNum(d.avg_target_maturity);
        const widthOf = (v: number | null) =>
          v === null
            ? 0
            : (Math.max(0, Math.min(v, MATURITY_SCALE_MAX)) /
                MATURITY_SCALE_MAX) *
              CHART_BAR_MAX;
        return (
          <div key={d.domain_id}>
            <div className="text-xs font-semibold text-white break-words">
              {domainLabel(d)}
            </div>
            <svg
              viewBox="0 0 400 34"
              className="w-full h-auto"
              role="img"
              aria-label={`${domainLabel(d)}: current ${fmtNum(current)}, target ${fmtNum(target)}`}
            >
              <rect x="0" y="2" width={CHART_BAR_MAX} height="14" rx="2" fill="rgba(255,255,255,0.06)" />
              <rect x="0" y="18" width={CHART_BAR_MAX} height="14" rx="2" fill="rgba(255,255,255,0.06)" />
              <rect x="0" y="2" width={widthOf(current)} height="14" rx="2" fill="#B19EEF" />
              <rect x="0" y="18" width={widthOf(target)} height="14" rx="2" fill="rgba(255,255,255,0.35)" />
              <text x="308" y="13" fontSize="11" fill="#e5e7eb">
                {current === null ? "Current n/a" : `Current ${current.toFixed(2)}`}
              </text>
              <text x="308" y="29" fontSize="11" fill="#e5e7eb">
                {target === null ? "Target n/a" : `Target ${target.toFixed(2)}`}
              </text>
            </svg>
          </div>
        );
      })}
    </figure>
  );
}

/* ---------- POA&M table ---------- */

function PoamTable({
  items,
  ownerLabel,
  showAudit,
}: {
  items: PoamItem[];
  ownerLabel: OwnerLabeler;
  showAudit: boolean;
}) {
  const today = todayUtc();
  return (
    <div className="overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full min-w-[640px] text-left border-collapse">
        <thead>
          <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-gray-400">
            <th scope="col" className="py-3 px-3">Priority</th>
            <th scope="col" className="py-3 px-3">Remediation item</th>
            <th scope="col" className="py-3 px-3">Current status</th>
            <th scope="col" className="py-3 px-3">Owner</th>
            <th scope="col" className="py-3 px-3">Due</th>
            {showAudit && <th scope="col" className="py-3 px-3">Audit</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06] text-xs">
          {items.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="py-3 px-3">
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${POAM_PRIORITY_BADGE[item.priority]}`}
                >
                  {POAM_PRIORITY_LABEL[item.priority]}
                </span>
              </td>
              <td className="py-3 px-3 text-white break-words max-w-[320px]">
                {item.title}
              </td>
              <td className="py-3 px-3">
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${POAM_STATUS_BADGE[item.status]}`}
                >
                  {POAM_STATUS_LABEL[item.status]}
                </span>
              </td>
              <td className="py-3 px-3 text-gray-300 break-words">
                {ownerLabel(item.owner_user_id)}
              </td>
              <td className="py-3 px-3 font-mono text-[11px] text-gray-300">
                {item.due_date ?? "No due date"}
                {isOverdue(item, today) && (
                  <span className="ml-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-1.5 text-[10px] font-semibold text-red-300">
                    Overdue
                  </span>
                )}
              </td>
              {showAudit && (
                <td className="py-3 px-3">
                  <Link
                    href={`/assessments/${encodeURIComponent(item.assessment_id)}/report`}
                    className="text-[#B19EEF] hover:underline"
                  >
                    View audit report
                  </Link>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-5 space-y-4">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-gray-500">{children}</p>;
}

/* ---------- Page ---------- */

function ReportContent({
  orgId,
  orgName,
  assessmentId,
  role,
  userId,
  selfName,
}: {
  orgId: string;
  orgName: string;
  assessmentId: string;
  role: OrgRole | null;
  userId: string | null;
  selfName: string;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  // The page is remounted per organization and assessment; this guards late responses after unmount
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const [report, memberRes] = await Promise.all([
        assessmentApi.report(orgId, assessmentId),
        orgApi.listMembers(orgId).catch(() => null),
      ]);
      if (!aliveRef.current) return;
      if (memberRes) {
        setMembers(Array.isArray(memberRes.members) ? memberRes.members : []);
      }
      setState({ kind: "ready", report });
    } catch (err) {
      if (!aliveRef.current) return;
      if (err instanceof ApiError && err.code === "ASSESSMENT_NOT_FINALIZED") {
        setState({ kind: "not_finalized" });
      } else if (err instanceof ApiError && err.status === 404) {
        setState({ kind: "not_found" });
      } else {
        setState({
          kind: "error",
          message: errorMessage(err, "Failed to load the report."),
        });
      }
    }
  }, [orgId, assessmentId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      assessmentApi.report(orgId, assessmentId),
      orgApi.listMembers(orgId).catch(() => null),
    ])
      .then(([report, memberRes]) => {
        if (cancelled) return;
        if (memberRes) {
          setMembers(Array.isArray(memberRes.members) ? memberRes.members : []);
        }
        setState({ kind: "ready", report });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "ASSESSMENT_NOT_FINALIZED") {
          setState({ kind: "not_finalized" });
        } else if (err instanceof ApiError && err.status === 404) {
          setState({ kind: "not_found" });
        } else {
          setState({
            kind: "error",
            message: errorMessage(err, "Failed to load the report."),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, assessmentId]);

  const ownerLabel = useMemo(
    () =>
      buildOwnerLabeler(
        members,
        userId ? { id: userId, name: selfName } : null
      ),
    [members, userId, selfName]
  );

  const pdfOwnerLabel = useMemo(
    () =>
      buildOwnerLabeler(
        members,
        userId ? { id: userId, name: selfName } : null,
        { youPrefix: false }
      ),
    [members, userId, selfName]
  );

  const canRetryPoam = role === "org_admin" || role === "security_lead";

  async function handleDownload(report: AssessmentReport) {
    setActionError(null);
    setExporting(true);
    try {
      await exportAssessmentReportPDF(report, {
        organizationName: orgName,
        ownerLabel: pdfOwnerLabel,
      });
    } catch (err) {
      if (aliveRef.current) {
        setActionError(errorMessage(err, "Could not create the PDF."));
      }
    } finally {
      if (aliveRef.current) setExporting(false);
    }
  }

  async function handleGenerate() {
    setActionError(null);
    setNotice(null);
    setGenerating(true);
    try {
      const res = await poamApi.generate(orgId, assessmentId);
      if (!aliveRef.current) return;
      setNotice(
        res.alreadyGenerated
          ? "Remediation items were already created for this audit."
          : `Created ${res.createdCount} remediation item${res.createdCount === 1 ? "" : "s"}.`
      );
      await load();
    } catch (err) {
      if (aliveRef.current) {
        setActionError(
          errorMessage(err, "Could not create remediation items. Try again.")
        );
      }
    } finally {
      if (aliveRef.current) setGenerating(false);
    }
  }

  const backLink = (
    <Link
      href={`/assessments/${encodeURIComponent(assessmentId)}`}
      className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
    >
      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
      Back to assessment
    </Link>
  );

  if (state.kind === "loading") {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div
          role="status"
          className="max-w-xl mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-10 text-center text-sm text-gray-400"
        >
          Loading report...
        </div>
      </div>
    );
  }

  if (state.kind !== "ready") {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4 sm:px-8">
        <div className="max-w-xl mx-auto space-y-4">
          {backLink}
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-8 space-y-3">
            {state.kind === "not_finalized" && (
              <>
                <h1 className="font-display text-xl font-bold flex items-center gap-2">
                  <Lock className="w-5 h-5 text-[#B19EEF]" aria-hidden="true" />
                  Report not available yet
                </h1>
                <p className="text-sm text-gray-300 leading-relaxed">
                  The gap report becomes available once the audit is finalized.
                  Finalizing freezes the findings and scores, so the report
                  always reflects what the auditor signed off. There is no
                  draft version.
                </p>
              </>
            )}
            {state.kind === "not_found" && (
              <>
                <h1 className="font-display text-xl font-bold">Assessment not found</h1>
                <p className="text-sm text-gray-300">
                  This assessment does not exist in the active organization.
                </p>
              </>
            )}
            {state.kind === "error" && (
              <>
                <h1 className="font-display text-xl font-bold">Could not load the report</h1>
                <p role="alert" className="text-sm text-red-300">
                  {state.message}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setState({ kind: "loading" });
                    void load();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Retry
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  const report = state.report;
  const a = report.assessment;
  const rs = report.reviewSummary;
  const tier = a.overall_risk_tier;
  const gaps = report.domains
    .map((d) => toNum(d.maturity_gap))
    .filter((g): g is number => g !== null);
  const overallGap = gaps.length
    ? gaps.reduce((s, g) => s + g, 0) / gaps.length
    : null;
  const notFrozen: string[] = [];
  if (!report.frozen.findings) {
    notFrozen.push("open findings and asset scan scores");
  }
  if (!report.frozen.executiveSummary) notFrozen.push("the executive summary");

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-5xl mx-auto relative z-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            {backLink}
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white flex items-start gap-2.5 break-words">
              <FileText className="w-7 h-7 text-[#B19EEF] shrink-0 mt-0.5" aria-hidden="true" />
              <span className="min-w-0">Gap report: {a.title}</span>
            </h1>
            <p className="text-sm text-gray-400">
              {orgName} - period {a.period_start} to {a.period_end}
              {a.finalized_at ? ` - finalized ${formatDate(a.finalized_at)}` : ""}
              {rs ? ` - Controls reviewed: ${rs.reviewedControls} / ${rs.totalControls}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDownload(report)}
            disabled={exporting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 disabled:opacity-50 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            {exporting ? "Creating PDF..." : "Download Assetra PDF Report"}
          </button>
        </div>

        {actionError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-300 hover:text-white cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-emerald-300 hover:text-white cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {report.poamGenerationMissing && (
          <div
            role="alert"
            className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 space-y-2"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Remediation items for this audit were not created, so the lists
                below may be incomplete.
                {canRetryPoam
                  ? " Create them now to finish the finalization."
                  : " Ask an admin or security lead to create them."}
              </span>
            </div>
            {canRetryPoam && (
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={generating}
                className="rounded-lg bg-amber-400 text-black px-3.5 py-1.5 text-xs font-semibold hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
              >
                {generating ? "Creating..." : "Create remediation items"}
              </button>
            )}
          </div>
        )}

        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-gray-300 space-y-1.5">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-[#B19EEF] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              {notFrozen.length === 0 ? (
                <p>
                  Findings, scan scores and the executive summary were frozen
                  when the audit was finalized.
                </p>
              ) : (
                <p className="text-amber-200">
                  For this audit, {notFrozen.join(" and ")}{" "}
                  {notFrozen.length === 1 && notFrozen[0].startsWith("the ")
                    ? "was"
                    : "were"}{" "}
                  calculated now, not at finalization.
                </p>
              )}
              {rs && rs.reviewedControls < rs.totalControls && (
                <p className="text-amber-200 font-medium">
                  Controls reviewed: {rs.reviewedControls} / {rs.totalControls}.
                  Some controls were not explicitly reviewed before this legacy
                  audit was finalized.
                </p>
              )}
              <p>
                Remediation item status and ownership are live. They show the
                current state, not the state at finalization.
              </p>
            </div>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4">
            <div className="text-[11px] text-gray-400">Overall risk tier</div>
            <div className="mt-2">
              {tier ? (
                <span
                  className={`inline-flex rounded-full border px-3 py-1 text-sm font-bold ${TIER_BADGE[tier]}`}
                >
                  {tier}
                </span>
              ) : (
                <span className="text-sm text-gray-500">Not rated</span>
              )}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4">
            <div className="text-[11px] text-gray-400">Overall maturity (1-5)</div>
            <div className="mt-1 text-2xl font-bold">{fmtNum(a.overall_maturity, 2)}</div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4">
            <div className="text-[11px] text-gray-400">Residual risk score</div>
            <div className="mt-1 text-2xl font-bold">{fmtNum(a.overall_residual_risk, 2)}</div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4">
            <div className="text-[11px] text-gray-400">Average maturity gap</div>
            <div className="mt-1 text-2xl font-bold">{fmtNum(overallGap, 2)}</div>
            <div className="text-[11px] text-gray-500">target minus current</div>
          </div>
        </div>

        <Section title="Executive summary">
          <p className="text-sm text-gray-200 leading-relaxed whitespace-pre-wrap break-words">
            {report.executiveSummary || "No executive summary is available."}
          </p>
          {a.auditor_summary && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
              <div className="text-[11px] font-semibold text-gray-400">
                Auditor summary
              </div>
              <p className="text-xs text-gray-200 whitespace-pre-wrap break-words">
                {a.auditor_summary}
              </p>
            </div>
          )}
        </Section>

        <Section title="Current vs target maturity by function">
          {report.domains.length === 0 ? (
            <Empty>No functions were scored.</Empty>
          ) : (
            <>
              <MaturityChart domains={report.domains} />
              <div className="overflow-x-auto rounded-xl border border-white/10">
                <table className="w-full min-w-[560px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                      <th scope="col" className="py-3 px-3">Function</th>
                      <th scope="col" className="py-3 px-3">Claimed</th>
                      <th scope="col" className="py-3 px-3">Current</th>
                      <th scope="col" className="py-3 px-3">Target</th>
                      <th scope="col" className="py-3 px-3">Gap</th>
                      <th scope="col" className="py-3 px-3">Residual risk</th>
                      <th scope="col" className="py-3 px-3">Conflicts</th>
                      <th scope="col" className="py-3 px-3">Unverified</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {report.domains.map((d) => (
                      <tr key={d.domain_id}>
                        <td className="py-2.5 px-3 text-white">{domainLabel(d)}</td>
                        <td className="py-2.5 px-3 font-mono">{fmtNum(d.avg_claimed_maturity)}</td>
                        <td className="py-2.5 px-3 font-mono">{fmtNum(d.avg_effective_maturity)}</td>
                        <td className="py-2.5 px-3 font-mono">{fmtNum(d.avg_target_maturity)}</td>
                        <td className="py-2.5 px-3 font-mono">{fmtNum(d.maturity_gap)}</td>
                        <td className="py-2.5 px-3 font-mono">{fmtNum(d.avg_residual_risk, 2)}</td>
                        <td className="py-2.5 px-3 font-mono">{d.open_conflicts_count ?? 0}</td>
                        <td className="py-2.5 px-3 font-mono">{d.unverified_count ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Section>

        <Section title="Asset snapshot at finalization">
          {report.assetSnapshots.length === 0 ? (
            <Empty>No assets were in scope.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[560px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    <th scope="col" className="py-3 px-3">Asset</th>
                    <th scope="col" className="py-3 px-3">Type</th>
                    <th scope="col" className="py-3 px-3">Environment</th>
                    <th scope="col" className="py-3 px-3">CIA impact</th>
                    <th scope="col" className="py-3 px-3">Scan score</th>
                    <th scope="col" className="py-3 px-3">Open findings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {report.assetSnapshots.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-3 text-white break-words max-w-[240px]">{s.name}</td>
                      <td className="py-2.5 px-3 text-gray-300">{s.asset_type.replace(/_/g, " ")}</td>
                      <td className="py-2.5 px-3 text-gray-300">{s.environment ?? "-"}</td>
                      <td className="py-2.5 px-3 font-mono">
                        {s.cia_impact_score}
                        {s.is_high_cia && (
                          <span className="ml-1.5 text-[10px] text-amber-300">high</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {s.latest_scan_score === null
                          ? "No scan"
                          : fmtNum(s.latest_scan_score, 0)}
                        {s.latest_scan_at && (
                          <span className="ml-1.5 text-[10px] text-gray-500">
                            {formatDate(s.latest_scan_at)}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{s.open_findings_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Open scan findings">
          {report.openFindings.length === 0 ? (
            <Empty>No open scan findings.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    <th scope="col" className="py-3 px-3">Asset</th>
                    <th scope="col" className="py-3 px-3">Severity</th>
                    <th scope="col" className="py-3 px-3">Control</th>
                    <th scope="col" className="py-3 px-3">Finding</th>
                    <th scope="col" className="py-3 px-3">Recommended fix</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs align-top">
                  {report.openFindings.map((f) => (
                    <tr key={f.id} className="align-top">
                      <td className="py-2.5 px-3 text-gray-300 break-words">{f.asset_name || "-"}</td>
                      <td className={`py-2.5 px-3 font-semibold uppercase ${SEVERITY_TEXT[f.severity] ?? "text-gray-300"}`}>
                        {f.severity}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{f.control_code}</td>
                      <td className="py-2.5 px-3 text-white break-words max-w-[260px]">{f.title}</td>
                      <td className="py-2.5 px-3 text-gray-300 break-words max-w-[280px]">{f.remediation_hint}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Conflicts and auditor overrides">
          {report.conflictsAndOverrides.length === 0 ? (
            <Empty>No evidence conflicts or auditor overrides.</Empty>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.02] text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                    <th scope="col" className="py-3 px-3">Control</th>
                    <th scope="col" className="py-3 px-3">Flags</th>
                    <th scope="col" className="py-3 px-3">Claimed / effective</th>
                    <th scope="col" className="py-3 px-3">Auditor override</th>
                    <th scope="col" className="py-3 px-3">Auditor reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {report.conflictsAndOverrides.map((r) => (
                    <tr key={r.control_id} className="align-top">
                      <td className="py-2.5 px-3 break-words max-w-[260px]">
                        <span className="font-mono text-gray-400">{r.control_code}</span>{" "}
                        <span className="text-white">{r.control_title}</span>
                      </td>
                      <td className="py-2.5 px-3 text-gray-300">
                        {r.flags.length
                          ? r.flags.map((f) => f.replace(/_/g, " ").toLowerCase()).join(", ")
                          : "-"}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtNum(r.claimed_maturity, 0)} / {fmtNum(r.effective_maturity, 2)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {r.auditor_override_maturity === null
                          ? "-"
                          : fmtNum(r.auditor_override_maturity, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-gray-300 break-words whitespace-pre-wrap max-w-[320px]">
                        {auditorNotes(r)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Remediation items (POA&M) - current status">
          {report.poamItems.length === 0 ? (
            <Empty>No remediation items for this audit.</Empty>
          ) : (
            <PoamTable items={report.poamItems} ownerLabel={ownerLabel} showAudit={false} />
          )}
          <Link href="/poam" className="inline-block text-xs text-[#B19EEF] hover:underline">
            Open the POA&amp;M tracker
          </Link>
        </Section>

        <Section title="Tracked in another audit">
          <p className="text-xs text-gray-400">
            These gaps already have a remediation item in a different audit,
            whatever its status. Closed and accepted items stay listed so the
            record is not lost. Status is current.
          </p>
          {report.trackedInEarlierAudits.length === 0 ? (
            <Empty>No gaps in this audit are tracked in another audit.</Empty>
          ) : (
            <PoamTable
              items={report.trackedInEarlierAudits}
              ownerLabel={ownerLabel}
              showAudit
            />
          )}
        </Section>
      </div>
    </div>
  );
}

function ReportGate() {
  const params = useParams<{ id: string }>();
  const { activeOrg, role, user } = useOrg();
  const assessmentId = Array.isArray(params?.id) ? params.id[0] : params?.id ?? "";

  if (!activeOrg || !assessmentId) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-xl mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-10 text-center text-sm text-gray-400">
          No active organization selected. Return to{" "}
          <Link href="/dashboard" className="text-[#B19EEF] underline">
            Dashboard
          </Link>{" "}
          to create or pick one.
        </div>
      </div>
    );
  }

  return (
    <ReportContent
      key={`${activeOrg.id}/${assessmentId}`}
      orgId={activeOrg.id}
      orgName={activeOrg.name}
      assessmentId={assessmentId}
      role={role}
      userId={user?.id ?? null}
      selfName={user?.full_name || user?.email || "this account"}
    />
  );
}

export default function AssessmentReportPage() {
  return (
    <ProtectedRoute>
      <ReportGate />
    </ProtectedRoute>
  );
}
