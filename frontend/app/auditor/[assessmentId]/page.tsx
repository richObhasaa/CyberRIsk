"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileBarChart2,
  Lock,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import ProtectedRoute from "../../components/ProtectedRoute";
import { useOrg } from "../../context/OrgContext";
import {
  ApiError,
  assessmentApi,
  evidenceApi,
  type AssessmentAssetSnapshot,
  type AssessmentControlItem,
  type AssessmentSummary,
  type AuditorReviewStatus,
  type ControlReviewInput,
  type ExcludedProdAsset,
  type VerificationFlag,
} from "../../lib/apiClient";

type FlagFilter = "all" | "conflicts" | "unverified" | "stale" | "pending";

interface DraftReviewState {
  status: AuditorReviewStatus;
  comment: string;
  overrideMaturity: string; // "" or "1".."5"
  overrideReason: string;
  dirty: boolean;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const NO_DRAFTS: Record<string, DraftReviewState> = {};

function serverDraft(c: AssessmentControlItem): DraftReviewState {
  const ca = c.controlAssessment;
  return {
    status: ca.auditor_review_status ?? "pending",
    comment: ca.auditor_comment ?? "",
    overrideMaturity:
      ca.auditor_override_maturity !== null &&
      ca.auditor_override_maturity !== undefined
        ? String(ca.auditor_override_maturity)
        : "",
    overrideReason: ca.auditor_override_reason ?? "",
    dirty: false,
  };
}

function unsavedMessage(n: number): string {
  return `${n} control${n === 1 ? " has" : "s have"} unsaved review changes. Save reviews before finalizing.`;
}

function sameDecision(a: DraftReviewState, b: DraftReviewState): boolean {
  return (
    a.status === b.status &&
    a.comment === b.comment &&
    a.overrideMaturity === b.overrideMaturity &&
    a.overrideReason === b.overrideReason
  );
}

function AuditorReviewContent() {
  const params = useParams<{ assessmentId: string }>();
  const searchParams = useSearchParams();
  const { activeOrg, user } = useOrg();

  const assessmentId = Array.isArray(params?.assessmentId)
    ? params.assessmentId[0]
    : params?.assessmentId ?? "";
  const orgId = searchParams.get("orgId") || activeOrg?.id || "";

  const [assessment, setAssessment] = useState<AssessmentSummary | null>(null);
  const [controls, setControls] = useState<AssessmentControlItem[]>([]);
  const [assetSnapshots, setAssetSnapshots] = useState<AssessmentAssetSnapshot[]>([]);
  const [excludedProdAssets, setExcludedProdAssets] = useState<ExcludedProdAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [flagFilter, setFlagFilter] = useState<FlagFilter>("all");
  const scope = `${orgId}/${assessmentId}`;
  const scopeRef = useRef(scope);
  // Drafts are tagged with the scope they belong to, so a different assessment/org starts clean
  const [draftState, setDraftState] = useState<{
    scope: string;
    map: Record<string, DraftReviewState>;
  }>({ scope: "", map: NO_DRAFTS });
  const drafts = draftState.scope === scope ? draftState.map : NO_DRAFTS;
  const dirtyCount = Object.values(drafts).filter((d) => d.dirty).length;
  const [savingReviews, setSavingReviews] = useState(false);

  // Evidence inline actions
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [evBusyId, setEvBusyId] = useState<string | null>(null);
  const [rejectEvTarget, setRejectEvTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [rejectEvNote, setRejectEvNote] = useState("");
  const [rejectEvError, setRejectEvError] = useState<string | null>(null);

  // Finalize drawer
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [auditorSummary, setAuditorSummary] = useState("");
  const [confirmIrreversible, setConfirmIrreversible] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);

  // `sent` lists drafts just persisted: those are reset from the server unless edited again since
  const loadData = useCallback(
    async (sent?: Map<string, DraftReviewState>) => {
      if (!orgId || !assessmentId) return;
      const loadScope = `${orgId}/${assessmentId}`;
      setLoading(true);
      setError(null);
      try {
        const res = await assessmentApi.get(orgId, assessmentId);
        if (scopeRef.current !== loadScope) return;
        setAssessment(res.assessment);
        const list = Array.isArray(res.controls) ? res.controls : [];
        setControls(list);
        setAssetSnapshots(
          Array.isArray(res.assetSnapshots) ? res.assetSnapshots : []
        );
        setExcludedProdAssets(
          Array.isArray(res.excludedProdAssets) ? res.excludedProdAssets : []
        );

        setDraftState((prev) => {
          const old = prev.scope === loadScope ? prev.map : NO_DRAFTS;
          const map: Record<string, DraftReviewState> = {};
          for (const c of list) {
            const cur = old[c.id];
            map[c.id] =
              cur?.dirty && sent?.get(c.id) !== cur ? cur : serverDraft(c);
          }
          return { scope: loadScope, map };
        });
      } catch (err) {
        if (scopeRef.current !== loadScope) return;
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : "Failed to load assessment for review."
        );
      } finally {
        if (scopeRef.current === loadScope) setLoading(false);
      }
    },
    [orgId, assessmentId]
  );

