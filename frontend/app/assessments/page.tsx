"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  ClipboardCheck,
  FileBarChart2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import Modal from "../components/Modal";
import ProtectedRoute from "../components/ProtectedRoute";
import RenewalList from "../components/RenewalList";
import { TextInput } from "../components/formComponents";
import { useOrg } from "../context/OrgContext";
import {
  ApiError,
  assessmentApi,
  assetApi,
  frameworkApi,
  type AssessmentStatus,
  type AssessmentSummary,
  type CarryForwardSummary,
  type CreateAssessmentPayload,
  type Framework,
  type NeedsFreshEvidenceEntry,
  type OrgAsset,
  type RiskTier,
} from "../lib/apiClient";

const STATUS_STYLES: Record<AssessmentStatus, { label: string; cls: string }> = {
  draft: {
    label: "Draft",
    cls: "border-white/20 bg-white/[0.06] text-gray-200",
  },
  submitted: {
    label: "Submitted",
    cls: "border-sky-500/35 bg-sky-500/15 text-sky-300",
  },
  revision_required: {
    label: "Revision Required",
    cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  finalized: {
    label: "Finalized",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
};

const RISK_TIER_STYLES: Record<RiskTier, string> = {
  LOW: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  MEDIUM: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  HIGH: "border-orange-500/35 bg-orange-500/15 text-orange-300",
  CRITICAL: "border-red-500/40 bg-red-500/15 text-red-300",
};

function defaultPeriod(): { start: string; end: string } {
  const now = new Date();
  const start = now.toISOString().slice(0, 10);
  const endDate = new Date(now);
  endDate.setUTCDate(endDate.getUTCDate() + 90);
  return { start, end: endDate.toISOString().slice(0, 10) };
}

function CarryForwardResult({ summary }: { summary: CarryForwardSummary }) {
  const renewals: NeedsFreshEvidenceEntry[] = [
    ...summary.expiredEvidenceSkipped.map((e) => ({
      ...e,
      reason: "expired" as const,
    })),
    ...summary.rejectedEvidenceSkipped.map((e) => ({
      ...e,
      reason: "rejected" as const,
    })),
  ];
  return (
    <div className="space-y-4 text-xs text-gray-300">
      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300 mb-1.5">
          Carried over
        </h3>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            {summary.clonedControls} control
            {summary.clonedControls === 1 ? "" : "s"} copied with answers,
            notes and targets.
          </li>
          <li>
            {summary.unconfirmedControls} control
            {summary.unconfirmedControls === 1 ? "" : "s"} must be confirmed
            before the audit can be submitted. Open a control and press
            Confirm, or change its answer.
          </li>
        </ul>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 mb-1.5">
          Skipped
        </h3>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            {summary.skippedRetiredAssets} retired asset
            {summary.skippedRetiredAssets === 1 ? "" : "s"} left out of scope.
          </li>
          <li>
            {renewals.length} evidence file{renewals.length === 1 ? "" : "s"}{" "}
            not carried because {renewals.length === 1 ? "it is" : "they are"}{" "}
            expired or rejected.
          </li>
        </ul>
      </div>

      {renewals.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-orange-300 mb-1.5">
            Needs fresh evidence
          </h3>
          <div className="max-h-56 overflow-y-auto pr-1">
            <RenewalList entries={renewals} />
          </div>
          <p className="mt-1.5 text-[11px] text-gray-500">
            Upload new evidence in the Evidence Vault and link it to these
            controls in the workspace.
          </p>
        </div>
      )}
    </div>
  );
}

function AssessmentsContent() {
  const router = useRouter();
  const { activeOrg, role } = useOrg();
  const canCreate = role === "org_admin" || role === "security_lead";

  const [assessments, setAssessments] = useState<AssessmentSummary[]>([]);
  const [loading, setLoading] = useState(() => Boolean(activeOrg?.id));
  const [error, setError] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [frameworks, setFrameworks] = useState<Framework[]>([]);
  const [activeAssets, setActiveAssets] = useState<OrgAsset[]>([]);
  const [loadingModalData, setLoadingModalData] = useState(false);
  const [title, setTitle] = useState("");
  const [frameworkCode, setFrameworkCode] = useState("nist_csf_2");
  const [periodStart, setPeriodStart] = useState(defaultPeriod().start);
  const [periodEnd, setPeriodEnd] = useState(defaultPeriod().end);
  const [targetDefault, setTargetDefault] = useState("3.0");
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [carryFromId, setCarryFromId] = useState("");
  const [keepCarriedAssets, setKeepCarriedAssets] = useState(true);
  const [carryResult, setCarryResult] = useState<{
    assessmentId: string;
    summary: CarryForwardSummary;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AssessmentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // The page is remounted per organization; this guards responses that land after unmount
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const selectedFramework = frameworks.find((f) => f.code === frameworkCode);
  const carrySources = useMemo(
    () =>
      selectedFramework
        ? assessments.filter(
            (a) =>
              a.status === "finalized" && a.framework_id === selectedFramework.id
          )
        : [],
    [assessments, selectedFramework]
  );
  const carrySource = carrySources.find((a) => a.id === carryFromId) ?? null;

  const activeOrgId = activeOrg?.id;

  const loadAssessments = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await assessmentApi.list(activeOrgId);
      if (!aliveRef.current) return;
      setAssessments(Array.isArray(res.assessments) ? res.assessments : []);
    } catch (err) {
      if (!aliveRef.current) return;
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load assessments."
      );
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [activeOrgId]);

  const [prevOrgId, setPrevOrgId] = useState(activeOrgId);
  if (prevOrgId !== activeOrgId) {
    setPrevOrgId(activeOrgId);
    if (activeOrgId) {
      setLoading(true);
      setError(null);
    }
  }

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    assessmentApi
      .list(activeOrgId)
      .then((res) => {
        if (cancelled) return;
        setAssessments(Array.isArray(res.assessments) ? res.assessments : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to load assessments."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  async function openCreateModal() {
    if (!activeOrg?.id) return;
    const period = defaultPeriod();
    setTitle("");
    setPeriodStart(period.start);
    setPeriodEnd(period.end);
    setTargetDefault("3.0");
    setCarryFromId("");
    setKeepCarriedAssets(true);
    setFormError(null);
    setModalOpen(true);
    setLoadingModalData(true);
    try {
      const [fwRes, assetRes] = await Promise.all([
        frameworkApi.list().catch(() => ({ success: true, frameworks: [] })),
        assetApi.list(activeOrg.id, "active"),
      ]);
      if (!aliveRef.current) return;
      const fwList = fwRes.frameworks ?? [];
      setFrameworks(fwList);
      if (fwList.length > 0 && !fwList.some((f) => f.code === "nist_csf_2")) {
        setFrameworkCode(fwList[0].code);
      } else {
        setFrameworkCode("nist_csf_2");
      }
      const list = assetRes.assets ?? [];
      setActiveAssets(list);
      // Pre-select production assets by default
      setSelectedAssetIds(
        list.filter((a) => a.environment === "prod").map((a) => a.id)
      );
    } catch (err) {
      if (!aliveRef.current) return;
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Failed to load active assets."
      );
    } finally {
      if (aliveRef.current) setLoadingModalData(false);
    }
  }

  function toggleAsset(assetId: string) {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId)
        ? prev.filter((id) => id !== assetId)
        : [...prev, assetId]
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id) return;
    setFormError(null);

    if (title.trim().length < 2) {
      setFormError("Assessment title is required.");
      return;
    }
    if (!periodStart || !periodEnd || periodStart > periodEnd) {
      setFormError("Period start date must be on or before period end date.");
      return;
    }
    const targetNum = Number(targetDefault);
    if (Number.isNaN(targetNum) || targetNum < 1 || targetNum > 5) {
      setFormError("Target maturity default must be between 1.0 and 5.0.");
      return;
    }

    const payload: CreateAssessmentPayload = {
      title: title.trim(),
      framework_code: frameworkCode,
      period_start: periodStart,
      period_end: periodEnd,
      target_maturity_default: targetNum,
    };
    if (carrySource) {
      payload.carry_from_assessment_id = carrySource.id;
      // Without asset_ids the server keeps the earlier audit's in-scope assets
      if (!keepCarriedAssets) payload.asset_ids = selectedAssetIds;
    } else {
      payload.asset_ids = selectedAssetIds;
    }

    try {
      setCreating(true);
      const res = await assessmentApi.create(activeOrg.id, payload);
      if (!aliveRef.current) return;
      setModalOpen(false);
      if (res.carryForwardSummary) {
        setCarryResult({
          assessmentId: res.assessment.id,
          summary: res.carryForwardSummary,
        });
      } else {
        router.push(`/assessments/${encodeURIComponent(res.assessment.id)}`);
      }
    } catch (err) {
      if (!aliveRef.current) return;
      setFormError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to create assessment."
      );
    } finally {
      if (aliveRef.current) setCreating(false);
    }
  }

  function openCarriedWorkspace() {
    if (!carryResult) return;
    const id = carryResult.assessmentId;
    setCarryResult(null);
    router.push(`/assessments/${encodeURIComponent(id)}`);
  }

  async function handleConfirmDelete() {
    if (!activeOrg?.id || !deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await assessmentApi.remove(activeOrg.id, deleteTarget.id);
      if (!aliveRef.current) return;
      setAssessments((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      if (!aliveRef.current) return;
      setDeleteError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to delete draft assessment."
      );
    } finally {
      if (aliveRef.current) setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-7xl mx-auto relative z-10 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Dashboard
            </Link>
            <h1 className="font-display text-3xl font-bold text-white flex items-center gap-2.5">
              <ClipboardCheck className="w-7 h-7 text-[#B19EEF]" />
              Assessments
            </h1>
            <p className="text-sm text-gray-400">
              Unified 6-function NIST CSF 2.0 assessments for{" "}
              <span className="text-white font-medium">
                {activeOrg?.name ?? "your organization"}
              </span>
              .
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAssessments()}
              disabled={loading || !activeOrg}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </button>

            {canCreate && activeOrg && (
              <button
                type="button"
                onClick={() => void openCreateModal()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-xs font-semibold hover:bg-gray-200 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                New Assessment
              </button>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {!activeOrg ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-10 text-center text-sm text-gray-400">
            Select or create an organization on the{" "}
            <Link href="/dashboard" className="text-[#B19EEF] underline">
              Dashboard
            </Link>{" "}
            first.
          </div>
        ) : loading && assessments.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-12 text-center text-sm text-gray-400">
            Loading assessments...
          </div>
        ) : assessments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-[#0a0d14]/60 p-14 text-center space-y-3">
            <ClipboardCheck className="w-10 h-10 text-gray-600 mx-auto" />
            <h2 className="text-base font-semibold text-white">
              No assessments yet
            </h2>
            <p className="text-xs text-gray-400 max-w-md mx-auto">
              Start your first unified NIST CSF 2.0 assessment to evaluate all 6
              functions with automated scan conflict detection and evidence
              verification.
            </p>
            {canCreate && (
              <button
                type="button"
                onClick={() => void openCreateModal()}
                className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-xs font-semibold hover:bg-gray-200 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create First Assessment
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {assessments.map((a) => {
              const st = STATUS_STYLES[a.status] ?? STATUS_STYLES.draft;
              return (
                <div
                  key={a.id}
                  className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 hover:border-[#B19EEF]/40 transition-colors p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${st.cls}`}
                      >
                        {st.label}
                      </span>
                      {a.overall_risk_tier && (
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${RISK_TIER_STYLES[a.overall_risk_tier]}`}
                        >
                          {a.overall_risk_tier}
                        </span>
                      )}
                    </div>

                    <div>
                      <h2 className="text-base font-bold text-white leading-snug">
                        {a.title}
                      </h2>
                      <div className="flex items-center gap-1.5 text-[11px] text-gray-400 mt-1 font-mono">
                        <Calendar className="w-3 h-3" />
                        {a.period_start} → {a.period_end}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/[0.06]">
                      <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
                        <div className="text-[10px] uppercase tracking-wider text-gray-500">
                          Maturity
                        </div>
                        <div className="text-lg font-bold tabular-nums text-white mt-0.5">
                          {a.overall_maturity !== null &&
                          a.overall_maturity !== undefined
                            ? `${Number(a.overall_maturity).toFixed(2)}`
                            : "—"}
                          <span className="text-[11px] text-gray-500 font-normal">
                            {" "}
                            / 5
                          </span>
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
                        <div className="text-[10px] uppercase tracking-wider text-gray-500">
                          Residual Risk
                        </div>
                        <div className="text-lg font-bold tabular-nums text-white mt-0.5">
                          {a.overall_residual_risk !== null &&
                          a.overall_residual_risk !== undefined
                            ? Number(a.overall_residual_risk).toFixed(2)
                            : "—"}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <Link
                      href={`/assessments/${encodeURIComponent(a.id)}`}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#B19EEF]/15 border border-[#B19EEF]/35 text-[#d3c8fa] hover:bg-[#B19EEF]/25 px-3 py-2 text-xs font-semibold transition-colors"
                    >
                      Open Workspace
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>

                    {canCreate && a.status === "draft" && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(a);
                        }}
                        aria-label={`Delete draft ${a.title}`}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}

                    {a.status === "finalized" && (
                      <Link
                        href={`/assessments/${encodeURIComponent(a.id)}/report`}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 px-3 py-2 text-xs font-semibold transition-colors"
                      >
                        <FileBarChart2 className="w-3.5 h-3.5" />
                        Report
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Assessment Modal */}
      {modalOpen && (
        <Modal title="New Assessment" wide onClose={() => setModalOpen(false)}>
          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
            >
              {formError}
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-4">
            <TextInput
              label="Assessment Title *"
              placeholder="e.g. FY26 Q4 NIST CSF 2.0 Assessment"
              value={title}
              onChange={setTitle}
            />

            {frameworks.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="new-assessment-framework"
                  className="text-xs font-medium text-gray-300"
                >
                  Framework
                </label>
                <select
                  id="new-assessment-framework"
                  value={frameworkCode}
                  onChange={(e) => setFrameworkCode(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                >
                  {frameworks.map((fw) => (
                    <option
                      key={fw.id}
                      value={fw.code}
                      className="bg-[#0b0e16] text-white"
                    >
                      {fw.name} ({fw.version})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="new-assessment-carry"
                className="text-xs font-medium text-gray-300"
              >
                Carry forward from previous finalized audit
              </label>
              <select
                id="new-assessment-carry"
                value={carrySource?.id ?? ""}
                onChange={(e) => setCarryFromId(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
              >
                <option value="" className="bg-[#0b0e16] text-white">
                  Start from scratch
                </option>
                {carrySources.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    className="bg-[#0b0e16] text-white"
                  >
                    {a.title} ({a.period_start} to {a.period_end})
                  </option>
                ))}
              </select>
              {carrySources.length === 0 && (
                <p className="text-[11px] text-gray-500">
                  No finalized audit of this framework is available to carry
                  forward.
                </p>
              )}
              {carrySource && (
                <p className="text-[11px] leading-relaxed text-gray-400">
                  Answers, N/A decisions, notes, per-control targets and the
                  in-scope assets come from the earlier audit. Auditor
                  decisions are not copied. Every carried answer must be
                  confirmed in the new audit before it can be submitted, and
                  expired or rejected evidence is not carried.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="new-assessment-start"
                  className="text-xs font-medium text-gray-300"
                >
                  Period Start *
                </label>
                <input
                  id="new-assessment-start"
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                  required
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="new-assessment-end"
                  className="text-xs font-medium text-gray-300"
                >
                  Period End *
                </label>
                <input
                  id="new-assessment-end"
                  type="date"
                  value={periodEnd}
                  min={periodStart}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                  required
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="new-assessment-target"
                  className="text-xs font-medium text-gray-300"
                >
                  Target Maturity (1–5)
                </label>
                <input
                  id="new-assessment-target"
                  type="number"
                  min="1"
                  max="5"
                  step="0.5"
                  value={targetDefault}
                  onChange={(e) => setTargetDefault(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                />
              </div>
            </div>
            {carrySource && (
              <p className="text-[11px] text-gray-500 -mt-2">
                The target maturity only applies to controls that are new since
                the earlier audit. The other controls keep their earlier target.
              </p>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-300 flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-[#B19EEF]" />
                  In-Scope Active Assets
                  {!(carrySource && keepCarriedAssets) &&
                    ` (${selectedAssetIds.length}/${activeAssets.length})`}
                </span>
                {activeAssets.length > 0 &&
                  !(carrySource && keepCarriedAssets) && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedAssetIds(activeAssets.map((a) => a.id))
                        }
                        className="text-[#B19EEF] hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedAssetIds([])}
                        className="text-gray-400 hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
              </div>

              {carrySource && (
                <label className="flex items-start gap-2 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepCarriedAssets}
                    onChange={(e) => setKeepCarriedAssets(e.target.checked)}
                    className="mt-0.5 accent-[#B19EEF] cursor-pointer"
                  />
                  <span>
                    Use the same in-scope assets as the earlier audit (retired
                    assets are skipped). Untick to choose assets yourself.
                  </span>
                </label>
              )}

              {carrySource && keepCarriedAssets ? null : loadingModalData ? (
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-gray-400">
                  Loading assets...
                </div>
              ) : activeAssets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-center text-xs text-gray-500">
                  No active assets yet. You can create the assessment now and
                  add assets later in the Scoping Panel.
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-white/[0.02] divide-y divide-white/[0.06]">
                  {activeAssets.map((asset) => {
                    const checked = selectedAssetIds.includes(asset.id);
                    return (
                      <label
                        key={asset.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-white/[0.03] cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAsset(asset.id)}
                            className="accent-[#B19EEF] cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-white truncate">
                              {asset.name}
                            </div>
                            <div className="text-[11px] text-gray-500 font-mono truncate">
                              {asset.asset_type} · {asset.environment}
                              {asset.url ? ` · ${asset.url}` : ""}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-gray-300">
                          CIA {Number(asset.cia_impact_score).toFixed(1)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-xl bg-white text-black px-5 py-2 text-xs font-semibold hover:bg-gray-200 disabled:opacity-50 cursor-pointer"
              >
                {creating ? "Creating..." : "Create Assessment"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Delete Draft Confirmation Modal */}
      {deleteTarget && (
        <Modal
          title="Delete Draft Assessment"
          subtitle={`${deleteTarget.title} (${deleteTarget.period_start} → ${deleteTarget.period_end})`}
          onClose={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <p className="text-xs text-gray-300 leading-relaxed">
            Deleting this draft permanently removes its answers and scope and
            frees the assessment period.
          </p>
          {deleteError && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              {deleteError}
            </div>
          )}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-500 text-white px-4 py-2 text-xs font-semibold hover:bg-red-400 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deleting ? "Deleting..." : "Delete Draft"}
            </button>
          </div>
        </Modal>
      )}

      {/* What the carry-forward did */}
      {carryResult && (
        <Modal
          title="Audit created from the earlier audit"
          wide
          onClose={openCarriedWorkspace}
        >
          <CarryForwardResult summary={carryResult.summary} />
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={openCarriedWorkspace}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-5 py-2 text-xs font-semibold hover:bg-gray-200 cursor-pointer"
            >
              Open workspace
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function AssessmentsGate() {
  const { activeOrg } = useOrg();
  return <AssessmentsContent key={activeOrg?.id ?? "none"} />;
}

export default function AssessmentsPage() {
  return (
    <ProtectedRoute>
      <AssessmentsGate />
    </ProtectedRoute>
  );
}
