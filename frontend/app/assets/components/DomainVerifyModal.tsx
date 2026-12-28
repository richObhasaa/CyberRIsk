"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { ApiError, domainApi, type OrgDomain } from "../../lib/apiClient";

interface DomainVerifyModalProps {
  open: boolean;
  orgId: string;
  orgName: string;
  canManage: boolean;
  onClose: () => void;
  onDomainsChanged: () => void;
}

interface VerifyFeedback {
  domainId: string;
  kind: "success" | "pending" | "error";
  message: string;
  expectedRecord?: string;
}

function formatDate(iso?: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function DomainVerifyModal({
  open,
  orgId,
  orgName,
  canManage,
  onClose,
  onDomainsChanged,
}: DomainVerifyModalProps) {
  const [domains, setDomains] = useState<OrgDomain[]>([]);
  const [loading, setLoading] = useState(false);
  const [newDomain, setNewDomain] = useState("");
  const [registering, setRegistering] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<VerifyFeedback | null>(null);

  const loadDomains = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await domainApi.list(orgId);
      setDomains(Array.isArray(res.domains) ? res.domains : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load organization domains."
      );
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  const [prevOpen, setPrevOpen] = useState(open);
  const [prevOrgId, setPrevOrgId] = useState(orgId);
  if (prevOpen !== open || prevOrgId !== orgId) {
    setPrevOpen(open);
    setPrevOrgId(orgId);
    if (open) {
      setFeedback(null);
      setError(null);
      setCopiedId(null);
      if (orgId) setLoading(true);
    }
  }

  useEffect(() => {
    if (!open || !orgId) return;
    let cancelled = false;
    domainApi
      .list(orgId)
      .then((res) => {
        if (cancelled) return;
        setDomains(Array.isArray(res.domains) ? res.domains : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to load organization domains."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, orgId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newDomain.trim().toLowerCase();
    if (!cleaned) {
      setError("Enter a domain name such as acme.com.");
      return;
    }

    setRegistering(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await domainApi.register(orgId, { domain: cleaned });
      setNewDomain("");
      setDomains((prev) => [res.domain, ...prev]);
      onDomainsChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to register domain."
      );
    } finally {
      setRegistering(false);
    }
  }

  async function handleVerify(domain: OrgDomain) {
    setVerifyingId(domain.id);
    setError(null);
    setFeedback(null);
    try {
      const res = await domainApi.verify(orgId, domain.id);
      if (res.verified) {
        setFeedback({
          domainId: domain.id,
          kind: "success",
          message: `Verified ownership of ${domain.domain}. Exposed-port scanning is now unlocked for matching assets.`,
        });
        if (res.domain) {
          setDomains((prev) =>
            prev.map((d) => (d.id === domain.id ? res.domain! : d))
          );
        } else {
          await loadDomains();
        }
        onDomainsChanged();
      } else {
        setFeedback({
          domainId: domain.id,
          kind: "pending",
          message:
            res.message ||
            "TXT verification record not found yet. DNS propagation can take a few minutes.",
          expectedRecord: res.expectedRecord || domain.verification_token,
        });
      }
    } catch (err) {
      setFeedback({
        domainId: domain.id,
        kind: "error",
        message:
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Verification check failed.",
      });
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleCopy(domain: OrgDomain) {
    try {
      await navigator.clipboard.writeText(domain.verification_token);
      setCopiedId(domain.id);
      setTimeout(() => setCopiedId((curr) => (curr === domain.id ? null : curr)), 2000);
    } catch {
      setError("Could not copy automatically. Please copy the TXT record manually.");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="domain-verify-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-white/15 bg-[#0a0d14] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-white/10">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#B19EEF]/15 border border-[#B19EEF]/30 text-[#B19EEF] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="domain-verify-title"
                className="text-lg font-bold text-white"
              >
                Verify Organization Domains
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Prove DNS ownership for{" "}
                <span className="text-white font-medium">{orgName}</span> to
                unlock active exposed-port checks on matching asset scans.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors cursor-pointer"
            aria-label="Close domain verification modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {/* Add Domain Form */}
          {canManage ? (
            <form
              onSubmit={handleRegister}
              className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3"
            >
              <label
                htmlFor="new-domain-input"
                className="block text-xs font-semibold text-gray-300"
              >
                Add a Domain
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="new-domain-input"
                  type="text"
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  placeholder="acme.com"
                  className="flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-[#B19EEF]/60"
                />
                <button
                  type="submit"
                  disabled={registering}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white text-black px-4 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  {registering ? "Adding..." : "Add Domain"}
                </button>
              </div>
              <p className="text-[11px] text-gray-500">
                Enter a bare domain or subdomain (no <code className="text-gray-400">https://</code> or path).
                Verifying an apex domain like <code className="text-gray-400">acme.com</code> also
                covers subdomains such as <code className="text-gray-400">api.acme.com</code>.
              </p>
            </form>
          ) : (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-xs text-gray-400">
              Only <span className="text-white font-medium">Org Admins</span> and{" "}
              <span className="text-white font-medium">Security Leads</span> can add or verify domains.
            </div>
          )}

          {/* Domain List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                Registered Domains ({domains.length})
              </h3>
              <button
                type="button"
                onClick={() => void loadDomains()}
                disabled={loading}
                className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            {loading && domains.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-white/[0.02] py-10 text-center text-xs text-gray-400">
                Loading domains...
              </div>
            ) : domains.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] py-10 px-6 text-center">
                <Globe className="w-7 h-7 text-gray-600 mx-auto mb-2" />
                <p className="text-sm font-medium text-gray-300">
                  No domains registered yet
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  Add your organization&apos;s domain above to generate a DNS TXT verification token.
                </p>
              </div>
            ) : (
              domains.map((domain) => {
                const isVerified = Boolean(domain.verified_at);
                const isVerifying = verifyingId === domain.id;
                const domainFeedback =
                  feedback?.domainId === domain.id ? feedback : null;
                const isCopied = copiedId === domain.id;

                return (
                  <div
                    key={domain.id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      isVerified
                        ? "border-emerald-500/25 bg-emerald-500/[0.04]"
                        : "border-white/10 bg-white/[0.02]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Globe
                          className={`w-4 h-4 shrink-0 ${
                            isVerified ? "text-emerald-400" : "text-gray-400"
                          }`}
                        />
                        <span className="font-mono text-sm font-semibold text-white truncate">
                          {domain.domain}
                        </span>
                      </div>

                      {isVerified ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" />
                          Verified · Ports Enabled
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                          <Clock className="w-3 h-3" />
                          Pending Verification
                        </span>
                      )}
                    </div>

                    {isVerified ? (
                      <p className="text-[11px] text-emerald-200/80">
                        Verified on {formatDate(domain.verified_at)}. Assets on{" "}
                        <span className="font-mono">{domain.domain}</span> and its
                        subdomains use <span className="font-mono">passive_plus_ports</span>.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        <p className="text-[11px] text-gray-400">
                          Add this DNS TXT record at your domain provider, then click{" "}
                          <span className="text-white font-medium">Verify Now</span>:
                        </p>
                        <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#05070b] px-3 py-2">
                          <code className="flex-1 text-xs font-mono text-[#d3c8fa] break-all select-all">
                            TXT @ {domain.verification_token}
                          </code>
                          <button
                            type="button"
                            onClick={() => void handleCopy(domain)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.12] transition-colors cursor-pointer"
                            title="Copy TXT record value"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                Copy
                              </>
                            )}
                          </button>
                        </div>

                        {canManage && (
                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              disabled={isVerifying}
                              onClick={() => void handleVerify(domain)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#B19EEF] text-[#07090e] px-3.5 py-1.5 text-xs font-semibold hover:bg-[#c6b7f5] transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isVerifying ? "animate-spin" : ""}`}
                              />
                              {isVerifying ? "Checking DNS..." : "Verify Now"}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {domainFeedback && (
                      <div
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          domainFeedback.kind === "success"
                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                            : domainFeedback.kind === "pending"
                              ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
                              : "border-red-500/35 bg-red-500/10 text-red-200"
                        }`}
                      >
                        <p>{domainFeedback.message}</p>
                        {domainFeedback.expectedRecord && (
                          <p className="mt-1 font-mono text-[11px] opacity-90 break-all">
                            Expected: {domainFeedback.expectedRecord}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-4 border-t border-white/10 bg-white/[0.015]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-gray-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