  const [prevLoadScope, setPrevLoadScope] = useState(scope);
  if (prevLoadScope !== scope) {
    setPrevLoadScope(scope);
    if (orgId && assessmentId) {
      setLoading(true);
      setError(null);
    }
  }

  useEffect(() => {
    const loadScope = `${orgId}/${assessmentId}`;
    scopeRef.current = loadScope;
    if (!orgId || !assessmentId) return;
    let cancelled = false;
    assessmentApi
      .get(orgId, assessmentId)
      .then((res) => {
        if (cancelled || scopeRef.current !== loadScope) return;
        setError(null);
        setAssessment(res.assessment);
        const list = Array.isArray(res.controls) ? res.controls : [];
        setControls(list);
        setAssetSnapshots(
          Array.isArray(res.assetSnapshots) ? res.assetSnapshots : []
        );
        setExcludedProdAssets(
          Array.isArray(res.excludedProdAssets) ? res.excludedProdAssets : []
        );
        setDraftState((prev) => {
          const old = prev.scope === loadScope ? prev.map : NO_DRAFTS;
          const map: Record<string, DraftReviewState> = {};
          for (const c of list) {
            const cur = old[c.id];
            map[c.id] = cur?.dirty ? cur : serverDraft(c);
          }
          return { scope: loadScope, map };
        });
      })
      .catch((err) => {
        if (cancelled || scopeRef.current !== loadScope) return;
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : "Failed to load assessment for review."
        );
      })
      .finally(() => {
        if (!cancelled && scopeRef.current === loadScope) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, assessmentId]);

  function updateDraft(
    controlId: string,
    patch: Partial<Omit<DraftReviewState, "dirty">>
  ) {
    const control = controls.find((c) => c.id === controlId);
    if (!control) return;
    const server = serverDraft(control);
    setDraftState((prev) => {
      const old = prev.scope === scope ? prev.map : NO_DRAFTS;
      const next = { ...(old[controlId] ?? server), ...patch };
      return {
        scope,
        map: { ...old, [controlId]: { ...next, dirty: !sameDecision(next, server) } },
      };
    });
  }

  const counts = useMemo(() => {
    return {
      all: controls.length,
      conflicts: controls.filter((c) =>
        (c.controlAssessment.flags_json ?? []).includes("EVIDENCE_CONFLICT")
      ).length,
      unverified: controls.filter((c) =>
        (c.controlAssessment.flags_json ?? []).includes("UNVERIFIED_CLAIM")
      ).length,
      stale: controls.filter((c) =>
        (c.controlAssessment.flags_json ?? []).includes("STALE_EVIDENCE")
      ).length,
      pending: controls.filter(
        (c) => c.controlAssessment.auditor_review_status === "pending"
      ).length,
    };
  }, [controls]);

  const filteredControls = useMemo(() => {
    return controls.filter((c) => {
      const flags = c.controlAssessment.flags_json ?? [];
      if (flagFilter === "conflicts") return flags.includes("EVIDENCE_CONFLICT");
      if (flagFilter === "unverified") return flags.includes("UNVERIFIED_CLAIM");
      if (flagFilter === "stale") return flags.includes("STALE_EVIDENCE");
      if (flagFilter === "pending")
        return c.controlAssessment.auditor_review_status === "pending";
      return true;
    });
  }, [controls, flagFilter]);

  async function handleDownloadEvidence(evidenceId: string) {
    if (!orgId) return;
    setDownloadingId(evidenceId);
    try {
      const res = await evidenceApi.download(orgId, evidenceId);
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    } catch {
      setError("Failed to generate download link.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleVerifyEvidence(evidenceId: string) {
    if (!orgId) return;
    setEvBusyId(evidenceId);
    setError(null);
    try {
      await evidenceApi.verify(orgId, evidenceId, {
        auditor_status: "verified",
      });
      setNotice("Evidence marked as verified.");
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to verify evidence."
      );
    } finally {
      setEvBusyId(null);
    }
  }

  async function handleRejectEvidenceSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId || !rejectEvTarget) return;
    setRejectEvError(null);
    if (rejectEvNote.trim().length < 5) {
      setRejectEvError("Rejection note must be at least 5 characters.");
      return;
    }
    setEvBusyId(rejectEvTarget.id);
    try {
      await evidenceApi.verify(orgId, rejectEvTarget.id, {
        auditor_status: "rejected",
        auditor_note: rejectEvNote.trim(),
      });
      setNotice(`Rejected evidence "${rejectEvTarget.title}".`);
      setRejectEvTarget(null);
      setRejectEvNote("");
      await loadData();
    } catch (err) {
      setRejectEvError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to reject evidence."
      );
    } finally {
      setEvBusyId(null);
    }
  }

  async function handleSaveReviews(requestRevision: boolean) {
    if (!orgId || !assessmentId) return;
    setError(null);
    setNotice(null);

    const payloadReviews: ControlReviewInput[] = [];
    const sent = new Map<string, DraftReviewState>();
    let hasRevisionItem = false;

    for (const c of controls) {
      const d = drafts[c.id];
      if (!d) continue;

      if (d.status === "revision_required") {
        hasRevisionItem = true;
      }

      // Skip untouched controls so pending items are never silently approved
      if (!d.dirty) continue;

      // Backend review endpoint only accepts explicit "approved" | "revision_required"
      if (d.status === "pending") {
        if (d.overrideMaturity !== "") {
          setError(
            `${c.code}: Choose 'Approve' or 'Request Revision' when applying an R5 override.`
          );
          return;
        }
        continue;
      }

      if (d.status === "revision_required" && !d.comment.trim()) {
        setError(
          `${c.code}: Comment is mandatory when requesting revision.`
        );
        return;
      }

      let overrideNum: number | null = null;
      if (d.overrideMaturity !== "") {
        overrideNum = Number(d.overrideMaturity);
        if (Number.isNaN(overrideNum) || overrideNum < 1 || overrideNum > 5) {
          setError(`${c.code}: Override maturity must be between 1 and 5.`);
          return;
        }
        if (d.overrideReason.trim().length < 15) {
          setError(
            `${c.code}: R5 override reason must be at least 15 characters.`
          );
          return;
        }
      }

      sent.set(c.id, d);
      payloadReviews.push({
        control_id: c.id,
        auditor_review_status: d.status,
        auditor_comment: d.comment.trim() || null,
        auditor_override_maturity: overrideNum,
        auditor_override_reason:
          overrideNum !== null ? d.overrideReason.trim() : null,
      });
    }

    if (requestRevision && !hasRevisionItem) {
      setError(
        "Mark at least one control as 'Request Revision' before returning the assessment."
      );
      return;
    }

    if (!requestRevision && payloadReviews.length === 0) {
      setNotice(
        "No explicit control decisions to save. Select 'Approve' or 'Request Revision' on controls you have reviewed."
      );
      return;
    }

    const unsent = Object.entries(drafts).filter(
      ([id, d]) => d.dirty && !sent.has(id)
    ).length;

    setSavingReviews(true);
    try {
      await assessmentApi.review(orgId, assessmentId, {
        control_reviews: payloadReviews,
        request_revision: requestRevision,
      });
      const base = requestRevision
        ? "Revision requested. Only flagged controls are unlocked for editing."
        : "Control reviews saved.";
      setNotice(
        unsent > 0
          ? `${base} ${unsent} control${unsent === 1 ? " still needs" : "s still need"} an Approve / Request Revision decision.`
          : base
      );
      await loadData(sent);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to save auditor reviews."
      );
    } finally {
      setSavingReviews(false);
    }
  }

  async function handleFinalize(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId || !assessmentId) return;
    setFinalizeError(null);

    if (counts.pending > 0) {
      setFinalizeError(
        `${counts.pending} control(s) are still Pending review. Every control must be explicitly reviewed and saved before finalizing.`
      );
      return;
    }

    if (dirtyCount > 0) {
      setFinalizeError(unsavedMessage(dirtyCount));
      return;
    }

    if (auditorSummary.trim().length < 10) {
      setFinalizeError("Auditor summary must be at least 10 characters.");
      return;
    }
    if (!confirmIrreversible) {
      setFinalizeError("Please confirm that finalization is irreversible.");
      return;
    }

    setFinalizing(true);
    try {
      await assessmentApi.finalize(orgId, assessmentId, {
        auditor_summary: auditorSummary.trim(),
      });
      setFinalizeOpen(false);
      setNotice("Assessment approved and permanently finalized.");
      await loadData();
    } catch (err) {
      setFinalizeError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to finalize assessment."
      );
    } finally {
      setFinalizing(false);
    }
  }

  const isReviewable = assessment?.status === "submitted";

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* Header */}
        <header className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/auditor"
                className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Auditor Queue
              </Link>
              {assessment && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  {assessment.status}
                </span>
              )}
              {controls.length > 0 && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                    counts.pending > 0
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                      : "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                  }`}
                >
                  Reviewed {controls.length - counts.pending} / {controls.length}
                </span>
              )}
            </div>
            <h1 className="font-display text-2xl font-bold text-white truncate flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-amber-400 shrink-0" />
              {assessment?.title ?? "Auditor Review"}
            </h1>
            {assessment && (
              <p className="text-xs text-gray-400 font-mono">
                Period {assessment.period_start} → {assessment.period_end} ·{" "}
                {controls.length} controls
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </button>

            {assessment?.status === "finalized" && (
              <Link
                href={`/assessments/${encodeURIComponent(assessment.id)}/report`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                <FileBarChart2 className="w-3.5 h-3.5" />
                View Gap Report
              </Link>
            )}

            {isReviewable && (
              <>
                <button
                  type="button"
                  onClick={() => void handleSaveReviews(false)}
                  disabled={savingReviews}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.06] px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/[0.12] disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Reviews
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveReviews(true)}
                  disabled={savingReviews}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                >
                  Request Revision
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (dirtyCount > 0) {
                      setError(unsavedMessage(dirtyCount));
                      return;
                    }
                    setFinalizeError(null);
                    setFinalizeOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 text-black px-4 py-2 text-xs font-bold hover:bg-emerald-400 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Approve &amp; Finalize
                </button>
              </>
            )}
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div className="flex items-start justify-between gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Assessment Scope Panel */}
        {assessment && (
          <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-300 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#B19EEF]" />
                Assessment Scope — In-Scope Assets ({assetSnapshots.length})
              </h2>
            </div>

            {excludedProdAssets.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3 space-y-2"
              >
                <div className="flex items-start gap-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    {excludedProdAssets.length} active production asset(s) are
                    excluded from this assessment&apos;s scope
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {excludedProdAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="rounded-lg border border-amber-500/25 bg-black/30 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="font-semibold text-white truncate">
                        {asset.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-gray-300">
                        <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5">
                          CIA {Number(asset.cia_impact_score).toFixed(1)}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 ${
                            asset.open_findings_count > 0
                              ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                              : "border-white/10 bg-white/[0.04] text-gray-400"
                          }`}
                        >
                          {asset.open_findings_count} open
                        </span>
                        {asset.high_or_critical_findings_count > 0 && (
                          <span className="rounded border border-red-500/45 bg-red-500/20 px-1.5 py-0.5 font-semibold text-red-200">
                            {asset.high_or_critical_findings_count} high/crit
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {assetSnapshots.length === 0 ? (
              <p className="text-xs text-gray-500 italic">
                No assets are in scope for this assessment.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {assetSnapshots.map((snap, idx) => {
                  const openCount = snap.open_findings_count ?? 0;
                  return (
                    <div
                      key={snap.id ?? `${snap.asset_id}-${idx}`}
                      className="rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2 text-xs space-y-1"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-white truncate">
                          {snap.name ?? snap.asset_name ?? snap.asset_id}
                        </span>
                        <span
                          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-mono font-semibold ${
                            openCount > 0
                              ? "border-red-500/45 bg-red-500/15 text-red-300"
                              : "border-white/10 bg-white/[0.04] text-gray-400"
                          }`}
                        >
                          {openCount} findings
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-gray-400">
                        <span>{snap.asset_type.replace(/_/g, " ")}</span>
                        <span>·</span>
                        <span>{snap.environment ?? "—"}</span>
                        <span>·</span>
                        <span>CIA {Number(snap.cia_impact_score).toFixed(1)}</span>
                        <span>·</span>
                        <span className="text-gray-300">
                          {snap.latest_scan_score !== null &&
                          snap.latest_scan_score !== undefined
                            ? `Scan ${Number(snap.latest_scan_score).toFixed(0)}`
                            : "No scan"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Flag Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", "All", counts.all],
              ["conflicts", "Conflicts", counts.conflicts],
              ["unverified", "Unverified", counts.unverified],
              ["stale", "Stale", counts.stale],
              ["pending", "Pending", counts.pending],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFlagFilter(key)}
              className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors ${
                flagFilter === key
                  ? "border-amber-400/60 bg-amber-500/20 text-white"
                  : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white"
              }`}
            >
              {label}{" "}
              <span className="ml-1 text-[10px] opacity-75">{count}</span>
            </button>
          ))}
        </div>

        {/* Control Review List */}
        {loading && !assessment ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-14 text-center text-sm text-gray-400">
            Loading controls for review...
          </div>
        ) : filteredControls.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-[#0a0d14]/60 p-12 text-center text-sm text-gray-400">
            No controls match this filter.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredControls.map((ctrl) => {
              const ca = ctrl.controlAssessment;
              const flags: VerificationFlag[] = Array.isArray(ca.flags_json)
                ? ca.flags_json
                : [];
              const d = drafts[ctrl.id] ?? serverDraft(ctrl);

              return (
                <article
                  key={ctrl.id}
                  className={`rounded-2xl border p-5 space-y-4 ${
                    flags.includes("EVIDENCE_CONFLICT")
                      ? "border-red-500/45 bg-[#0e090b]/90"
                      : "border-white/10 bg-[#0a0d14]/85"
                  }`}
                >
                  {/* Control Heading + Claimed vs Effective */}
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md border border-[#B19EEF]/35 bg-[#B19EEF]/15 px-2 py-0.5 text-[11px] font-mono font-bold text-[#d3c8fa]">
                          {ctrl.code}
                        </span>
                        <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-gray-300">
                          {ctrl.domain_code}
                        </span>
                        {flags.map((flag) => (
                          <span
                            key={flag}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold ${
                              flag === "EVIDENCE_CONFLICT"
                                ? "border-red-500/45 bg-red-500/15 text-red-300"
                                : flag === "UNVERIFIED_CLAIM"
                                  ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                                  : "border-orange-500/45 bg-orange-500/15 text-orange-300"
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {flag}
                          </span>
                        ))}
                      </div>
                      <h2 className="text-base font-bold text-white">
                        {ctrl.title}
                      </h2>
                      <p className="text-xs text-gray-400">
                        {ctrl.plain_question}
                      </p>
                      {!ca.is_applicable && (
                        <p className="text-xs text-sky-300 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 inline-block mt-1">
                          Marked N/A: {ca.na_justification || "No justification"}
                        </p>
                      )}
                      {(ca.contributor_note ?? "").trim().length > 0 && (
                        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 mt-1.5 space-y-0.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            Implementation Notes
                          </div>
                          <p className="text-xs text-gray-200 whitespace-pre-wrap break-words">
                            {ca.contributor_note}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-center min-w-[78px]">
                        <div className="text-[9px] uppercase tracking-wider text-gray-500">
                          Claimed
                        </div>
                        <div className="text-base font-bold tabular-nums text-white">
                          {ca.claimed_maturity ?? "N/A"}
                        </div>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-center min-w-[78px]">
                        <div className="text-[9px] uppercase tracking-wider text-gray-500">
                          Effective
                        </div>
                        <div
                          className={`text-base font-bold tabular-nums ${
                            ca.effective_maturity !== null &&
                            ca.claimed_maturity !== null &&
                            ca.effective_maturity < ca.claimed_maturity
                              ? "text-amber-300"
                              : "text-emerald-300"
                          }`}
                        >
                          {ca.effective_maturity !== null
                            ? Number(ca.effective_maturity).toFixed(2)
                            : "—"}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Linked Scan Findings */}
                  {ctrl.openScanFindings?.length > 0 && (
                    <div className="rounded-xl border border-red-500/35 bg-red-500/[0.07] p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-200">
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                        Open Asset Scan Findings ({ctrl.openScanFindings.length})
                      </div>
                      {ctrl.openScanFindings.map((f) => (
                        <div
                          key={f.id}
                          className="text-xs text-gray-200 flex items-center justify-between gap-2 bg-black/30 rounded-lg px-3 py-1.5"
                        >
                          <span>
                            <span className="uppercase font-mono text-[10px] text-red-300 mr-2">
                              {f.severity}
                            </span>
                            {f.title}
                          </span>
                          <span className="font-mono text-[10px] text-gray-500">
                            {f.control_code}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Linked Evidence with Inline Download + Verify / Reject */}
                  <div className="space-y-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                      Linked Evidence ({ctrl.linkedEvidence?.length ?? 0})
                    </h3>
                    {(!ctrl.linkedEvidence || ctrl.linkedEvidence.length === 0) ? (
                      <p className="text-xs text-gray-500 italic">
                        No evidence attached to this control.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {ctrl.linkedEvidence.map((ev) => (
                          <div
                            key={ev.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-white truncate">
                                  {ev.title}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.2 text-[9px] font-semibold uppercase ${
                                    ev.auditor_status === "verified"
                                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                      : ev.auditor_status === "rejected"
                                        ? "border-red-500/35 bg-red-500/15 text-red-300"
                                        : "border-amber-500/35 bg-amber-500/15 text-amber-300"
                                  }`}
                                >
                                  {ev.auditor_status}
                                </span>
                                {(ev.is_expired ?? ev.expires_at < todayIso()) && (
                                  <span className="rounded-full border border-red-500/40 bg-red-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-red-300">
                                    Expired
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono text-gray-500 mt-0.5">
                                {ev.doc_type} · {ev.sha256_hash.slice(0, 12)}… ·
                                exp {ev.expires_at}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleDownloadEvidence(ev.id)}
                                disabled={downloadingId === ev.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/[0.1] cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                Download
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleVerifyEvidence(ev.id)}
                                title={ev.uploaded_by === user?.id ? "You uploaded this file, so another auditor has to verify or reject it." : undefined}
                                disabled={
                                  evBusyId === ev.id ||
                                  ev.auditor_status === "verified" ||
                                  ev.uploaded_by === user?.id
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                Verify
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectEvTarget({
                                    id: ev.id,
                                    title: ev.title,
                                  });
                                  setRejectEvNote(ev.auditor_note ?? "");
                                  setRejectEvError(null);
                                }}
                                title={ev.uploaded_by === user?.id ? "You uploaded this file, so another auditor has to verify or reject it." : undefined}
                                disabled={evBusyId === ev.id || ev.uploaded_by === user?.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/15 px-2.5 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-40 cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" />
                                Reject
                              </button>
                              {ev.uploaded_by === user?.id && (
                                <span className="text-[10px] text-gray-400 max-w-[180px]">
                                  You uploaded this file, so another auditor has to verify or reject it.
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Per-control Decision, Comment & R5 Override */}
                  <div className="rounded-xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                        Auditor Decision
                        {d.dirty && (
                          <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[9px] font-semibold normal-case tracking-normal text-amber-300">
                            Unsaved
                          </span>
                        )}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            !isReviewable ||
                            (ca.auditor_review_status ?? "pending") !== "pending"
                          }
                          onClick={() =>
                            updateDraft(ctrl.id, { status: "pending" })
                          }
                          className={`rounded-full border px-3 py-1 text-[11px] font-semibold cursor-pointer ${
                            d.status === "pending"
                              ? "border-white/35 bg-white/[0.12] text-white"
                              : "border-white/10 bg-white/[0.03] text-gray-400"
                          } disabled:opacity-50`}
                        >
                          Pending (Unreviewed)
                        </button>
                        <button
                          type="button"
                          disabled={!isReviewable}
                          onClick={() =>
                            updateDraft(ctrl.id, { status: "approved" })
                          }
                          className={`rounded-full border px-3 py-1 text-[11px] font-semibold cursor-pointer ${
                            d.status === "approved"
                              ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                              : "border-white/10 bg-white/[0.03] text-gray-400"
                          } disabled:opacity-50`}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={!isReviewable}
                          onClick={() =>
                            updateDraft(ctrl.id, {
                              status: "revision_required",
                            })
                          }
                          className={`rounded-full border px-3 py-1 text-[11px] font-semibold cursor-pointer ${
                            d.status === "revision_required"
                              ? "border-amber-500/50 bg-amber-500/20 text-amber-200"
                              : "border-white/10 bg-white/[0.03] text-gray-400"
                          } disabled:opacity-50`}
                        >
                          Request Revision
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      disabled={!isReviewable}
                      value={d.comment}
                      onChange={(e) =>
                        updateDraft(ctrl.id, { comment: e.target.value })
                      }
                      placeholder={
                        d.status === "revision_required"
                          ? "Mandatory comment explaining required changes..."
                          : "Optional auditor note..."
                      }
                      className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-400/60 disabled:opacity-60"
                    />

                    {/* Optional R5 Override Maturity */}
                    <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-2.5 pt-1">
                      <select
                        disabled={!isReviewable}
                        value={d.overrideMaturity}
                        onChange={(e) =>
                          updateDraft(ctrl.id, {
                            overrideMaturity: e.target.value,
                          })
                        }
                        className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60 disabled:opacity-60"
                      >
                        <option value="" className="bg-[#0b0e16]">
                          No R5 Override
                        </option>
                        {[1, 2, 3, 4, 5].map((lvl) => (
                          <option
                            key={lvl}
                            value={String(lvl)}
                            className="bg-[#0b0e16]"
                          >
                            Override → {lvl}.0
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        disabled={!isReviewable || d.overrideMaturity === ""}
                        value={d.overrideReason}
                        onChange={(e) =>
                          updateDraft(ctrl.id, {
                            overrideReason: e.target.value,
                          })
                        }
                        placeholder="R5 override reason (min 15 chars required when overriding)"
                        className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#B19EEF]/60 disabled:opacity-40"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Reject Evidence Modal */}
      {rejectEvTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-bold text-white">
                  Reject Evidence
                </h2>
                <p className="text-xs text-gray-400">{rejectEvTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setRejectEvTarget(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {rejectEvError && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {rejectEvError}
              </div>
            )}
            <form onSubmit={handleRejectEvidenceSubmit} className="space-y-3">
              <textarea
                rows={3}
                value={rejectEvNote}
                onChange={(e) => setRejectEvNote(e.target.value)}
                placeholder="Reason for rejection (min 5 characters)..."
                className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-red-500/60"
                required
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectEvTarget(null)}
                  className="rounded-xl border border-white/15 px-3.5 py-2 text-xs text-gray-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={evBusyId === rejectEvTarget.id}
                  className="rounded-xl bg-red-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-400 cursor-pointer"
                >
                  Reject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Approve & Finalize Drawer */}
      {finalizeOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFinalizeOpen(false);
          }}
        >
          <div className="w-full max-w-md h-full bg-[#0a0d14] border-l border-white/15 p-6 flex flex-col justify-between shadow-2xl">
            <div className="space-y-5">
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-emerald-400">
                    Irreversible Action
                  </span>
                  <h2 className="text-xl font-bold text-white mt-0.5">
                    Approve &amp; Finalize
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setFinalizeOpen(false)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100 leading-relaxed">
                Finalizing freezes all control scores, evidence snapshots, and
                domain rollups permanently. Linked evidence artifacts become
                locked against deletion.
              </div>

              {counts.pending > 0 && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/15 p-3.5 text-xs text-red-100 leading-relaxed"
                >
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>
                    {counts.pending} control(s) are still Pending review. Every
                    control must be explicitly reviewed and saved before
                    finalizing.
                  </span>
                </div>
              )}

              {finalizeError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
                >
                  {finalizeError}
                </div>
              )}

              <form
                id="finalize-form"
                onSubmit={handleFinalize}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-gray-300">
                    Auditor Executive Summary (min 10 chars) *
                  </label>
                  <textarea
                    rows={6}
                    value={auditorSummary}
                    onChange={(e) => setAuditorSummary(e.target.value)}
                    placeholder="Summarize the audit scope, key findings, accepted overrides, and overall security posture..."
                    className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500/60"
                    required
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmIrreversible}
                    onChange={(e) => setConfirmIrreversible(e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    I confirm this review is complete, Separation of Duties
                    applies, and finalization cannot be undone.
                  </span>
                </label>
              </form>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => setFinalizeOpen(false)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="finalize-form"
                disabled={
                  finalizing ||
                  counts.pending > 0 ||
                  auditorSummary.trim().length < 10 ||
                  !confirmIrreversible
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 text-black px-5 py-2 text-xs font-bold hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {finalizing ? "Finalizing..." : "Finalize Assessment"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AuditorReviewPage() {
  return (
    <ProtectedRoute>
      <AuditorReviewContent />
    </ProtectedRoute>
  );
}
