"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  FileText,
  HelpCircle,
  Pencil,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  X,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import Modal from "../components/Modal";
import { useOrg } from "../context/OrgContext";
import {
  ApiError,
  orgApi,
  poamApi,
  type OrgMember,
  type OrgRole,
  type PoamItem,
  type PoamPriority,
  type PoamReverifyResult,
  type PoamStatus,
  type UpdatePoamPayload,
} from "../lib/apiClient";
import {
  MIN_REASON_LENGTH,
  MOVE_LABEL,
  POAM_PRIORITY_BADGE,
  POAM_PRIORITY_LABEL,
  POAM_STATUS_BADGE,
  POAM_STATUS_LABEL,
  ROLE_LABEL,
  buildOwnerLabeler,
  formatDate,
  isActiveStatus,
  isOverdue,
  poamPermissions,
  todayUtc,
  type OwnerLabeler,
} from "../lib/poamUi";

type StatusFilter = "active" | "all" | PoamStatus;
type PriorityFilter = "all" | PoamPriority;

interface Filters {
  status: StatusFilter;
  priority: PriorityFilter;
  owner: string; // "all" | "me" | "unassigned" | user id
  overdueOnly: boolean;
}

type UpdateOutcome =
  | { ok: true }
  | { ok: false; message: string; conflict: boolean };

const PRIORITIES: PoamPriority[] = ["critical", "high", "medium", "low"];
const STATUS_FILTERS: StatusFilter[] = [
  "active",
  "all",
  "open",
  "in_progress",
  "pending_reverify",
  "remediated",
  "accepted_risk",
];

function statusFilterLabel(value: StatusFilter): string {
  if (value === "active") return "Active";
  if (value === "all") return "All";
  return POAM_STATUS_LABEL[value];
}

