"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Lock,
  RefreshCw,
  ScrollText,
} from "lucide-react";
import ProtectedRoute from "../../components/ProtectedRoute";
import { useOrg } from "../../context/OrgContext";
import { ApiError, orgApi, type AuditLogEntry } from "../../lib/apiClient";

const PAGE_LIMIT = 25;

const ENTITY_TYPES = [
  { value: "all", label: "All Entities" },
  { value: "assessment", label: "Assessment" },
  { value: "control_assessment", label: "Control Assessment" },
  { value: "organization", label: "Organization" },
  { value: "organization_member", label: "Organization Member" },
  { value: "organization_invite", label: "Organization Invite" },
  { value: "organization_domain", label: "Organization Domain" },
  { value: "organization_asset", label: "Organization Asset" },
  { value: "asset_scan", label: "Asset Scan" },
  { value: "evidence_artifact", label: "Evidence Artifact" },
  { value: "poam_item", label: "POA&M Item" },
];

const COMMON_ACTIONS = [
  "ORG_CREATED",
  "MEMBER_UPDATED",
  "MEMBER_REMOVED",
  "INVITE_CREATED",
  "INVITE_ACCEPTED",
  "INVITE_CANCELLED",
  "DOMAIN_REGISTERED",
  "DOMAIN_VERIFIED",
  "ASSET_CREATED",
  "ASSET_UPDATED",
  "ASSET_RETIRED",
  "ASSET_SCANNED",
  "SCAN_ATTACHED_TO_ASSET",
  "ASSESSMENT_CREATED",
  "ASSESSMENT_DELETED",
  "ASSESSMENT_SCOPING_UPDATED",
  "ASSESSMENT_SUBMITTED",
  "ASSESSMENT_WITHDRAWN",
  "ASSESSMENT_REVIEWED",
  "ASSESSMENT_FINALIZED",
  "CONTROL_ASSESSMENT_UPDATED",
  "CONTROL_EVIDENCE_LINKED",
  "CONTROL_EVIDENCE_UNLINKED",
  "EVIDENCE_UPLOADED",
  "EVIDENCE_VERIFIED",
  "EVIDENCE_DELETED",
  "POAM_GENERATED",
  "POAM_UPDATED",
];

function formatTimestamp(iso?: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function shortId(id?: string | null): string {
  if (!id) return "—";
  return id.length > 10 ? `${id.slice(0, 8)}…` : id;
}

function actionBadgeStyle(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes("delete") || lower.includes("remove") || lower.includes("cancel") || lower.includes("retire")) {
    return "border-red-500/35 bg-red-500/15 text-red-300";
  }
  if (lower.includes("finalize") || lower.includes("verify") || lower.includes("approve") || lower.includes("accept")) {
    return "border-emerald-500/35 bg-emerald-500/15 text-emerald-300";
  }
  if (lower.includes("withdraw") || lower.includes("revision") || lower.includes("reject")) {
    return "border-amber-500/35 bg-amber-500/15 text-amber-300";
  }
  return "border-[#B19EEF]/35 bg-[#B19EEF]/15 text-[#d3c8fa]";
}

