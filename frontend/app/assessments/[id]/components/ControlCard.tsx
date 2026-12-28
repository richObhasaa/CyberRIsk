"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileCheck2,
  Loader2,
  Lock,
  MessageSquareWarning,
  Plus,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  ApiError,
  evidenceApi,
  type AssessmentControlItem,
  type AssessmentStatus,
  type SaveControlPayload,
  type VerificationFlag,
} from "../../../lib/apiClient";

const MATURITY_LABELS: Record<string, string> = {
  "1": "Initial",
  "2": "Repeatable",
  "3": "Defined",
  "4": "Managed",
  "5": "Optimizing",
};

const FLAG_META: Record<
  VerificationFlag,
  { label: string; cls: string; tip: string }
> = {
  EVIDENCE_CONFLICT: {
    label: "EVIDENCE_CONFLICT",
    cls: "border-red-500/45 bg-red-500/15 text-red-300",
    tip: "High-CIA asset has open high/critical scan finding contradicting Maturity ≥ 4 (capped at 2.0).",
  },
  UNVERIFIED_CLAIM: {
    label: "UNVERIFIED_CLAIM",
    cls: "border-amber-500/45 bg-amber-500/15 text-amber-300",
    tip: "Maturity ≥ 3 lacks fresh non-rejected evidence or a passing linked scan (capped at 2.5).",
  },
  STALE_EVIDENCE: {
    label: "STALE_EVIDENCE",
    cls: "border-orange-500/45 bg-orange-500/15 text-orange-300",
    tip: "One or more linked evidence artifacts expire before the assessment period end.",
  },
};

