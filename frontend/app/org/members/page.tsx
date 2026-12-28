"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  MailPlus,
  ScrollText,
  Trash2,
  Users,
} from "lucide-react";
import ProtectedRoute from "../../components/ProtectedRoute";
import { useOrg } from "../../context/OrgContext";
import {
  ApiError,
  orgApi,
  type AudienceTag,
  type OrgInvite,
  type OrgMember,
  type OrgRole,
} from "../../lib/apiClient";
import { EmailInput, SelectInput } from "../../components/formComponents";

const ROLE_OPTIONS: { label: string; value: OrgRole }[] = [
  { label: "Org Admin", value: "org_admin" },
  { label: "Security Lead", value: "security_lead" },
  { label: "Contributor", value: "contributor" },
  { label: "Auditor", value: "auditor" },
];

const AUDIENCE_OPTIONS: { label: string; value: AudienceTag | "" }[] = [
  { label: "None", value: "" },
  { label: "Technical / IT", value: "technical" },
  { label: "Governance / GRC", value: "governance" },
  { label: "Business / Non-IT", value: "business" },
];

const ROLE_BADGE_STYLES: Record<OrgRole, string> = {
  org_admin: "bg-[#B19EEF]/20 text-[#d3c8fa] border-[#B19EEF]/40",
  security_lead: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  contributor: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  auditor: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

const ROLE_LABELS: Record<OrgRole, string> = {
  org_admin: "Org Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

function formatDate(iso?: string) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function MembersContent() {
  const { user, activeOrg, role } = useOrg();
  const isAdmin = role === "org_admin";
  const canViewAuditLog =
    role === "org_admin" || role === "security_lead" || role === "auditor";

  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [loadingList, setLoadingList] = useState(() => Boolean(activeOrg?.id));
  const [error, setError] = useState<{ code?: string; message: string } | null>(
    null
  );
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  // Invite form state
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrgRole>("contributor");
  const [inviteAudience, setInviteAudience] = useState<AudienceTag | "">("");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const activeOrgId = activeOrg?.id;

  const loadMembers = useCallback(async () => {
    if (!activeOrgId) return;
    setLoadingList(true);
    setError(null);
    try {
      const res = await orgApi.listMembers(activeOrgId);
      setMembers(res.members ?? []);
      setInvites(res.pendingInvites ?? []);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Failed to load members." });
      }
    } finally {
      setLoadingList(false);
    }
  }, [activeOrgId]);

  const [prevOrgId, setPrevOrgId] = useState(activeOrgId);
  if (prevOrgId !== activeOrgId) {
    setPrevOrgId(activeOrgId);
    setLatestInviteUrl(null);
    setCopiedUrl(false);
    if (activeOrgId) {
      setLoadingList(true);
      setError(null);
    }
  }

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    orgApi
      .listMembers(activeOrgId)
      .then((res) => {
        if (cancelled) return;
        setMembers(res.members ?? []);
        setInvites(res.pendingInvites ?? []);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError) {
          setError({ code: err.code, message: err.message });
        } else if (err instanceof Error) {
          setError({ message: err.message });
        } else {
          setError({ message: "Failed to load members." });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id) return;
    setError(null);
    setLatestInviteUrl(null);
    setCopiedUrl(false);

    if (!inviteEmail.trim()) {
      setError({ message: "Please enter an email address for the invite." });
      return;
    }

    try {
      setCreatingInvite(true);
      const res = await orgApi.createInvite(activeOrg.id, {
        email: inviteEmail.trim(),
        role: inviteRole,
        audience_tag: inviteAudience || undefined,
      });
      setInviteEmail("");
      setInviteAudience("");
      if (res.invite?.inviteUrl) {
        setLatestInviteUrl(res.invite.inviteUrl);
      }
      await loadMembers();
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Failed to create invite." });
      }
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleCopyInviteUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      setError({
        message: "Could not copy automatically. Please copy the invite URL manually.",
      });
    }
  }

  async function handleRoleChange(memberId: string, nextRole: OrgRole) {
    if (!activeOrg?.id) return;
    setError(null);
    setMutatingId(memberId);
    try {
      const res = await orgApi.updateMember(activeOrg.id, memberId, {
        role: nextRole,
      });
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, ...res.member } : m))
      );
    } catch (err) {
      if (err instanceof ApiError) {
        const message =
          err.code === "LAST_ORG_ADMIN"
            ? "Cannot demote the last organization admin. Promote another member first."
            : err.message;
        setError({ code: err.code, message });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Failed to update member role." });
      }
    } finally {
      setMutatingId(null);
    }
  }

  async function handleRemoveMember(member: OrgMember) {
    if (!activeOrg?.id) return;
    setError(null);
    setMutatingId(member.id);
    try {
      await orgApi.removeMember(activeOrg.id, member.id);
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
    } catch (err) {
      if (err instanceof ApiError) {
        const message =
          err.code === "LAST_ORG_ADMIN"
            ? "Cannot remove the last organization admin. Promote another member first."
            : err.message;
        setError({ code: err.code, message });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Failed to remove member." });
      }
    } finally {
      setMutatingId(null);
    }
  }

  async function handleCancelInvite(invite: OrgInvite) {
    if (!activeOrg?.id) return;
    setError(null);
    setMutatingId(invite.id);
    try {
      await orgApi.cancelInvite(activeOrg.id, invite.id);
      setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ code: err.code, message: err.message });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Failed to cancel invite." });
      }
    } finally {
      setMutatingId(null);
    }
  }

  if (!activeOrg) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-8 text-center">
          <Users className="w-8 h-8 text-[#B19EEF] mx-auto mb-3" />
          <h1 className="font-display text-xl font-bold mb-2">No Active Organization</h1>
          <p className="text-sm text-gray-400 mb-6">
            Create or select an organization from your dashboard to view members.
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

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-5xl mx-auto space-y-8 relative z-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white mb-3 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
            </Link>
            <h1 className="font-display text-3xl font-bold text-white">
              Members &amp; Invites
            </h1>
            <p className="text-sm text-gray-400 mt-1">
              Manage access for{" "}
              <span className="text-white font-medium">{activeOrg.name}</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            {canViewAuditLog && (
              <Link
                href="/org/audit-log"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-200 hover:bg-white/[0.08] hover:text-white transition-colors"
              >
                <ScrollText className="w-3.5 h-3.5 text-[#B19EEF]" />
                Audit Log
              </Link>
            )}
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wider ${
                role ? ROLE_BADGE_STYLES[role] : "border-white/15 text-gray-300"
              }`}
            >
              Your Role: {role ? ROLE_LABELS[role] : "—"}
            </span>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            <div className="flex-1">
              {error.code && (
                <span className="font-mono text-xs text-red-300 mr-2">
                  [{error.code}]
                </span>
              )}
              <span>{error.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-xs text-red-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Admin: Create Invite Card */}
        {isAdmin && (
          <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#B19EEF]/15 text-[#B19EEF] flex items-center justify-center">
                <MailPlus className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  Create Invite
                </h2>
                <p className="text-xs text-gray-400">
                  Generate a single-use invitation link for a teammate.
                </p>
              </div>
            </div>

            <form
              onSubmit={handleCreateInvite}
              className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
            >
              <div className="md:col-span-5">
                <EmailInput
                  label="Email Address"
                  placeholder="teammate@company.com"
                  value={inviteEmail}
                  onChange={setInviteEmail}
                />
              </div>
              <div className="md:col-span-3">
                <SelectInput
                  label="Role"
                  value={inviteRole}
                  onChange={(v) => setInviteRole(v as OrgRole)}
                  options={ROLE_OPTIONS}
                />
              </div>
              <div className="md:col-span-2">
                <SelectInput
                  label="Audience Tag"
                  value={inviteAudience}
                  onChange={(v) => setInviteAudience(v as AudienceTag | "")}
                  options={AUDIENCE_OPTIONS}
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={creatingInvite}
                  className="w-full rounded-xl bg-white text-black font-semibold text-sm py-2.5 hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {creatingInvite ? "Creating..." : "Invite"}
                </button>
              </div>
            </form>

            {latestInviteUrl && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-emerald-300 mb-1">
                    Invite link ready — share securely with the invitee:
                  </p>
                  <p className="text-xs font-mono text-white truncate">
                    {latestInviteUrl}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyInviteUrl(latestInviteUrl)}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 text-black px-3.5 py-2 text-xs font-semibold hover:bg-emerald-400 transition-colors cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Copy Invite Link
                    </>
                  )}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Members Table */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Members ({members.length})
            </h2>
            {loadingList && (
              <span className="text-xs text-gray-400">Refreshing...</span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-gray-400">
                  <th className="px-6 py-3 font-semibold">User ID</th>
                  <th className="px-6 py-3 font-semibold">Role</th>
                  <th className="px-6 py-3 font-semibold">Audience Tag</th>
                  <th className="px-6 py-3 font-semibold">Joined</th>
                  {isAdmin && (
                    <th className="px-6 py-3 font-semibold text-right">
                      Actions
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {members.length === 0 && !loadingList ? (
                  <tr>
                    <td
                      colSpan={isAdmin ? 5 : 4}
                      className="px-6 py-8 text-center text-sm text-gray-500"
                    >
                      No members found.
                    </td>
                  </tr>
                ) : (
                  members.map((member) => {
                    const isSelf = member.user_id === user?.id;
                    const busy = mutatingId === member.id;
                    return (
                      <tr
                        key={member.id}
                        className="hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-xs text-gray-200 break-all"
                              title={member.user_id}
                            >
                              {member.full_name?.trim() ||
                                member.email ||
                                member.user_id}
                              {member.full_name?.trim() && member.email && (
                                <span className="block text-[11px] text-gray-500">
                                  {member.email}
                                </span>
                              )}
                            </span>
                            {isSelf && (
                              <span className="rounded-full bg-[#B19EEF]/15 border border-[#B19EEF]/30 px-2 py-0.5 text-[10px] font-semibold text-[#B19EEF]">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          {isAdmin ? (
                            <select
                              aria-label={`Role for ${member.full_name?.trim() || member.email || member.user_id}`}
                              value={member.role}
                              disabled={busy}
                              onChange={(e) =>
                                void handleRoleChange(
                                  member.id,
                                  e.target.value as OrgRole
                                )
                              }
                              className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-white focus:outline-none focus:border-[#B19EEF]/60 disabled:opacity-50 cursor-pointer"
                            >
                              {ROLE_OPTIONS.map((opt) => (
                                <option
                                  key={opt.value}
                                  value={opt.value}
                                  className="bg-[#0b0e16] text-white"
                                >
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                ROLE_BADGE_STYLES[member.role] ??
                                "bg-white/10 text-gray-300 border-white/20"
                              }`}
                            >
                              {ROLE_LABELS[member.role] ?? member.role}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-xs text-gray-300">
                          {member.audience_tag ? (
                            <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono">
                              {member.audience_tag}
                            </span>
                          ) : (
                            <span className="text-gray-600">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-xs text-gray-400">
                          {formatDate(member.created_at)}
                        </td>
                        {isAdmin && (
                          <td className="px-6 py-4 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveMember(member)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 hover:text-red-200 transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remove
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Admin: Pending Invites Table */}
        {isAdmin && (
          <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/10">
              <h2 className="text-base font-semibold text-white">
                Pending Invites ({invites.length})
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-gray-400">
                    <th className="px-6 py-3 font-semibold">Email</th>
                    <th className="px-6 py-3 font-semibold">Role</th>
                    <th className="px-6 py-3 font-semibold">Audience Tag</th>
                    <th className="px-6 py-3 font-semibold">Expires</th>
                    <th className="px-6 py-3 font-semibold">Created</th>
                    <th className="px-6 py-3 font-semibold text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {invites.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-8 text-center text-sm text-gray-500"
                      >
                        No pending invites.
                      </td>
                    </tr>
                  ) : (
                    invites.map((invite) => {
                      const busy = mutatingId === invite.id;
                      return (
                        <tr
                          key={invite.id}
                          className="hover:bg-white/[0.02] transition-colors"
                        >
                          <td className="px-6 py-4 text-xs text-white font-medium">
                            {invite.email}
                          </td>
                          <td className="px-6 py-4">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                ROLE_BADGE_STYLES[invite.role] ??
                                "bg-white/10 text-gray-300 border-white/20"
                              }`}
                            >
                              {ROLE_LABELS[invite.role] ?? invite.role}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-xs text-gray-300">
                            {invite.audience_tag ? (
                              <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono">
                                {invite.audience_tag}
                              </span>
                            ) : (
                              <span className="text-gray-600">—</span>
                            )}
                          </td>
                          <td className="px-6 py-4 text-xs text-gray-400">
                            {formatDate(invite.expires_at)}
                          </td>
                          <td className="px-6 py-4 text-xs text-gray-400">
                            {formatDate(invite.created_at)}
                          </td>
                          <td className="px-6 py-4 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCancelInvite(invite)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 hover:text-red-200 transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              {busy ? "Canceling..." : "Cancel"}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

    </div>
  );
}

export default function OrgMembersPage() {
  return (
    <ProtectedRoute>
      <MembersContent />
    </ProtectedRoute>
  );
}