function scanNotice(
  item: PoamItem,
  res: PoamReverifyResult
): { tone: "ok" | "warn"; text: string } {
  const name = `"${item.title}"`;
  if (res.inconclusive) {
    return {
      tone: "warn",
      text: `Re-scan of ${name} was inconclusive. ${res.message}`,
    };
  }
  if (res.verified) {
    return {
      tone: "ok",
      text: `Re-scan of ${name}: fixed. The item is now remediated.`,
    };
  }
  return {
    tone: "warn",
    text: `Re-scan of ${name}: the finding is still present.`,
  };
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

/* ---------- Reason modal (accept risk / auditor sign-off) ---------- */

function ReasonModal({
  title,
  subtitle,
  intro,
  label,
  confirmLabel,
  busyLabel,
  danger,
  onSubmit,
  onClose,
}: {
  title: string;
  subtitle: string;
  intro: string;
  label: string;
  confirmLabel: string;
  busyLabel: string;
  danger?: boolean;
  onSubmit: (reason: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = reason.trim().length;
  const valid = length >= MIN_REASON_LENGTH;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const message = await onSubmit(reason.trim());
    if (message) {
      setError(message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose}>
      <p className="text-xs text-gray-300 leading-relaxed">{intro}</p>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
        >
          {error}
        </div>
      )}
      <form onSubmit={submit} className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="poam-reason"
            className="text-xs font-medium text-gray-300"
          >
            {label} (min {MIN_REASON_LENGTH} characters) *
          </label>
          <textarea
            id="poam-reason"
            rows={4}
            autoFocus
            maxLength={2000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-[#B19EEF]/60"
          />
          <span
            className={`text-[11px] ${valid ? "text-emerald-300" : "text-gray-500"}`}
          >
            {length} / {MIN_REASON_LENGTH} characters
          </span>
        </div>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid || busy}
            className={`rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer ${
              danger
                ? "bg-red-500 hover:bg-red-400"
                : "bg-emerald-600 hover:bg-emerald-500"
            }`}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Owner / due date editor ---------- */

function OwnerDueEditor({
  item,
  members,
  ownerLabel,
  busy,
  onSave,
  onCancel,
}: {
  item: PoamItem;
  members: OrgMember[];
  ownerLabel: OwnerLabeler;
  busy: boolean;
  onSave: (payload: UpdatePoamPayload) => void;
  onCancel: () => void;
}) {
  const [owner, setOwner] = useState(item.owner_user_id ?? "");
  const [due, setDue] = useState(item.due_date ?? "");
  const ownerIsMember = members.some((m) => m.user_id === item.owner_user_id);
  const changed =
    owner !== (item.owner_user_id ?? "") || due !== (item.due_date ?? "");

  function save() {
    const payload: UpdatePoamPayload = {};
    if (owner !== (item.owner_user_id ?? "")) {
      payload.owner_user_id = owner || null;
    }
    if (due !== (item.due_date ?? "")) {
      payload.due_date = due || null;
    }
    onSave(payload);
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`owner-${item.id}`}
          className="text-[11px] font-medium text-gray-400"
        >
          Owner
        </label>
        <select
          id={`owner-${item.id}`}
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          className="rounded-lg border border-white/15 bg-[#0b0e16] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60"
        >
          <option value="">Unassigned</option>
          {item.owner_user_id && !ownerIsMember && (
            <option value={item.owner_user_id}>
              {ownerLabel(item.owner_user_id)}
            </option>
          )}
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {ownerLabel(m.user_id)} - {ROLE_LABEL[m.role]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`due-${item.id}`}
          className="text-[11px] font-medium text-gray-400"
        >
          Due date
        </label>
        <input
          id={`due-${item.id}`}
          type="date"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className="rounded-lg border border-white/15 bg-[#0b0e16] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60"
        />
      </div>
      <div className="sm:col-span-2 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-300 hover:text-white disabled:opacity-50 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || !changed}
          className="rounded-lg bg-white text-black px-3 py-1.5 text-xs font-semibold hover:bg-gray-200 disabled:opacity-50 cursor-pointer"
        >
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </div>
  );
}

/* ---------- Re-scan outcome ---------- */

function ScanOutcome({
  result,
  onDismiss,
}: {
  result: PoamReverifyResult;
  onDismiss: () => void;
}) {
  let tone = "border-emerald-500/35 bg-emerald-500/10 text-emerald-200";
  let heading = "Fixed";
  let body = "The finding is no longer present. This item is now remediated.";
  let Icon = CheckCircle2;

  if (result.inconclusive) {
    tone = "border-amber-500/35 bg-amber-500/10 text-amber-200";
    heading = "Inconclusive";
    body = result.message || "The finding could not be checked. The item status is unchanged.";
    Icon = HelpCircle;
  } else if (!result.verified) {
    tone = "border-red-500/35 bg-red-500/10 text-red-200";
    heading = "Still present";
    body = result.remainingFinding
      ? `The scan still reports: ${result.remainingFinding.title} (${result.remainingFinding.severity}).`
      : "The scan still reports this finding.";
    Icon = AlertTriangle;
  }

  return (
    <div
      role="status"
      className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${tone}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold">Re-scan result: {heading}</div>
          <div className="break-words">{body}</div>
          {result.message && !result.inconclusive && (
            <div className="text-[11px] opacity-80 break-words">
              {result.message}
            </div>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="hover:text-white cursor-pointer shrink-0"
        aria-label="Dismiss re-scan result"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

/* ---------- Item card ---------- */

function PoamCard({
  item,
  role,
  userId,
  members,
  ownerLabel,
  today,
  busy,
  scanning,
  scanResult,
  onMove,
  onSaveOwnerDue,
  onRescan,
  onAccept,
  onSignOff,
  onDismissScan,
}: {
  item: PoamItem;
  role: OrgRole | null;
  userId: string | null;
  members: OrgMember[];
  ownerLabel: OwnerLabeler;
  today: string;
  busy: boolean;
  scanning: boolean;
  scanResult: PoamReverifyResult | undefined;
  onMove: (item: PoamItem, status: PoamStatus) => void;
  onSaveOwnerDue: (item: PoamItem, payload: UpdatePoamPayload) => Promise<boolean>;
  onRescan: (item: PoamItem) => void;
  onAccept: (item: PoamItem) => void;
  onSignOff: (item: PoamItem) => void;
  onDismissScan: (item: PoamItem) => void;
}) {
  const [editing, setEditing] = useState(false);
  const perms = poamPermissions(role, userId, item);
  const active = isActiveStatus(item.status);
  const overdue = isOverdue(item, today);

  const source = item.control
    ? `${item.control.code} - ${item.control.title}`
    : item.asset || item.finding
      ? [item.asset?.name, item.finding?.finding_type]
          .filter(Boolean)
          .join(" - ")
      : null;

  async function saveEditor(payload: UpdatePoamPayload) {
    const ok = await onSaveOwnerDue(item, payload);
    if (ok) setEditing(false);
  }

  return (
    <li
      className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4 space-y-3"
      aria-busy={busy}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${POAM_PRIORITY_BADGE[item.priority]}`}
        >
          {POAM_PRIORITY_LABEL[item.priority]}
        </span>
        <span
          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${POAM_STATUS_BADGE[item.status]}`}
        >
          {POAM_STATUS_LABEL[item.status]}
        </span>
        {item.scan_backed && (
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-gray-300">
            Scan finding
          </span>
        )}
        {overdue && (
          <span className="rounded-full border border-red-500/40 bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-300">
            Overdue
          </span>
        )}
        <Link
          href={`/assessments/${encodeURIComponent(item.assessment_id)}/report`}
          className="ml-auto inline-flex items-center gap-1 text-[11px] text-[#B19EEF] hover:underline"
        >
          <FileText className="w-3 h-3" aria-hidden="true" />
          Audit report
        </Link>
      </div>

      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-white break-words">
          {item.title}
        </h3>
        {source && (
          <p className="text-[11px] text-gray-500 mt-0.5 break-words">
            {source}
          </p>
        )}
      </div>

      {item.description && (
        <details className="text-xs text-gray-300">
          <summary className="cursor-pointer text-gray-400 hover:text-white">
            Description
          </summary>
          <p className="mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
            {item.description}
          </p>
        </details>
      )}

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
        <div className="flex gap-1.5">
          <dt className="text-gray-500">Owner:</dt>
          <dd className="text-gray-200 break-words min-w-0">
            {ownerLabel(item.owner_user_id)}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-gray-500">Due:</dt>
          <dd className="text-gray-200 font-mono">
            {item.due_date ?? "No due date"}
          </dd>
        </div>
      </dl>

      {item.status === "remediated" && (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 text-xs text-emerald-100 space-y-1">
          <div className="font-semibold">
            Remediated {formatDate(item.resolved_at)}
            {item.resolved_by
              ? ` - signed off by ${ownerLabel(item.resolved_by)}`
              : " - verified by re-scan"}
          </div>
          {item.resolution_note && (
            <p className="whitespace-pre-wrap break-words">
              Reason: {item.resolution_note}
            </p>
          )}
        </div>
      )}

      {item.status === "accepted_risk" && (
        <div className="rounded-xl border border-gray-500/30 bg-gray-500/[0.08] px-3.5 py-2.5 text-xs text-gray-200 space-y-1">
          <div className="font-semibold">
            Risk accepted
            {item.accepted_by ? ` by ${ownerLabel(item.accepted_by)}` : ""}
            {item.resolved_at ? ` on ${formatDate(item.resolved_at)}` : ""}
          </div>
          {item.acceptance_reason && (
            <p className="whitespace-pre-wrap break-words">
              Reason: {item.acceptance_reason}
            </p>
          )}
        </div>
      )}

      {scanning && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-3.5 py-2.5 text-xs text-[#dcd2fa]"
        >
          <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          Re-scanning the site. This can take around 15 seconds.
        </div>
      )}

      {scanResult && !scanning && (
        <ScanOutcome result={scanResult} onDismiss={() => onDismissScan(item)} />
      )}

      {editing && perms.canEditOwnerDue && (
        <OwnerDueEditor
          item={item}
          members={members}
          ownerLabel={ownerLabel}
          busy={busy}
          onSave={(payload) => void saveEditor(payload)}
          onCancel={() => setEditing(false)}
        />
      )}

      {active && (
        <div className="flex flex-wrap items-center gap-2">
          {perms.statusMoves.map((target) => (
            <button
              key={target}
              type="button"
              onClick={() => onMove(item, target)}
              disabled={busy}
              className="rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-200 hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
            >
              {MOVE_LABEL[`${item.status}>${target}`] ?? POAM_STATUS_LABEL[target]}
            </button>
          ))}

          {perms.canReverify && (
            <button
              type="button"
              onClick={() => onRescan(item)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B19EEF]/40 bg-[#B19EEF]/15 px-3 py-1.5 text-xs font-semibold text-[#dcd2fa] hover:bg-[#B19EEF]/25 disabled:opacity-50 cursor-pointer"
            >
              <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
              {scanning ? "Re-scanning..." : "Re-scan & verify"}
            </button>
          )}

          {perms.signOffBlockedReason && (
            <span className="inline-flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                title={perms.signOffBlockedReason}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-semibold text-gray-500 opacity-60 cursor-not-allowed"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Sign off as remediated
              </button>
              <span className="text-[11px] text-gray-400">{perms.signOffBlockedReason}</span>
            </span>
          )}

          {perms.canSignOff && (
            <button
              type="button"
              onClick={() => onSignOff(item)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Sign off as remediated
            </button>
          )}

          {perms.canEditOwnerDue && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-gray-300 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <Pencil className="w-3 h-3" aria-hidden="true" />
              Owner &amp; due date
            </button>
          )}

          {perms.canAcceptRisk && (
            <button
              type="button"
              onClick={() => onAccept(item)}
              disabled={busy}
              className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer sm:ml-auto"
            >
              Accept risk
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/* ---------- Page ---------- */

function PoamContent({
  orgId,
  role,
  userId,
  selfName,
}: {
  orgId: string;
  role: OrgRole | null;
  userId: string | null;
  selfName: string;
}) {
  const [items, setItems] = useState<PoamItem[]>([]);
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "ok" | "warn";
    text: string;
  } | null>(null);
  const [filters, setFilters] = useState<Filters>({
    status: "active",
    priority: "all",
    owner: "all",
    overdueOnly: false,
  });
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [scanningIds, setScanningIds] = useState<Set<string>>(new Set());
  const [scanResults, setScanResults] = useState<
    Record<string, PoamReverifyResult>
  >({});
  const [acceptTarget, setAcceptTarget] = useState<PoamItem | null>(null);
  const [signOffTarget, setSignOffTarget] = useState<PoamItem | null>(null);

  // The page is remounted per organization; this guards responses that land after unmount
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const ownerLabel = useMemo(
    () =>
      buildOwnerLabeler(
        members,
        userId ? { id: userId, name: selfName } : null
      ),
    [members, userId, selfName]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [poamRes, memberRes] = await Promise.all([
        poamApi.list(orgId),
        orgApi.listMembers(orgId).catch(() => null),
      ]);
      if (!aliveRef.current) return;
      setItems(Array.isArray(poamRes.items) ? poamRes.items : []);
      if (memberRes) {
        setMembers(Array.isArray(memberRes.members) ? memberRes.members : []);
      }
    } catch (err) {
      if (!aliveRef.current) return;
      setError(errorMessage(err, "Failed to load remediation items."));
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      poamApi.list(orgId),
      orgApi.listMembers(orgId).catch(() => null),
    ])
      .then(([poamRes, memberRes]) => {
        if (cancelled) return;
        setItems(Array.isArray(poamRes.items) ? poamRes.items : []);
        if (memberRes) {
          setMembers(Array.isArray(memberRes.members) ? memberRes.members : []);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err, "Failed to load remediation items."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  function setBusy(id: string, on: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function replaceItem(updated: PoamItem) {
    setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
  }

  async function applyUpdate(
    item: PoamItem,
    payload: UpdatePoamPayload
  ): Promise<UpdateOutcome> {
    setBusy(item.id, true);
    try {
      const res = await poamApi.update(orgId, item.id, payload);
      if (!aliveRef.current) return { ok: true };
      replaceItem(res.item);
      return { ok: true };
    } catch (err) {
      if (!aliveRef.current) return { ok: true };
      const conflict = err instanceof ApiError && err.status === 409;
      if (conflict) void load();
      return {
        ok: false,
        conflict,
        message: conflict
          ? "This item changed while you were working. It has been reloaded."
          : errorMessage(err, "Failed to update the item."),
      };
    } finally {
      if (aliveRef.current) setBusy(item.id, false);
    }
  }

  async function handleMove(item: PoamItem, status: PoamStatus) {
    setNotice(null);
    setError(null);
    const out = await applyUpdate(item, { status });
    if (!out.ok) setError(out.message);
  }

  async function handleSaveOwnerDue(
    item: PoamItem,
    payload: UpdatePoamPayload
  ): Promise<boolean> {
    setNotice(null);
    setError(null);
    const out = await applyUpdate(item, payload);
    if (!out.ok) setError(out.message);
    return out.ok;
  }

  async function handleReason(
    item: PoamItem,
    payload: UpdatePoamPayload,
    done: string
  ): Promise<string | null> {
    const out = await applyUpdate(item, payload);
    if (!aliveRef.current) return null;
    if (out.ok) {
      setAcceptTarget(null);
      setSignOffTarget(null);
      setNotice({ tone: "ok", text: done });
      return null;
    }
    if (out.conflict) {
      setAcceptTarget(null);
      setSignOffTarget(null);
      setError(out.message);
      return null;
    }
    return out.message;
  }

  async function handleRescan(item: PoamItem) {
    if (scanningIds.has(item.id)) return;
    setNotice(null);
    setError(null);
    setScanningIds((prev) => new Set(prev).add(item.id));
    setBusy(item.id, true);
    setScanResults((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const res = await poamApi.reverify(orgId, item.id);
      if (!aliveRef.current) return;
      replaceItem(res.item);
      setScanResults((prev) => ({ ...prev, [item.id]: res }));
      setNotice(scanNotice(item, res));
    } catch (err) {
      if (!aliveRef.current) return;
      if (err instanceof ApiError && err.code === "INVALID_STATUS_TRANSITION") {
        setError(
          "This item changed while you were working. It has been reloaded."
        );
        void load();
      } else {
        setError(errorMessage(err, "Re-scan failed."));
      }
    } finally {
      if (aliveRef.current) {
        setScanningIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        setBusy(item.id, false);
      }
    }
  }

  const today = todayUtc();

  const ownerOptions = useMemo(() => {
    const ids = Array.from(
      new Set(
        items
          .map((i) => i.owner_user_id)
          .filter((id): id is string => id !== null && id !== userId)
      )
    );
    return ids.map((id) => ({ id, label: ownerLabel(id) }));
  }, [items, userId, ownerLabel]);

  const filtered = useMemo(
    () =>
      items.filter((item) => {
        if (filters.status === "active") {
          if (!isActiveStatus(item.status)) return false;
        } else if (filters.status !== "all" && item.status !== filters.status) {
          return false;
        }
        if (filters.priority !== "all" && item.priority !== filters.priority) {
          return false;
        }
        if (filters.owner === "me") {
          if (!userId || item.owner_user_id !== userId) return false;
        } else if (filters.owner === "unassigned") {
          if (item.owner_user_id !== null) return false;
        } else if (
          filters.owner !== "all" &&
          item.owner_user_id !== filters.owner
        ) {
          return false;
        }
        if (filters.overdueOnly && !isOverdue(item, today)) return false;
        return true;
      }),
    [items, filters, userId, today]
  );

  const overdueCount = useMemo(
    () => items.filter((i) => isOverdue(i, today)).length,
    [items, today]
  );
  const activeCount = useMemo(
    () => items.filter((i) => isActiveStatus(i.status)).length,
    [items]
  );

  const selectClass =
    "rounded-lg border border-white/15 bg-[#0b0e16] px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60";

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-5xl mx-auto relative z-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Back to Dashboard
            </Link>
            <h1 className="font-display text-3xl font-bold text-white flex items-center gap-2.5">
              <ClipboardList className="w-7 h-7 text-[#B19EEF]" aria-hidden="true" />
              POA&amp;M Tracker
            </h1>
            <p className="text-sm text-gray-400">
              Remediation items from finalized audits.{" "}
              <span className="text-white">{activeCount}</span> active,{" "}
              <span className={overdueCount > 0 ? "text-red-300" : "text-white"}>
                {overdueCount}
              </span>{" "}
              overdue.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] disabled:opacity-50 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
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
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              notice.tone === "ok"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border-amber-500/40 bg-amber-500/10 text-amber-100"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {notice.tone === "ok" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span className="break-words">{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="hover:text-white cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Filters */}
        <section
          aria-label="Filters"
          className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            {STATUS_FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filters.status === value}
                onClick={() => setFilters((f) => ({ ...f, status: value }))}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  filters.status === value
                    ? "border-[#B19EEF]/60 bg-[#B19EEF]/20 text-white"
                    : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white hover:border-white/25"
                }`}
              >
                {statusFilterLabel(value)}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={filters.overdueOnly}
              onClick={() =>
                setFilters((f) => ({ ...f, overdueOnly: !f.overdueOnly }))
              }
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                filters.overdueOnly
                  ? "border-red-500/60 bg-red-500/20 text-white"
                  : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white hover:border-white/25"
              }`}
            >
              Overdue <span className="ml-1 text-[10px] opacity-75">{overdueCount}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[11px] text-gray-400">
              Priority
              <select
                value={filters.priority}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    priority: e.target.value as PriorityFilter,
                  }))
                }
                className={selectClass}
              >
                <option value="all">All priorities</option>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {POAM_PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-gray-400">
              Owner
              <select
                value={filters.owner}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, owner: e.target.value }))
                }
                className={selectClass}
              >
                <option value="all">All owners</option>
                <option value="me">My items</option>
                <option value="unassigned">Unassigned</option>
                {ownerOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* List */}
        {loading && items.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-12 text-center text-sm text-gray-400">
            Loading remediation items...
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-12 text-center space-y-2">
            <ClipboardList className="w-8 h-8 text-gray-600 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-gray-300">
              {items.length === 0
                ? "No remediation items yet"
                : "No items match the current filters"}
            </p>
            <p className="text-xs text-gray-500">
              {items.length === 0
                ? "Items appear here once an audit is finalized."
                : "Change or clear a filter to see more."}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {filtered.map((item) => (
              <PoamCard
                key={item.id}
                item={item}
                role={role}
                userId={userId}
                members={members ?? []}
                ownerLabel={ownerLabel}
                today={today}
                busy={busyIds.has(item.id)}
                scanning={scanningIds.has(item.id)}
                scanResult={scanResults[item.id]}
                onMove={(i, s) => void handleMove(i, s)}
                onSaveOwnerDue={handleSaveOwnerDue}
                onRescan={(i) => void handleRescan(i)}
                onAccept={setAcceptTarget}
                onSignOff={setSignOffTarget}
                onDismissScan={(i) =>
                  setScanResults((prev) => {
                    const next = { ...prev };
                    delete next[i.id];
                    return next;
                  })
                }
              />
            ))}
          </ul>
        )}
      </div>

      {acceptTarget && (
        <ReasonModal
          title="Accept risk"
          subtitle={acceptTarget.title}
          intro="Accepting the risk closes this item permanently. It will not be tracked as remediation work, and the reason is kept on the record."
          label="Rationale"
          confirmLabel="Accept risk"
          busyLabel="Saving..."
          danger
          onClose={() => setAcceptTarget(null)}
          onSubmit={(reason) =>
            handleReason(
              acceptTarget,
              { status: "accepted_risk", acceptance_reason: reason },
              "Risk accepted and recorded."
            )
          }
        />
      )}

      {signOffTarget && (
        <ReasonModal
          title="Sign off as remediated"
          subtitle={signOffTarget.title}
          intro="Signing off closes this item permanently as remediated. Record what you checked to confirm the fix."
          label="Reason for sign-off"
          confirmLabel="Sign off"
          busyLabel="Saving..."
          onClose={() => setSignOffTarget(null)}
          onSubmit={(reason) =>
            handleReason(
              signOffTarget,
              { status: "remediated", resolution_note: reason },
              "Item signed off as remediated."
            )
          }
        />
      )}
    </div>
  );
}

function PoamGate() {
  const { activeOrg, role, user } = useOrg();
  if (!activeOrg) {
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
    <PoamContent
      key={activeOrg.id}
      orgId={activeOrg.id}
      role={role}
      userId={user?.id ?? null}
      selfName={user?.full_name || user?.email || "this account"}
    />
  );
}

export default function PoamPage() {
  return (
    <ProtectedRoute>
      <PoamGate />
    </ProtectedRoute>
  );
}