function hasJsonContent(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function AuditLogContent() {
  const { activeOrg, role } = useOrg();
  const canView =
    role === "org_admin" || role === "security_lead" || role === "auditor";

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [appliedAction, setAppliedAction] = useState("");
  const [entityType, setEntityType] = useState("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => Boolean(activeOrg?.id && canView));
  const [error, setError] = useState<string | null>(null);

  const activeOrgId = activeOrg?.id;

  const loadLogs = useCallback(async () => {
    if (!activeOrgId || !canView) return;
    setLoading(true);
    setError(null);
    try {
      const res = await orgApi.listAuditLogs(activeOrgId, {
        limit: PAGE_LIMIT,
        offset,
        action: appliedAction.trim() || undefined,
        entity_type: entityType !== "all" ? entityType : undefined,
      });
      setLogs(Array.isArray(res.logs) ? res.logs : []);
      setTotal(typeof res.total === "number" ? res.total : 0);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to load audit logs."
      );
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, canView, offset, appliedAction, entityType]);

  const [prevQueryKey, setPrevQueryKey] = useState({
    activeOrgId,
    canView,
    offset,
    appliedAction,
    entityType,
  });
  if (
    prevQueryKey.activeOrgId !== activeOrgId ||
    prevQueryKey.canView !== canView ||
    prevQueryKey.offset !== offset ||
    prevQueryKey.appliedAction !== appliedAction ||
    prevQueryKey.entityType !== entityType
  ) {
    setPrevQueryKey({ activeOrgId, canView, offset, appliedAction, entityType });
    if (activeOrgId && canView) {
      setLoading(true);
      setError(null);
    }
  }

  useEffect(() => {
    if (!activeOrgId || !canView) return;
    let cancelled = false;
    orgApi
      .listAuditLogs(activeOrgId, {
        limit: PAGE_LIMIT,
        offset,
        action: appliedAction.trim() || undefined,
        entity_type: entityType !== "all" ? entityType : undefined,
      })
      .then((res) => {
        if (cancelled) return;
        setLogs(Array.isArray(res.logs) ? res.logs : []);
        setTotal(typeof res.total === "number" ? res.total : 0);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to load audit logs."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, canView, offset, appliedAction, entityType]);

  if (!activeOrg) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-8 text-center">
          <ScrollText className="w-8 h-8 text-[#B19EEF] mx-auto mb-3" />
          <h1 className="font-display text-xl font-bold mb-2">No Active Organization</h1>
          <p className="text-sm text-gray-400 mb-6">
            Select an organization from your dashboard to view its audit log.
          </p>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors"
          >
            Go to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (!canView) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-amber-500/30 bg-[#0a0d14]/80 p-8 text-center space-y-3">
          <Lock className="w-8 h-8 text-amber-400 mx-auto" />
          <h1 className="font-display text-xl font-bold">Access restricted</h1>
          <p className="text-sm text-gray-400">
            The organization audit log is restricted to Org Admins, Security
            Leads, and Auditors.
          </p>
          <div className="pt-2">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const startIdx = total === 0 ? 0 : offset + 1;
  const endIdx = Math.min(offset + logs.length, total);
  const canPrev = offset > 0;
  const canNext = offset + PAGE_LIMIT < total;

  function handleApplyAction(e: React.FormEvent) {
    e.preventDefault();
    setOffset(0);
    setExpandedId(null);
    setAppliedAction(actionFilter);
  }

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-6xl mx-auto space-y-6 relative z-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <Link
                href="/org/members"
                className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Members
              </Link>
              <span className="text-gray-600">·</span>
              <Link
                href="/dashboard"
                className="text-xs text-gray-400 hover:text-white transition-colors"
              >
                Dashboard
              </Link>
            </div>
            <h1 className="font-display text-3xl font-bold text-white flex items-center gap-2.5">
              <ScrollText className="w-7 h-7 text-[#B19EEF]" />
              Audit Log
            </h1>
            <p className="text-sm text-gray-400 mt-1">
              Activity trail for{" "}
              <span className="text-white font-medium">{activeOrg.name}</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-xs text-red-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filter Bar */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl p-4">
          <form
            onSubmit={handleApplyAction}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-5 flex flex-col gap-1.5">
              <label
                htmlFor="audit-action-filter"
                className="text-[11px] font-medium uppercase tracking-wider text-gray-400"
              >
                Action
              </label>
              <input
                id="audit-action-filter"
                list="audit-common-actions"
                type="text"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                placeholder="e.g. ASSESSMENT_WITHDRAWN or INVITE_CANCELLED"
                className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#B19EEF]/60"
              />
              <datalist id="audit-common-actions">
                {COMMON_ACTIONS.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </div>

            <div className="md:col-span-4 flex flex-col gap-1.5">
              <label
                htmlFor="audit-entity-filter"
                className="text-[11px] font-medium uppercase tracking-wider text-gray-400"
              >
                Entity Type
              </label>
              <select
                id="audit-entity-filter"
                value={entityType}
                onChange={(e) => {
                  setOffset(0);
                  setExpandedId(null);
                  setEntityType(e.target.value);
                }}
                className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60 cursor-pointer"
              >
                {ENTITY_TYPES.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-[#0b0e16] text-white"
                  >
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 rounded-xl bg-[#B19EEF]/20 border border-[#B19EEF]/40 text-[#d3c8fa] hover:bg-[#B19EEF]/30 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionFilter("");
                  setAppliedAction("");
                  setEntityType("all");
                  setOffset(0);
                  setExpandedId(null);
                }}
                className="rounded-xl border border-white/15 bg-white/[0.04] text-gray-300 hover:text-white px-3 py-2 text-xs font-medium transition-colors cursor-pointer"
              >
                Reset
              </button>
            </div>
          </form>
        </section>

        {/* Table */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm min-w-[780px]">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-gray-400">
                  <th className="px-5 py-3 font-semibold">Timestamp</th>
                  <th className="px-5 py-3 font-semibold">Actor</th>
                  <th className="px-5 py-3 font-semibold">Action</th>
                  <th className="px-5 py-3 font-semibold">Entity</th>
                  <th className="px-5 py-3 font-semibold">IP Address</th>
                  <th className="px-5 py-3 font-semibold text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {loading && logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-10 text-center text-sm text-gray-400"
                    >
                      Loading audit logs...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-10 text-center text-sm text-gray-500"
                    >
                      No audit log entries match the current filters.
                    </td>
                  </tr>
                ) : (
                  logs.map((entry) => {
                    const expanded = expandedId === entry.id;
                    const hasDetails =
                      hasJsonContent(entry.before_json) ||
                      hasJsonContent(entry.after_json);
                    const actorPrimary =
                      entry.actor_name?.trim() ||
                      entry.actor_email ||
                      shortId(entry.actor_user_id);

                    return (
                      <Fragment key={entry.id}>
                        <tr className="hover:bg-white/[0.02] transition-colors align-top">
                          <td className="px-5 py-3.5 text-xs text-gray-300 font-mono whitespace-nowrap">
                            {formatTimestamp(entry.created_at)}
                          </td>
                          <td className="px-5 py-3.5 text-xs">
                            <div
                              className="text-gray-200 font-medium"
                              title={entry.actor_user_id}
                            >
                              {actorPrimary}
                            </div>
                            {entry.actor_name?.trim() && entry.actor_email && (
                              <div className="text-[11px] text-gray-500">
                                {entry.actor_email}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3.5">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-semibold ${actionBadgeStyle(entry.action)}`}
                            >
                              {entry.action}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-xs">
                            <span className="text-gray-200 font-mono">
                              {entry.entity_type}
                            </span>
                            <span
                              className="block text-[11px] text-gray-500 font-mono"
                              title={entry.entity_id}
                            >
                              {shortId(entry.entity_id)}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-xs font-mono text-gray-400">
                            {entry.ip_address ?? "—"}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            {hasDetails ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedId(expanded ? null : entry.id)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/[0.08] cursor-pointer"
                              >
                                {expanded ? (
                                  <>
                                    Hide <ChevronUp className="w-3.5 h-3.5" />
                                  </>
                                ) : (
                                  <>
                                    View <ChevronDown className="w-3.5 h-3.5" />
                                  </>
                                )}
                              </button>
                            ) : (
                              <span className="text-xs text-gray-600">—</span>
                            )}
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-black/40">
                            <td colSpan={6} className="px-5 py-4">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-1.5 min-w-0">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                    Before
                                  </div>
                                  <pre className="rounded-xl border border-white/10 bg-[#05070c] p-3 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-64">
                                    {hasJsonContent(entry.before_json)
                                      ? formatJson(entry.before_json)
                                      : "null"}
                                  </pre>
                                </div>
                                <div className="space-y-1.5 min-w-0">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                    After
                                  </div>
                                  <pre className="rounded-xl border border-white/10 bg-[#05070c] p-3 text-[11px] font-mono text-gray-300 overflow-x-auto max-h-64">
                                    {hasJsonContent(entry.after_json)
                                      ? formatJson(entry.after_json)
                                      : "null"}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="px-5 py-3.5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-400">
            <span>
              Showing {startIdx}–{endIdx} of {total}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!canPrev || loading}
                onClick={() => {
                  setExpandedId(null);
                  setOffset((prev) => Math.max(0, prev - PAGE_LIMIT));
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-gray-200 hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={!canNext || loading}
                onClick={() => {
                  setExpandedId(null);
                  setOffset((prev) => prev + PAGE_LIMIT);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-gray-200 hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      </div>

    </div>
  );
}

export default function OrgAuditLogPage() {
  return (
    <ProtectedRoute>
      <AuditLogContent />
    </ProtectedRoute>
  );
}