const SEVERITY_BADGE: Record<string, string> = {
  critical: "border-red-500/40 bg-red-500/15 text-red-300",
  high: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  medium: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  low: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

function getControlState(item: AssessmentControlItem) {
  return item.controlAssessment;
}

export interface ControlSaveView {
  orgId: string;
  assessmentId: string;
  phase: "pending" | "saving" | "saved" | "failed";
  error: string | null;
  payload: SaveControlPayload;
  // A save carrying confirm_carried_over is queued, in flight or waiting for Retry
  confirming: boolean;
}

interface ControlCardProps {
  orgId: string;
  assessmentStatus: AssessmentStatus;
  item: AssessmentControlItem;
  canEditRole: boolean;
  viewOnlyNote?: string | null;
  save: ControlSaveView | undefined;
  onEdit: (controlId: string, payload: SaveControlPayload) => void;
  onConfirm: (controlId: string, payload: SaveControlPayload) => void;
  onFlush: (controlId: string) => void;
  onRetry: (controlId: string) => void;
  onOpenEvidencePicker: (item: AssessmentControlItem) => void;
  onUnlinkEvidence: (controlId: string, evidenceId: string) => Promise<void>;
}

export default function ControlCard({
  orgId,
  assessmentStatus,
  item,
  canEditRole,
  viewOnlyNote,
  save,
  onEdit,
  onConfirm,
  onFlush,
  onRetry,
  onOpenEvidencePicker,
  onUnlinkEvidence,
}: ControlCardProps) {
  const ca = getControlState(item);
  const controlId = item.id;

  const isLockedApprovedInRevision =
    assessmentStatus === "revision_required" &&
    ca.auditor_review_status === "approved";

  const isEditable =
    canEditRole &&
    (assessmentStatus === "draft" ||
      (assessmentStatus === "revision_required" &&
        ca.auditor_review_status === "revision_required"));

  // Unsaved, in-flight or failed edits live in the page queue and outrank server values
  const hasLocalEdits = save !== undefined && save.phase !== "saved";
  const unsaved = hasLocalEdits ? save.payload : null;

  const [isApplicable, setIsApplicable] = useState<boolean>(
    unsaved?.is_applicable ?? ca.is_applicable
  );
  const [claimedMaturity, setClaimedMaturity] = useState<number | null>(
    unsaved ? (unsaved.claimed_maturity ?? null) : ca.claimed_maturity
  );
  const [naJustification, setNaJustification] = useState<string>(
    (unsaved ? unsaved.na_justification : ca.na_justification) ?? ""
  );
  const [contributorNote, setContributorNote] = useState<string>(
    (unsaved ? unsaved.contributor_note : ca.contributor_note) ?? ""
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  // Adopt server values only when nothing local is pending; the API trims text, so keep our own spacing
  const [prevSynced, setPrevSynced] = useState({
    hasLocalEdits,
    isApplicable: ca.is_applicable,
    claimedMaturity: ca.claimed_maturity,
    naJustification: ca.na_justification,
    contributorNote: ca.contributor_note,
  });
  if (
    prevSynced.hasLocalEdits !== hasLocalEdits ||
    prevSynced.isApplicable !== ca.is_applicable ||
    prevSynced.claimedMaturity !== ca.claimed_maturity ||
    prevSynced.naJustification !== ca.na_justification ||
    prevSynced.contributorNote !== ca.contributor_note
  ) {
    setPrevSynced({
      hasLocalEdits,
      isApplicable: ca.is_applicable,
      claimedMaturity: ca.claimed_maturity,
      naJustification: ca.na_justification,
      contributorNote: ca.contributor_note,
    });
    if (!hasLocalEdits) {
      setIsApplicable(ca.is_applicable);
      setClaimedMaturity(ca.claimed_maturity);
      if ((naJustification.trim() || null) !== (ca.na_justification || null)) {
        setNaJustification(ca.na_justification ?? "");
      }
      if ((contributorNote.trim() || null) !== (ca.contributor_note || null)) {
        setContributorNote(ca.contributor_note ?? "");
      }
    }
  }

  // Unmounting hands any debounced edit to the page queue right away
  useEffect(() => {
    return () => onFlush(controlId);
  }, [onFlush, controlId]);

  function scheduleSave(next: SaveControlPayload) {
    if (!isEditable) return;
    setSaveError(null);
    onEdit(controlId, next);
  }

  // The answer exactly as shown, including edits that are not saved yet
  function currentPayload(): SaveControlPayload {
    return {
      is_applicable: isApplicable,
      claimed_maturity: isApplicable ? claimedMaturity : null,
      na_justification: isApplicable ? null : naJustification.trim() || null,
      contributor_note: contributorNote.trim() || null,
    };
  }

  function handleConfirm() {
    if (!isEditable) return;
    setSaveError(null);
    onConfirm(controlId, currentPayload());
  }

  function handleSelectMaturity(level: number) {
    if (!isEditable) return;
    setIsApplicable(true);
    setClaimedMaturity(level);
    scheduleSave({
      is_applicable: true,
      claimed_maturity: level,
      na_justification: null,
      contributor_note: contributorNote.trim() || null,
    });
  }

  function handleSelectNA() {
    if (!isEditable) return;
    setIsApplicable(false);
    setClaimedMaturity(null);
    scheduleSave({
      is_applicable: false,
      claimed_maturity: null,
      na_justification: naJustification.trim() || null,
      contributor_note: contributorNote.trim() || null,
    });
  }

  function handleJustificationChange(val: string) {
    setNaJustification(val);
    scheduleSave({
      is_applicable: false,
      claimed_maturity: null,
      na_justification: val,
      contributor_note: contributorNote.trim() || null,
    });
  }

  function handleNoteChange(val: string) {
    setContributorNote(val);
    scheduleSave({
      is_applicable: isApplicable,
      claimed_maturity: isApplicable ? claimedMaturity : null,
      na_justification: isApplicable ? null : naJustification,
      contributor_note: val || null,
    });
  }

  async function handleDownload(evidenceId: string) {
    setDownloadingId(evidenceId);
    try {
      const res = await evidenceApi.download(orgId, evidenceId);
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    } catch {
      // Surface inline error briefly
      setSaveError("Failed to generate download link.");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleUnlink(evidenceId: string) {
    setUnlinkingId(evidenceId);
    setSaveError(null);
    try {
      await onUnlinkEvidence(controlId, evidenceId);
    } catch (err) {
      setSaveError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to unlink evidence."
      );
    } finally {
      setUnlinkingId(null);
    }
  }

  const flags: VerificationFlag[] = Array.isArray(ca.flags_json)
    ? ca.flags_json
    : [];
  const hasConflict = flags.includes("EVIDENCE_CONFLICT");
  const needsConfirm = ca.carried_over_unconfirmed === true;
  const confirming = save?.confirming === true && save.phase !== "failed";

  return (
    <article
      className={`rounded-2xl border p-5 sm:p-6 space-y-5 transition-colors ${
        hasConflict
          ? "border-red-500/40 bg-[#0d090b]/90"
          : ca.auditor_review_status === "revision_required"
            ? "border-amber-500/40 bg-[#0d0c09]/90"
            : "border-white/10 bg-[#0a0d14]/85"
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-md border border-[#B19EEF]/35 bg-[#B19EEF]/15 px-2 py-0.5 text-[11px] font-mono font-bold text-[#d3c8fa]">
              {item.code}
            </span>
            <span className="rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-300">
              {item.audience_tag}
            </span>

            {isLockedApprovedInRevision && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                <Lock className="w-3 h-3" />
                Approved — Locked
              </span>
            )}

            {needsConfirm && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/45 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300">
                Carried over - confirm
              </span>
            )}

            {flags.map((flag) => (
              <span
                key={flag}
                title={FLAG_META[flag].tip}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold ${FLAG_META[flag].cls}`}
              >
                <AlertTriangle className="w-3 h-3" />
                {FLAG_META[flag].label}
              </span>
            ))}
          </div>

          <h3 className="text-base sm:text-lg font-bold text-white leading-snug">
            {item.title}
          </h3>
          <p className="text-sm text-gray-300 leading-relaxed">
            {item.plain_question}
          </p>

          {/* Mapped NIST CSF 2.0 requirement tags */}
          {item.requirements?.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {item.requirements.map((req) => (
                <span
                  key={req.id}
                  title={req.title}
                  className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] font-mono text-gray-400"
                >
                  {req.code}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Live Save Indicator + Effective / Residual Readout */}
        <div className="shrink-0 flex sm:flex-col items-end gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium h-5">
            {(save?.phase === "pending" || save?.phase === "saving") && (
              <span className="inline-flex items-center gap-1 text-sky-300">
                <Loader2 className="w-3 h-3 animate-spin" />
                Saving...
              </span>
            )}
            {save?.phase === "saved" && (
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <Check className="w-3 h-3" />
                Saved
              </span>
            )}
            {save?.phase === "failed" && (
              <span className="inline-flex items-center gap-1.5 text-red-300">
                <AlertTriangle className="w-3 h-3" />
                Save failed
                <button
                  type="button"
                  onClick={() => {
                    setSaveError(null);
                    onRetry(controlId);
                  }}
                  className="rounded-md border border-red-500/40 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-200 hover:bg-red-500/25 cursor-pointer"
                >
                  Retry
                </button>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-center min-w-[72px]">
              <div className="text-[9px] uppercase tracking-wider text-gray-500">
                Effective
              </div>
              <div
                className={`text-sm font-bold tabular-nums ${
                  ca.effective_maturity !== null &&
                  ca.claimed_maturity !== null &&
                  ca.effective_maturity < ca.claimed_maturity
                    ? "text-amber-300"
                    : "text-white"
                }`}
              >
                {ca.effective_maturity !== null &&
                ca.effective_maturity !== undefined
                  ? Number(ca.effective_maturity).toFixed(2)
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-center min-w-[72px]">
              <div className="text-[9px] uppercase tracking-wider text-gray-500">
                Residual
              </div>
              <div className="text-sm font-bold tabular-nums text-white">
                {ca.residual_score !== null && ca.residual_score !== undefined
                  ? Number(ca.residual_score).toFixed(2)
                  : "—"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {viewOnlyNote && (
        <p className="text-[11px] text-gray-400 flex items-center gap-1.5">
          <Lock className="w-3 h-3" />
          {viewOnlyNote}
        </p>
      )}

      {needsConfirm && (
        <div className="rounded-xl border border-sky-500/35 bg-sky-500/[0.07] px-4 py-3 text-xs text-sky-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p>
            This answer was carried over from an earlier audit. Check that it
            is still true, then confirm it or change it. Editing the note does
            not confirm it.
          </p>
          {isEditable && (
            <button
              type="button"
              onClick={handleConfirm}
              disabled={confirming}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
            >
              {confirming ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCheck className="w-3.5 h-3.5" />
              )}
              {confirming ? "Confirming..." : "Confirm"}
            </button>
          )}
        </div>
      )}

      {/* Auditor Comment Banner (especially in revision_required) */}
      {ca.auditor_comment && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100 flex items-start gap-2.5">
          <MessageSquareWarning className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-amber-300">
              Auditor Feedback ({ca.auditor_review_status}):{" "}
            </span>
            {ca.auditor_comment}
          </div>
        </div>
      )}

      {(saveError ?? save?.error) && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs text-red-200"
        >
          {saveError ?? save?.error}
        </div>
      )}

      {/* 5 Plain-English Maturity Cards + N/A Toggle */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
            Claimed Maturity (Target {Number(ca.target_maturity ?? 3).toFixed(1)})
          </span>
          <button
            type="button"
            disabled={!isEditable}
            onClick={handleSelectNA}
            className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
              !isApplicable
                ? "border-sky-500/50 bg-sky-500/20 text-sky-200"
                : "border-white/15 bg-white/[0.03] text-gray-400 hover:text-white"
            } ${isEditable ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}
          >
            Not Applicable (N/A)
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {["1", "2", "3", "4", "5"].map((key) => {
            const num = Number(key);
            const selected = isApplicable && claimedMaturity === num;
            const rubricText =
              item.rubric_json?.[key] ?? `Maturity level ${num}`;
            return (
              <button
                key={key}
                type="button"
                disabled={!isEditable}
                onClick={() => handleSelectMaturity(num)}
                className={`rounded-xl border p-3 text-left transition-all flex flex-col justify-between gap-2 ${
                  selected
                    ? "border-[#B19EEF] bg-[#B19EEF]/20 text-white shadow-[0_0_0_1px_rgba(177,158,239,0.4)]"
                    : "border-white/10 bg-white/[0.025] text-gray-300 hover:border-white/25"
                } ${isEditable ? "cursor-pointer" : "opacity-65 cursor-not-allowed"}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold tabular-nums">
                    {num} · {MATURITY_LABELS[key]}
                  </span>
                  {selected && (
                    <Check className="w-3.5 h-3.5 text-[#B19EEF] shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-gray-400 leading-snug">
                  {rubricText}
                </p>
              </button>
            );
          })}
        </div>

        {!isApplicable && (
          <div className="space-y-1.5 pt-1">
            <label className="text-xs font-medium text-sky-200">
              N/A Justification (required before submission) *
            </label>
            <textarea
              rows={2}
              value={naJustification}
              disabled={!isEditable}
              onChange={(e) => handleJustificationChange(e.target.value)}
              placeholder="Explain why this control does not apply to your in-scope assets..."
              className="w-full rounded-xl border border-sky-500/35 bg-sky-500/[0.05] px-3.5 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-sky-400 disabled:opacity-60"
            />
          </div>
        )}
      </div>

      {/* Inline Telemetry Panel (matching open asset scan findings) */}
      {(item.openScanFindings?.length > 0 || hasConflict) && (
        <div
          className={`rounded-xl border p-3.5 space-y-2 ${
            hasConflict
              ? "border-red-500/45 bg-red-500/[0.08]"
              : "border-white/10 bg-white/[0.02]"
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <ShieldAlert
              className={`w-4 h-4 shrink-0 ${
                hasConflict ? "text-red-400" : "text-amber-400"
              }`}
            />
            <span className={hasConflict ? "text-red-200" : "text-gray-200"}>
              {hasConflict
                ? "EVIDENCE_CONFLICT — Open Scan Findings Contradict Claimed Maturity"
                : `Inline Telemetry (${item.openScanFindings.length} open finding${item.openScanFindings.length === 1 ? "" : "s"})`}
            </span>
          </div>

          <div className="space-y-1.5">
            {item.openScanFindings.map((finding) => (
              <div
                key={finding.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-white/[0.08] bg-black/30 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`rounded-full border px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                        SEVERITY_BADGE[finding.severity] ??
                        "border-white/15 bg-white/10 text-gray-300"
                      }`}
                    >
                      {finding.severity}
                    </span>
                    <span className="font-medium text-white">
                      {finding.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {finding.description}
                  </p>
                </div>
                <span className="text-[10px] font-mono text-gray-500 shrink-0">
                  {finding.control_code}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Evidence Chips + Add Evidence Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 flex items-center gap-1">
            <FileCheck2 className="w-3.5 h-3.5" />
            Evidence:
          </span>

          {item.linkedEvidence?.length === 0 ? (
            <span className="text-[11px] text-gray-500 italic">
              None linked
            </span>
          ) : (
            item.linkedEvidence.map((ev) => (
              <span
                key={ev.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] pl-2.5 pr-1.5 py-1 text-[11px] text-gray-200"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    ev.auditor_status === "verified"
                      ? "bg-emerald-400"
                      : ev.auditor_status === "rejected"
                        ? "bg-red-400"
                        : "bg-amber-400"
                  }`}
                  title={`Auditor status: ${ev.auditor_status}`}
                />
                <span className="max-w-[160px] truncate">{ev.title}</span>
                {ev.is_expired && (
                  <Clock
                    className="w-3 h-3 text-red-400"
                    aria-label="Expired"
                  />
                )}
                <button
                  type="button"
                  onClick={() => void handleDownload(ev.id)}
                  disabled={downloadingId === ev.id}
                  className="text-gray-400 hover:text-white cursor-pointer"
                  title="Download signed URL"
                  aria-label={`Download ${ev.title}`}
                >
                  <Download className="w-3 h-3" />
                </button>
                {isEditable && (
                  <button
                    type="button"
                    onClick={() => void handleUnlink(ev.id)}
                    disabled={unlinkingId === ev.id}
                    className="text-gray-400 hover:text-red-300 cursor-pointer"
                    title="Unlink evidence"
                    aria-label={`Unlink ${ev.title}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {isEditable && (
          <button
            type="button"
            onClick={() => onOpenEvidencePicker(item)}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[#B19EEF]/35 bg-[#B19EEF]/12 px-2.5 py-1.5 text-[11px] font-semibold text-[#d3c8fa] hover:bg-[#B19EEF]/22 cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            Attach Evidence
          </button>
        )}
      </div>

      {/* Optional Contributor Note */}
      <div className="space-y-1">
        <label className="text-[11px] font-medium text-gray-500">
          Implementation Notes (optional)
        </label>
        <textarea
          rows={1}
          value={contributorNote}
          disabled={!isEditable}
          onChange={(e) => handleNoteChange(e.target.value)}
          placeholder="Document compensating controls, scope nuances, or references..."
          className="w-full rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-[#B19EEF]/50 disabled:opacity-60"
        />
      </div>
    </article>
  );
}
