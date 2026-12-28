"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileBarChart2,
  FileWarning,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Undo2,
} from "lucide-react";
import Modal from "../../components/Modal";
import ProtectedRoute from "../../components/ProtectedRoute";
import RenewalList from "../../components/RenewalList";
import { useOrg } from "../../context/OrgContext";
import {
  ApiError,
  assessmentApi,
  assetApi,
  type AssessmentAssetSnapshot,
  type AssessmentControlItem,
  type AssessmentDomainResult,
  type AssessmentStatus,
  type AssessmentSummary,
  type ControlAssessmentRecord,
  type NeedsFreshEvidenceEntry,
  type OrgAsset,
  type SaveControlPayload,
} from "../../lib/apiClient";
import ControlCard, { type ControlSaveView } from "./components/ControlCard";
import EvidencePickerDrawer from "./components/EvidencePickerDrawer";
import ScopingPanel from "./components/ScopingPanel";

const DOMAIN_META: Array<{ code: string; name: string }> = [
  { code: "GV", name: "Govern" },
  { code: "ID", name: "Identify" },
  { code: "PR", name: "Protect" },
  { code: "DE", name: "Detect" },
  { code: "RS", name: "Respond" },
  { code: "RC", name: "Recover" },
];

const STATUS_BADGE: Record<AssessmentStatus, { label: string; cls: string }> = {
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

type RoleFilter = "all" | "mine" | "technical" | "governance" | "business";

function isUnconfirmed(c: AssessmentControlItem): boolean {
  return c.controlAssessment.carried_over_unconfirmed === true;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function listCodes(ids: unknown, codeById: Map<string, string>): string {
  if (!Array.isArray(ids)) return "";
  return ids
    .filter((id): id is string => typeof id === "string")
    .map((id) => codeById.get(id) ?? id)
    .join(", ");
}

// Plain-words text for the 422 the server returns when submit is blocked
function describeSubmitError(
  err: unknown,
  controls: AssessmentControlItem[]
): string {
  if (!(err instanceof ApiError)) return "Failed to submit assessment.";
  const d = err.details;
  if (err.code !== "INCOMPLETE_ASSESSMENT" || !d || typeof d !== "object") {
    return `${err.code}: ${err.message}`;
  }
  const codeById = new Map(controls.map((c) => [c.id, c.code]));
  const details = d as Record<string, unknown>;
  const parts: string[] = [];
  const add = (key: string, text: string) => {
    const ids = details[key];
    if (Array.isArray(ids) && ids.length > 0) {
      parts.push(`${text}: ${listCodes(ids, codeById)}.`);
    }
  };
  add(
    "unconfirmed_carried_over",
    "These carried-over controls still need to be confirmed (press Confirm, or change the answer)"
  );
  add("missing_claimed_maturity", "These controls have no answer yet");
  add(
    "missing_na_justification",
    "These Not Applicable controls need a justification"
  );
  return parts.length > 0
    ? `The assessment was not submitted. ${parts.join(" ")}`
    : `${err.code}: ${err.message}`;
}

function isControlAnswered(c: AssessmentControlItem): boolean {
  const ca = c.controlAssessment;
  if (!ca.is_applicable) {
    return Boolean((ca.na_justification ?? "").trim().length > 0);
  }
  return ca.claimed_maturity !== null && ca.claimed_maturity !== undefined;
}

interface SaveEntry {
  orgId: string;
  assessmentId: string;
  controlId: string;
  code: string;
  payload: SaveControlPayload;
  rev: number;
  savedRev: number;
  inFlight: boolean;
  // Sticky until a save that carried it succeeds; edits replace payload but never this
  confirm: boolean;
  error: string | null;
  reported: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

function saveKey(orgId: string, assessmentId: string, controlId: string) {
  return `${orgId}:${assessmentId}:${controlId}`;
}

function WorkspaceContent() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const assessmentId = Array.isArray(params?.id) ? params.id[0] : params?.id ?? "";
  const { user, activeOrg, role } = useOrg();

  const isLeadOrAdmin = role === "org_admin" || role === "security_lead";
  // Same rule as the server's contributor check
  function canEditControl(item: AssessmentControlItem): boolean {
    if (role === "org_admin" || role === "security_lead") return true;
    if (role !== "contributor") return false;
    const assignedTo = item.controlAssessment.assigned_to;
    const tag = activeOrg?.audience_tag ?? null;
    return (
      (user?.id != null && assignedTo === user.id) ||
      (tag !== null && tag === item.audience_tag) ||
      (assignedTo === null && tag === null)
    );
  }

  const [assessment, setAssessment] = useState<AssessmentSummary | null>(null);
  const [domains, setDomains] = useState<AssessmentDomainResult[]>([]);
  const [controls, setControls] = useState<AssessmentControlItem[]>([]);
  const [assetSnapshots, setAssetSnapshots] = useState<AssessmentAssetSnapshot[]>([]);
  const [needsFresh, setNeedsFresh] = useState<NeedsFreshEvidenceEntry[]>([]);
  const [activeAssets, setActiveAssets] = useState<OrgAsset[]>([]);
  const [activeAssetsLoaded, setActiveAssetsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedDomain, setSelectedDomain] = useState<string>("GV");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [submitting, setSubmitting] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  // Evidence picker drawer target
  const [pickerControlId, setPickerControlId] = useState<string | null>(null);

  // Autosave queue (truth lives in the ref; saveView mirrors it for rendering)
  const queueRef = useRef(new Map<string, SaveEntry>());
  const scopeRef = useRef({ orgId: "", assessmentId: "" });
  const visibleRef = useRef(new Set<string>());
  const [saveView, setSaveView] = useState<Record<string, ControlSaveView>>({});

  // The page is remounted per organization and assessment; seq drops superseded or late loads
  const aliveRef = useRef(true);
  const loadSeq = useRef(0);
  // Records returned by saves, so an older load response cannot put an older answer back
  const saveCounter = useRef(0);
  const savedRecords = useRef(
    new Map<string, { record: ControlAssessmentRecord; n: number }>()
  );
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const activeOrgId = activeOrg?.id;
  const activeOrgAudienceTag = activeOrg?.audience_tag;

  const loadWorkspace = useCallback(async () => {
    if (!activeOrgId || !assessmentId) return;
    const seq = ++loadSeq.current;
    const current = () => aliveRef.current && seq === loadSeq.current;
    const startedAt = saveCounter.current;
    setLoading(true);
    setError(null);
    try {
      const [res, assetsRes] = await Promise.all([
        assessmentApi.get(activeOrgId, assessmentId),
        assetApi.list(activeOrgId, "active").catch(() => null),
      ]);
      if (!current()) return;
      setAssessment(res.assessment);
      setNeedsFresh(
        Array.isArray(res.needsFreshEvidence) ? res.needsFreshEvidence : []
      );
      setDomains(Array.isArray(res.domains) ? res.domains : []);
      setControls(
        (Array.isArray(res.controls) ? res.controls : []).map((c) => {
          const saved = savedRecords.current.get(c.id);
          return saved && saved.n > startedAt
            ? { ...c, controlAssessment: saved.record }
            : c;
        })
      );
      setAssetSnapshots(
        Array.isArray(res.assetSnapshots) ? res.assetSnapshots : []
      );
      setActiveAssets(assetsRes && Array.isArray(assetsRes.assets) ? assetsRes.assets : []);
      setActiveAssetsLoaded(assetsRes !== null);
    } catch (err) {
      if (!current()) return;
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to load assessment workspace."
      );
    } finally {
      if (current()) setLoading(false);
    }
  }, [activeOrgId, assessmentId]);

  useEffect(() => {
    if (!activeOrgId || !assessmentId) return;
    const seq = ++loadSeq.current;
    let cancelled = false;
    const current = () => !cancelled && aliveRef.current && seq === loadSeq.current;
    const startedAt = saveCounter.current;
    Promise.all([
      assessmentApi.get(activeOrgId, assessmentId),
      assetApi.list(activeOrgId, "active").catch(() => null),
    ])
      .then(([res, assetsRes]) => {
        if (!current()) return;
        setError(null);
        setAssessment(res.assessment);
        setNeedsFresh(
          Array.isArray(res.needsFreshEvidence) ? res.needsFreshEvidence : []
        );
        setDomains(Array.isArray(res.domains) ? res.domains : []);
        setControls(
          (Array.isArray(res.controls) ? res.controls : []).map((c) => {
            const saved = savedRecords.current.get(c.id);
            return saved && saved.n > startedAt
              ? { ...c, controlAssessment: saved.record }
              : c;
          })
        );
        setAssetSnapshots(
          Array.isArray(res.assetSnapshots) ? res.assetSnapshots : []
        );
        setActiveAssets(
          assetsRes && Array.isArray(assetsRes.assets) ? assetsRes.assets : []
        );
        setActiveAssetsLoaded(assetsRes !== null);
      })
      .catch((err) => {
        if (!current()) return;
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to load assessment workspace."
        );
      })
      .finally(() => {
        if (current()) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, assessmentId]);

  const orderedDomains = useMemo(() => {
    return DOMAIN_META.map((meta) => {
      const domainRows = controls.filter((c) => c.domain_code === meta.code);
      const answered = domainRows.filter(isControlAnswered).length;
      const conflicts = domainRows.filter((c) =>
        (c.controlAssessment.flags_json ?? []).includes("EVIDENCE_CONFLICT")
      ).length;
      const unverified = domainRows.filter((c) =>
        (c.controlAssessment.flags_json ?? []).includes("UNVERIFIED_CLAIM")
      ).length;
      const unconfirmed = domainRows.filter(isUnconfirmed).length;
      const result = domains.find((d) => d.domain_code === meta.code);
      return {
        ...meta,
        name: result?.domain_name ?? meta.name,
        total: domainRows.length,
        answered,
        conflicts,
        unverified,
        unconfirmed,
      };
    });
  }, [controls, domains]);

  const filteredControls = useMemo(() => {
    return controls.filter((c) => {
      if (selectedDomain && c.domain_code !== selectedDomain) return false;
      if (roleFilter === "mine") {
        return (
          c.controlAssessment.assigned_to === user?.id ||
          (activeOrgAudienceTag != null &&
            c.audience_tag === activeOrgAudienceTag)
        );
      }
      if (
        roleFilter === "technical" ||
        roleFilter === "governance" ||
        roleFilter === "business"
      ) {
        return c.audience_tag === roleFilter;
      }
      return true;
    });
  }, [controls, selectedDomain, roleFilter, user?.id, activeOrgAudienceTag]);

  const allAnswered = useMemo(() => {
    if (controls.length === 0) return false;
    return controls.every(isControlAnswered);
  }, [controls]);

  const totalAnswered = useMemo(
    () => controls.filter(isControlAnswered).length,
    [controls]
  );

  const unconfirmedCount = useMemo(
    () => controls.filter(isUnconfirmed).length,
    [controls]
  );

  const unsavedCount = Object.values(saveView).filter(
    (v) =>
      v.orgId === activeOrg?.id &&
      v.assessmentId === assessmentId &&
      v.phase !== "saved"
  ).length;

  const canSubmit =
    isLeadOrAdmin &&
    assessment != null &&
    (assessment.status === "draft" ||
      assessment.status === "revision_required") &&
    allAnswered &&
    unconfirmedCount === 0 &&
    unsavedCount === 0;

  const submitBlockers: string[] = [];
  if (unsavedCount > 0) {
    submitBlockers.push("Wait for pending saves to finish.");
  }
  if (unconfirmedCount > 0) {
    submitBlockers.push(
      `${plural(unconfirmedCount, "carried-over control still needs", "carried-over controls still need")} to be confirmed. Press Confirm on each one, or change its answer.`
    );
  }
  if (!allAnswered) {
    submitBlockers.push(
      "Answer all applicable controls (and justify N/A controls) before submitting."
    );
  }

  const canEditScoping =
    isLeadOrAdmin && assessment?.status === "draft";

  async function handleSaveScoping(payload: {
    scoping_answers: Record<string, boolean>;
    asset_ids: string[];
  }) {
    if (!activeOrg?.id || !assessmentId) return;
    await assessmentApi.updateScoping(activeOrg.id, assessmentId, payload);
    await loadWorkspace();
  }

  const publishSave = useCallback((e: SaveEntry) => {
    const phase: ControlSaveView["phase"] = e.error
      ? "failed"
      : e.inFlight
        ? "saving"
        : e.rev > e.savedRev
          ? "pending"
          : "saved";
    setSaveView((prev) => ({
      ...prev,
      [saveKey(e.orgId, e.assessmentId, e.controlId)]: {
        orgId: e.orgId,
        assessmentId: e.assessmentId,
        phase,
        error: e.error,
        payload: e.payload,
        confirming: e.confirm,
      },
    }));
  }, []);

  // One request in flight per control; edits made meanwhile coalesce into the next send
  const runSave = useCallback(
    async (e: SaveEntry) => {
      if (e.inFlight) return;
      e.inFlight = true;
      try {
        while (e.rev > e.savedRev) {
          const sentRev = e.rev;
          const sentConfirm = e.confirm;
          const sending: SaveControlPayload = sentConfirm
            ? { ...e.payload, confirm_carried_over: true }
            : e.payload;
          e.error = null;
          publishSave(e);
          try {
            const res = await assessmentApi.saveControl(
              e.orgId,
              e.assessmentId,
              e.controlId,
              sending
            );
            e.savedRev = sentRev;
            if (sentConfirm) e.confirm = false;
            if (e.reported) {
              const reported = e.reported;
              e.reported = null;
              setError((cur) => (cur === reported ? null : cur));
            }
            const scope = scopeRef.current;
            if (scope.orgId === e.orgId && scope.assessmentId === e.assessmentId) {
              savedRecords.current.set(e.controlId, {
                record: res.controlAssessment,
                n: ++saveCounter.current,
              });
              setControls((prev) =>
                prev.map((c) =>
                  c.id === e.controlId
                    ? { ...c, controlAssessment: res.controlAssessment }
                    : c
                )
              );
            }
          } catch (err) {
            // A newer edit supersedes the failed one and is sent next
            if (e.rev !== sentRev) continue;
            e.error =
              err instanceof ApiError
                ? `${err.code}: ${err.message}`
                : "Failed to auto-save control.";
            const scope = scopeRef.current;
            if (
              !visibleRef.current.has(e.controlId) &&
              scope.orgId === e.orgId &&
              scope.assessmentId === e.assessmentId
            ) {
              e.reported = `Could not save ${e.code}: ${e.error}`;
              setError(e.reported);
            }
            return;
          }
        }
      } finally {
        e.inFlight = false;
        publishSave(e);
      }
    },
    [publishSave]
  );

  const flushEntry = useCallback(
    (e: SaveEntry) => {
      if (e.timer) {
        clearTimeout(e.timer);
        e.timer = null;
      }
      if (!e.error && e.rev > e.savedRev) void runSave(e);
    },
    [runSave]
  );

  const handleFlushControl = useCallback(
    (controlId: string) => {
      for (const e of queueRef.current.values()) {
        if (e.controlId === controlId) flushEntry(e);
      }
    },
    [flushEntry]
  );

  function queueEdit(
    controlId: string,
    payload: SaveControlPayload,
    confirm: boolean
  ) {
    if (!assessment) return;
    const key = saveKey(assessment.organization_id, assessment.id, controlId);
    const entry: SaveEntry = queueRef.current.get(key) ?? {
      orgId: assessment.organization_id,
      assessmentId: assessment.id,
      controlId,
      code: controls.find((c) => c.id === controlId)?.code ?? controlId,
      payload,
      rev: 0,
      savedRev: 0,
      inFlight: false,
      confirm: false,
      error: null,
      reported: null,
      timer: null,
    };
    queueRef.current.set(key, entry);
    entry.payload = payload;
    entry.rev += 1;
    entry.error = null;
    if (confirm) entry.confirm = true;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    publishSave(entry);
    if (confirm) {
      // No debounce; if a request is already in flight the loop sends this next
      void runSave(entry);
    } else {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        void runSave(entry);
      }, 500);
    }
  }

  function handleEditControl(controlId: string, payload: SaveControlPayload) {
    queueEdit(controlId, payload, false);
  }

  function handleConfirmControl(controlId: string, payload: SaveControlPayload) {
    queueEdit(controlId, payload, true);
  }

  function handleRetryControl(controlId: string) {
    if (!assessment) return;
    const e = queueRef.current.get(
      saveKey(assessment.organization_id, assessment.id, controlId)
    );
    if (!e) return;
    e.error = null;
    void runSave(e);
  }

  // Switching assessment/org or leaving sends queued edits to the assessment they were made for
  useEffect(() => {
    scopeRef.current = { orgId: activeOrg?.id ?? "", assessmentId };
    const queue = queueRef.current;
    return () => {
      for (const e of queue.values()) flushEntry(e);
    };
  }, [activeOrg?.id, assessmentId, flushEntry]);

  useEffect(() => {
    visibleRef.current = new Set(filteredControls.map((c) => c.id));
  }, [filteredControls]);

  async function handleLinkEvidence(controlId: string, evidenceId: string) {
    if (!activeOrg?.id || !assessmentId) return;
    await assessmentApi.linkEvidence(
      activeOrg.id,
      assessmentId,
      controlId,
      evidenceId
    );
    await loadWorkspace();
  }

  async function handleUnlinkEvidence(controlId: string, evidenceId: string) {
    if (!activeOrg?.id || !assessmentId) return;
    await assessmentApi.unlinkEvidence(
      activeOrg.id,
      assessmentId,
      controlId,
      evidenceId
    );
    await loadWorkspace();
  }

  async function handleSubmitForReview() {
    if (!activeOrg?.id || !assessmentId || !canSubmit) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await assessmentApi.submit(activeOrg.id, assessmentId);
      setAssessment(res.assessment);
      const dropped = Array.isArray(res.dropped_assets) ? res.dropped_assets : [];
      setNotice(
        "Assessment submitted for independent auditor review. Asset snapshots are now frozen." +
          (dropped.length > 0
            ? ` These assets were retired since scoping and were left out of the audit: ${dropped.map((a) => a.name || a.id).join(", ")}.`
            : "")
      );
      await loadWorkspace();
    } catch (err) {
      setError(describeSubmitError(err, controls));
      if (err instanceof ApiError && err.code === "INCOMPLETE_ASSESSMENT") {
        await loadWorkspace();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDeleteDraft() {
    if (!activeOrg?.id || !assessment) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await assessmentApi.remove(activeOrg.id, assessment.id);
      router.push("/assessments");
    } catch (err) {
      if (!aliveRef.current) return;
      setDeleteError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to delete draft assessment."
      );
      setDeleting(false);
    }
  }

  async function handleConfirmWithdraw() {
    if (!activeOrg?.id || !assessment) return;
    setWithdrawing(true);
    setWithdrawError(null);
    setError(null);
    setNotice(null);
    try {
      await assessmentApi.withdraw(activeOrg.id, assessment.id);
      if (!aliveRef.current) return;
      setWithdrawOpen(false);
      setNotice(
        "Submission withdrawn. This assessment is back in Draft and any saved auditor decisions have been reset to Pending."
      );
      await loadWorkspace();
    } catch (err) {
      if (!aliveRef.current) return;
      setWithdrawError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to withdraw submission."
      );
    } finally {
      if (aliveRef.current) setWithdrawing(false);
    }
  }

  const pickerControl = useMemo(
    () => controls.find((c) => c.id === pickerControlId) ?? null,
    [controls, pickerControlId]
  );

  const st = assessment ? STATUS_BADGE[assessment.status] : null;

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-[1400px] mx-auto space-y-5">
        {/* Top Bar */}
        <header className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-5 flex flex-col lg:flex-row lg:flex-wrap lg:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/assessments"
                className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Assessments
              </Link>
              {st && (
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${st.cls}`}
                >
                  {st.label}
                </span>
              )}
              {assessment?.overall_risk_tier && (
                <span className="inline-flex rounded-full border border-[#B19EEF]/35 bg-[#B19EEF]/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#d3c8fa]">
                  {assessment.overall_risk_tier}
                </span>
              )}
            </div>

            <h1 className="font-display text-2xl font-bold text-white truncate">
              {assessment?.title ?? "Assessment Workspace"}
            </h1>
            {assessment && (
              <p className="text-xs text-gray-400 font-mono">
                {assessment.period_start} → {assessment.period_end} · Answered{" "}
                <span className="text-white font-semibold">
                  {totalAnswered}/{controls.length}
                </span>{" "}
                controls
                {unconfirmedCount > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="text-amber-300 font-semibold">
                      {plural(unconfirmedCount, "control", "controls")} to confirm
                    </span>
                  </>
                )}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadWorkspace()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              Refresh
            </button>

            {role === "auditor" &&
              assessment?.status === "submitted" &&
              activeOrg && (
                <Link
                  href={`/auditor/${encodeURIComponent(assessment.id)}?orgId=${encodeURIComponent(activeOrg.id)}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Open in Auditor Review
                </Link>
              )}

            {assessment?.status === "finalized" && (
              <Link
                href={`/assessments/${encodeURIComponent(assessment.id)}/report`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                <FileBarChart2 className="w-4 h-4" />
                View Final Report
              </Link>
            )}

            {isLeadOrAdmin && assessment?.status === "draft" && (
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Draft
              </button>
            )}

            {isLeadOrAdmin && assessment?.status === "submitted" && (
              <button
                type="button"
                onClick={() => {
                  setWithdrawError(null);
                  setWithdrawOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Withdraw Submission
              </button>
            )}

            {isLeadOrAdmin &&
              assessment &&
              (assessment.status === "draft" ||
                assessment.status === "revision_required") && (
                <button
                  type="button"
                  onClick={() => void handleSubmitForReview()}
                  disabled={!canSubmit || submitting}
                  title={
                    submitBlockers[0] ??
                    "Submit assessment for independent auditor review"
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-xs font-semibold hover:bg-gray-200 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submitting
                    ? "Submitting..."
                    : "Submit for Auditor Review"}
                </button>
              )}

            {unsavedCount > 0 && (
              <span className="text-[11px] text-amber-300">
                {unsavedCount} control{unsavedCount === 1 ? "" : "s"} with
                unsaved or failed saves
              </span>
            )}
          </div>

          {isLeadOrAdmin &&
            assessment &&
            (assessment.status === "draft" ||
              assessment.status === "revision_required") &&
            submitBlockers.length > 0 && (
              <ul
                className="basis-full list-disc pl-5 space-y-0.5 text-[11px] text-amber-200 lg:text-right lg:list-none lg:pl-0"
                aria-label="Why submit is unavailable"
              >
                {submitBlockers.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
        </header>

        {needsFresh.length > 0 && (
          <section
            aria-label="Needs fresh evidence"
            className="rounded-2xl border border-orange-500/35 bg-orange-500/[0.07] p-4 space-y-3"
          >
            <div className="flex items-start gap-2.5">
              <FileWarning className="w-4 h-4 text-orange-300 shrink-0 mt-0.5" />
              <div className="text-xs text-orange-100 space-y-1">
                <h2 className="text-sm font-semibold text-orange-200">
                  Needs fresh evidence ({needsFresh.length})
                </h2>
                <p>
                  These files were linked in the earlier audit but are expired
                  or were rejected, so they were not carried over. Upload new
                  evidence in the{" "}
                  <Link href="/evidence" className="underline">
                    Evidence Vault
                  </Link>{" "}
                  and link it to the controls below. An entry disappears once
                  its controls have valid evidence.
                </p>
              </div>
            </div>
            <div className="max-h-64 overflow-y-auto pr-1">
              <RenewalList entries={needsFresh} />
            </div>
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {loading && !assessment ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-16 text-center text-sm text-gray-400">
            Loading 6-function NIST CSF 2.0 workspace...
          </div>
        ) : !assessment ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-16 text-center text-sm text-gray-400">
            Assessment not found or you do not have access in this organization.
          </div>
        ) : (
          <>
            {/* Collapsible Scoping Panel */}
            {activeOrg && (
              <ScopingPanel
                orgId={activeOrg.id}
                assessmentId={assessment.id}
                scopingAnswers={assessment.scoping_answers_json ?? {}}
                activeAssets={activeAssets}
                activeAssetsLoaded={activeAssetsLoaded}
                assetSnapshots={assetSnapshots}
                canEdit={canEditScoping}
                readOnlyReason={
                  assessment.status !== "draft"
                    ? `Assessment is ${assessment.status.replace("_", " ")}`
                    : !isLeadOrAdmin
                      ? "Admin or Security Lead only"
                      : null
                }
                onSaveScoping={handleSaveScoping}
                onScansComplete={loadWorkspace}
              />
            )}

            {/* Main 2-column Layout: Left 6-Function Sidebar + Right Control Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-5 items-start">
              {/* Left Sidebar */}
              <aside className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-4 space-y-4 lg:sticky lg:top-24">
                <div className="space-y-1.5">
                  <h2 className="text-[11px] font-semibold uppercase tracking-widest text-gray-400 px-1">
                    NIST CSF 2.0 Functions
                  </h2>
                  <div className="space-y-1.5">
                    {orderedDomains.map((d) => {
                      const active = selectedDomain === d.code;
                      return (
                        <button
                          key={d.code}
                          type="button"
                          onClick={() => setSelectedDomain(d.code)}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                            active
                              ? "border-[#B19EEF]/60 bg-[#B19EEF]/18 text-white"
                              : "border-white/[0.06] bg-white/[0.02] text-gray-300 hover:border-white/20"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#d3c8fa]">
                                {d.code}
                              </span>
                              <span className="text-xs font-semibold truncate">
                                {d.name}
                              </span>
                            </div>
                            <span className="text-[11px] font-mono text-gray-400 shrink-0">
                              {d.answered}/{d.total}
                            </span>
                          </div>

                          {(d.conflicts > 0 ||
                            d.unverified > 0 ||
                            d.unconfirmed > 0) && (
                            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                              {d.conflicts > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-red-300">
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  {d.conflicts} conflict
                                </span>
                              )}
                              {d.unverified > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-amber-300">
                                  {d.unverified} unverified
                                </span>
                              )}
                              {d.unconfirmed > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-sky-300">
                                  {d.unconfirmed} to confirm
                                </span>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Role / Audience Filter Pills */}
                <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                  <h3 className="text-[11px] font-semibold uppercase tracking-widest text-gray-400 px-1">
                    Filter Controls
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ["all", "All"],
                        ["mine", "My Assigned"],
                        ["technical", "Technical"],
                        ["governance", "Governance"],
                        ["business", "Business"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRoleFilter(key)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                          roleFilter === key
                            ? "border-[#B19EEF]/60 bg-[#B19EEF]/20 text-white"
                            : "border-white/10 bg-white/[0.02] text-gray-400 hover:text-white"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </aside>

              {/* Main Control Panel */}
              <div className="space-y-4 min-w-0">
                {filteredControls.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/15 bg-[#0a0d14]/60 p-12 text-center text-sm text-gray-400">
                    No controls match the selected function and role filter.
                  </div>
                ) : (
                  filteredControls.map((item) => (
                    <ControlCard
                      key={item.id}
                      orgId={activeOrg?.id ?? ""}
                      assessmentStatus={assessment.status}
                      item={item}
                      canEditRole={canEditControl(item)}
                      viewOnlyNote={
                        role === "contributor" && !canEditControl(item)
                          ? item.controlAssessment.assigned_to
                            ? "Assigned to someone else - view only"
                            : "Not in your audience - view only"
                          : null
                      }
                      save={
                        saveView[
                          saveKey(assessment.organization_id, assessment.id, item.id)
                        ]
                      }
                      onEdit={handleEditControl}
                      onConfirm={handleConfirmControl}
                      onFlush={handleFlushControl}
                      onRetry={handleRetryControl}
                      onOpenEvidencePicker={(ctrl) => setPickerControlId(ctrl.id)}
                      onUnlinkEvidence={handleUnlinkEvidence}
                    />
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Delete Draft Modal */}
      {deleteOpen && assessment && (
        <Modal
          title="Delete Draft Assessment"
          subtitle={`${assessment.title} (${assessment.period_start} → ${assessment.period_end})`}
          onClose={() => {
            if (!deleting) setDeleteOpen(false);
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
              onClick={() => setDeleteOpen(false)}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDeleteDraft()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-500 text-white px-4 py-2 text-xs font-semibold hover:bg-red-400 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deleting ? "Deleting..." : "Delete Draft"}
            </button>
          </div>
        </Modal>
      )}

      {/* Withdraw Submission Modal */}
      {withdrawOpen && assessment && (
        <Modal
          title="Withdraw Submission"
          subtitle={assessment.title}
          onClose={() => {
            if (!withdrawing) setWithdrawOpen(false);
          }}
        >
          <p className="text-xs text-gray-300 leading-relaxed">
            Withdrawing returns this assessment to Draft so you can edit
            controls and resubmit. Any auditor decisions already saved on
            controls will be reset to Pending.
          </p>
          {withdrawError && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              {withdrawError}
            </div>
          )}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={withdrawing}
              onClick={() => setWithdrawOpen(false)}
              className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={withdrawing}
              onClick={() => void handleConfirmWithdraw()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 text-black px-4 py-2 text-xs font-semibold hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {withdrawing ? "Withdrawing..." : "Withdraw Submission"}
            </button>
          </div>
        </Modal>
      )}

      {/* Evidence Picker Drawer */}
      {pickerControl && activeOrg && (
        <EvidencePickerDrawer
          open={Boolean(pickerControl)}
          orgId={activeOrg.id}
          controlCode={pickerControl.code}
          controlTitle={pickerControl.title}
          linkedEvidenceIds={(pickerControl.linkedEvidence ?? []).map(
            (e) => e.id
          )}
          onClose={() => setPickerControlId(null)}
          onLink={(evidenceId) =>
            handleLinkEvidence(pickerControl.id, evidenceId)
          }
          onUnlink={(evidenceId) =>
            handleUnlinkEvidence(pickerControl.id, evidenceId)
          }
        />
      )}
    </div>
  );
}

function WorkspaceGate() {
  const params = useParams<{ id: string }>();
  const { activeOrg } = useOrg();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id ?? "";
  return <WorkspaceContent key={`${activeOrg?.id ?? "none"}/${id}`} />;
}

export default function AssessmentWorkspacePage() {
  return (
    <ProtectedRoute>
      <WorkspaceGate />
    </ProtectedRoute>
  );
}
