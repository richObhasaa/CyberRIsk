"use client";

import { useCallback, useEffect, useState } from "react";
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
  X,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import { TextInput } from "../components/formComponents";
import { useOrg } from "../context/OrgContext";
import {
  ApiError,
  assessmentApi,
  assetApi,
  frameworkApi,
  type AssessmentStatus,
  type AssessmentSummary,
  type Framework,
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

function AssessmentsContent() {
  const router = useRouter();
  const { activeOrg, role } = useOrg();
  const canCreate = role === "org_admin" || role === "security_lead";

  const [assessments, setAssessments] = useState<AssessmentSummary[]>([]);
  const [loading, setLoading] = useState(false);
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

  const loadAssessments = useCallback(async () => {
    if (!activeOrg?.id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await assessmentApi.list(activeOrg.id);
      setAssessments(Array.isArray(res.assessments) ? res.assessments : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load assessments."
      );
    } finally {
      setLoading(false);
    }
  }, [activeOrg?.id]);

  useEffect(() => {
    void loadAssessments();
  }, [loadAssessments]);

  async function openCreateModal() {
    if (!activeOrg?.id) return;
    const period = defaultPeriod();
    setTitle("");
    setPeriodStart(period.start);
    setPeriodEnd(period.end);
    setTargetDefault("3.0");
    setFormError(null);
    setModalOpen(true);
    setLoadingModalData(true);
    try {
      const [fwRes, assetRes] = await Promise.all([
        frameworkApi.list().catch(() => ({ success: true, frameworks: [] })),
        assetApi.list(activeOrg.id, "active"),
      ]);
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
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Failed to load active assets."
      );
    } finally {
      setLoadingModalData(false);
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

    try {
      setCreating(true);
      const res = await assessmentApi.create(activeOrg.id, {
        title: title.trim(),
        framework_code: frameworkCode,
        period_start: periodStart,
        period_end: periodEnd,
        target_maturity_default: targetNum,
        asset_ids: selectedAssetIds,
      });
      setModalOpen(false);
      router.push(`/assessments/${encodeURIComponent(res.assessment.id)}`);
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to create assessment."
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-28 pb-20 px-4 sm:px-8 relative overflow-hidden">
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
            <h1 className="text-3xl font-bold text-white flex items-center gap-2.5">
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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-assessment-title"
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2
                id="new-assessment-title"
                className="text-lg font-bold text-white"
              >
                New Assessment
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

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
                  <label className="text-xs font-medium text-gray-300">
                    Framework
                  </label>
                  <select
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-gray-300">
                    Period Start *
                  </label>
                  <input
                    type="date"
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-gray-300">
                    Period End *
                  </label>
                  <input
                    type="date"
                    value={periodEnd}
                    min={periodStart}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-gray-300">
                    Target Maturity (1–5)
                  </label>
                  <input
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

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-gray-300 flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-[#B19EEF]" />
                    In-Scope Active Assets ({selectedAssetIds.length}/
                    {activeAssets.length})
                  </label>
                  {activeAssets.length > 0 && (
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

                {loadingModalData ? (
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
          </div>
        </div>
      )}
    </div>
  );
}

export default function AssessmentsPage() {
  return (
    <ProtectedRoute>
      <AssessmentsContent />
    </ProtectedRoute>
  );
}
