"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import { SelectInput, TextInput } from "../components/formComponents";
import { useOrg } from "../context/OrgContext";
import {
  ApiError,
  evidenceApi,
  type AuditorStatus,
  type EvidenceArtifact,
  type EvidenceDocType,
} from "../lib/apiClient";

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = ".pdf,.png,.jpg,.jpeg,.docx,.txt,.json,.csv";

const DOC_TYPE_OPTIONS: { label: string; value: EvidenceDocType }[] = [
  { label: "Policy", value: "policy" },
  { label: "Screenshot", value: "screenshot" },
  { label: "Log Export", value: "log" },
  { label: "Audit / Scan Report", value: "report" },
  { label: "Config Export", value: "config_export" },
];

const DOC_TYPE_LABEL: Record<EvidenceDocType, string> = {
  policy: "Policy",
  screenshot: "Screenshot",
  log: "Log",
  report: "Report",
  config_export: "Config Export",
};

const AUDITOR_STATUS_BADGE: Record<
  AuditorStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Pending",
    className: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  },
  verified: {
    label: "Verified",
    className: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  },
  rejected: {
    label: "Rejected",
    className: "border-red-500/35 bg-red-500/15 text-red-300",
  },
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUploadError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "INVALID_FILE_SIGNATURE") {
      return "INVALID_FILE_SIGNATURE: File contents do not match an allowed format (PDF, PNG, JPEG, DOCX, TXT/JSON/CSV). Renamed executables or HTML/script files are blocked.";
    }
    if (err.code === "FILE_TOO_LARGE") {
      return "FILE_TOO_LARGE: File exceeds the 10 MB maximum upload size.";
    }
    return `${err.code}: ${err.message}`;
  }
  if (err instanceof Error) return err.message;
  return "Failed to upload evidence artifact.";
}

function EvidenceVaultContent() {
  const { activeOrg, role, user } = useOrg();
  const canUpload =
    role === "org_admin" || role === "security_lead" || role === "contributor";
  const canDelete = role === "org_admin" || role === "security_lead";
  const isAuditor = role === "auditor";

  const [items, setItems] = useState<EvidenceArtifact[]>([]);
  const [loading, setLoading] = useState(() => Boolean(activeOrg?.id));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<EvidenceDocType>("policy");
  const [evidenceDate, setEvidenceDate] = useState(todayIso());
  const [expiresAt, setExpiresAt] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Action states
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingItem, setDeletingItem] = useState<EvidenceArtifact | null>(
    null
  );
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  // Reject modal (auditor only)
  const [rejectTarget, setRejectTarget] = useState<EvidenceArtifact | null>(
    null
  );
  const [rejectNote, setRejectNote] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);

  // Filter
  const [statusFilter, setStatusFilter] = useState<"all" | AuditorStatus | "expired">("all");

  const activeOrgId = activeOrg?.id;

  const loadEvidence = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await evidenceApi.list(activeOrgId);
      setItems(Array.isArray(res.evidence) ? res.evidence : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load evidence vault."
      );
    } finally {
      setLoading(false);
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
    evidenceApi
      .list(activeOrgId)
      .then((res) => {
        if (cancelled) return;
        setItems(Array.isArray(res.evidence) ? res.evidence : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to load evidence vault."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  function handlePickedFile(file: File | null) {
    setUploadError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > MAX_BYTES) {
      setUploadError(
        `FILE_TOO_LARGE: "${file.name}" is ${formatBytes(file.size)}. Maximum allowed size is 10 MB.`
      );
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
    if (!title.trim()) {
      const base = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      if (base) setTitle(base);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id) return;
    setUploadError(null);
    setNotice(null);

    if (!selectedFile) {
      setUploadError("Please choose an evidence file to upload.");
      return;
    }
    if (title.trim().length < 2) {
      setUploadError("Title must be at least 2 characters.");
      return;
    }
    if (!evidenceDate) {
      setUploadError("Evidence date is required.");
      return;
    }
    if (expiresAt && expiresAt < evidenceDate) {
      setUploadError("Expiry date cannot be earlier than evidence date.");
      return;
    }

    const formData = new FormData();
    formData.append("file", selectedFile);
    formData.append("title", title.trim());
    formData.append("doc_type", docType);
    formData.append("evidence_date", evidenceDate);
    if (expiresAt) {
      formData.append("expires_at", expiresAt);
    }

    try {
      setUploading(true);
      await evidenceApi.upload(activeOrg.id, formData);
      setSelectedFile(null);
      setTitle("");
      setExpiresAt("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice("Evidence artifact uploaded and SHA-256 hashed.");
      await loadEvidence();
    } catch (err) {
      setUploadError(formatUploadError(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(item: EvidenceArtifact) {
    if (!activeOrg?.id) return;
    setError(null);
    setDownloadingId(item.id);
    try {
      const res = await evidenceApi.download(activeOrg.id, item.id);
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to generate signed download URL."
      );
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleVerify(item: EvidenceArtifact) {
    if (!activeOrg?.id) return;
    setError(null);
    setNotice(null);
    setVerifyingId(item.id);
    try {
      await evidenceApi.verify(activeOrg.id, item.id, {
        auditor_status: "verified",
      });
      setNotice(`Marked "${item.title}" as verified.`);
      await loadEvidence();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to verify evidence."
      );
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleConfirmReject(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id || !rejectTarget) return;
    setRejectError(null);
    if (rejectNote.trim().length < 5) {
      setRejectError("Rejection reason must be at least 5 characters.");
      return;
    }

    try {
      setVerifyingId(rejectTarget.id);
      await evidenceApi.verify(activeOrg.id, rejectTarget.id, {
        auditor_status: "rejected",
        auditor_note: rejectNote.trim(),
      });
      setNotice(`Rejected "${rejectTarget.title}".`);
      setRejectTarget(null);
      setRejectNote("");
      await loadEvidence();
    } catch (err) {
      setRejectError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to reject evidence."
      );
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!activeOrg?.id || !deletingItem) return;
    setError(null);
    setNotice(null);
    setDeleteBusy(true);
    try {
      await evidenceApi.remove(activeOrg.id, deletingItem.id);
      setNotice(`Deleted "${deletingItem.title}".`);
      setDeletingItem(null);
      await loadEvidence();
    } catch (err) {
      setDeletingItem(null);
      if (err instanceof ApiError && err.code === "EVIDENCE_LOCKED") {
        setError(
          "EVIDENCE_LOCKED: This artifact is referenced by a finalized assessment and cannot be deleted."
        );
      } else {
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : "Failed to delete evidence."
        );
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  const filteredItems = useMemo(() => {
    const today = todayIso();
    return items.filter((item) => {
      const expired = item.is_expired ?? item.expires_at < today;
      if (statusFilter === "all") return true;
      if (statusFilter === "expired") return expired;
      return item.auditor_status === statusFilter;
    });
  }, [items, statusFilter]);

  const counts = useMemo(() => {
    const today = todayIso();
    return {
      all: items.length,
      pending: items.filter((i) => i.auditor_status === "pending").length,
      verified: items.filter((i) => i.auditor_status === "verified").length,
      rejected: items.filter((i) => i.auditor_status === "rejected").length,
      expired: items.filter((i) => i.is_expired ?? i.expires_at < today).length,
    };
  }, [items]);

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
              <FileCheck2 className="w-7 h-7 text-[#B19EEF]" />
              Evidence Vault
            </h1>
            <p className="text-sm text-gray-400">
              {activeOrg ? (
                <>
                  Immutable SHA-256 hashed artifacts for{" "}
                  <span className="text-white font-medium">{activeOrg.name}</span>.
                  Downloads are served via 5-minute signed URLs.
                </>
              ) : (
                "Select an organization to manage security evidence."
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadEvidence()}
            disabled={loading || !activeOrg}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] disabled:opacity-50 transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Notices / Errors */}
        {error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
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
          <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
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

        {!activeOrg ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-10 text-center text-sm text-gray-400">
            No active organization selected. Return to{" "}
            <Link href="/dashboard" className="text-[#B19EEF] underline">
              Dashboard
            </Link>{" "}
            to create or pick one.
          </div>
        ) : (
          <>
            {/* Upload Panel */}
            {canUpload && (
              <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl p-6">
                <h2 className="text-sm font-semibold text-white mb-4 flex items-center gap-2">
                  <UploadCloud className="w-4 h-4 text-[#B19EEF]" />
                  Upload Evidence Artifact
                </h2>

                {uploadError && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
                  >
                    <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{uploadError}</span>
                  </div>
                )}

                <form onSubmit={handleUpload} className="space-y-4">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      handlePickedFile(e.dataTransfer.files?.[0] ?? null);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`rounded-xl border-2 border-dashed p-5 text-center cursor-pointer transition-colors ${
                      dragging
                        ? "border-[#B19EEF] bg-[#B19EEF]/10"
                        : "border-white/15 bg-white/[0.02] hover:border-[#B19EEF]/50"
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={ACCEPTED_EXTENSIONS}
                      className="hidden"
                      onChange={(e) =>
                        handlePickedFile(e.target.files?.[0] ?? null)
                      }
                    />
                    {selectedFile ? (
                      <div className="flex flex-col sm:flex-row items-center justify-center gap-2 text-sm">
                        <FileText className="w-5 h-5 text-[#B19EEF]" />
                        <span className="font-medium text-white">
                          {selectedFile.name}
                        </span>
                        <span className="text-xs text-gray-400">
                          ({formatBytes(selectedFile.size)})
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedFile(null);
                            if (fileInputRef.current)
                              fileInputRef.current.value = "";
                          }}
                          className="text-xs text-red-300 hover:text-red-200 underline ml-2 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-sm text-gray-200 font-medium">
                          Drop a file here or click to browse
                        </p>
                        <p className="text-xs text-gray-500">
                          Allowed: PDF, PNG, JPG/JPEG, DOCX, TXT, JSON, CSV · Max
                          10 MB · Magic-byte verified
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <TextInput
                      label="Title *"
                      placeholder="e.g. MFA Policy v2.1"
                      value={title}
                      onChange={setTitle}
                    />
                    <SelectInput
                      label="Document Type *"
                      value={docType}
                      onChange={(v) => setDocType(v as EvidenceDocType)}
                      options={DOC_TYPE_OPTIONS}
                    />
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-gray-300">
                        Evidence Date *
                      </label>
                      <input
                        type="date"
                        value={evidenceDate}
                        onChange={(e) => setEvidenceDate(e.target.value)}
                        required
                        className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs font-medium text-gray-300">
                        Expires At{" "}
                        <span className="text-gray-500">
                          (default {addDaysIso(evidenceDate || todayIso(), 365)})
                        </span>
                      </label>
                      <input
                        type="date"
                        value={expiresAt}
                        min={evidenceDate}
                        onChange={(e) => setExpiresAt(e.target.value)}
                        className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={uploading || !selectedFile}
                      className="inline-flex items-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <UploadCloud className="w-4 h-4" />
                      {uploading ? "Uploading & Hashing..." : "Upload Evidence"}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["all", "All", counts.all],
                  ["pending", "Pending", counts.pending],
                  ["verified", "Verified", counts.verified],
                  ["rejected", "Rejected", counts.rejected],
                  ["expired", "Expired", counts.expired],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    statusFilter === key
                      ? "border-[#B19EEF]/60 bg-[#B19EEF]/20 text-white"
                      : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white hover:border-white/25"
                  }`}
                >
                  {label}{" "}
                  <span className="ml-1 text-[10px] opacity-75">{count}</span>
                </button>
              ))}
            </div>

            {/* Vault Table */}
            <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 overflow-hidden">
              {loading && items.length === 0 ? (
                <div className="p-12 text-center text-sm text-gray-400">
                  Loading evidence artifacts...
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <FileCheck2 className="w-8 h-8 text-gray-600 mx-auto" />
                  <p className="text-sm font-medium text-gray-300">
                    No evidence artifacts found
                  </p>
                  <p className="text-xs text-gray-500">
                    {canUpload
                      ? "Upload a policy, screenshot, log, or report above to build your vault."
                      : "No artifacts match the current filter."}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-[11px] font-semibold uppercase tracking-wider text-gray-400 bg-white/[0.02]">
                        <th className="py-3.5 px-4">Artifact</th>
                        <th className="py-3.5 px-4">Type</th>
                        <th className="py-3.5 px-4">SHA-256</th>
                        <th className="py-3.5 px-4">Evidence / Expiry</th>
                        <th className="py-3.5 px-4">Auditor Status</th>
                        <th className="py-3.5 px-4 text-center">Linked</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] text-xs">
                      {filteredItems.map((item) => {
                        const expired =
                          item.is_expired ?? item.expires_at < todayIso();
                        const badge = AUDITOR_STATUS_BADGE[item.auditor_status];
                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-white/[0.02] transition-colors"
                          >
                            <td className="py-3.5 px-4 max-w-[260px]">
                              <div className="font-semibold text-white truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-gray-500 truncate mt-0.5">
                                {item.original_filename} ·{" "}
                                {formatBytes(item.size_bytes)}
                              </div>
                              {item.auditor_note && (
                                <div className="text-[11px] text-amber-200/90 mt-1 rounded-md border border-amber-500/20 bg-amber-500/[0.06] px-2 py-0.5">
                                  Auditor: {item.auditor_note}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-gray-300">
                                {DOC_TYPE_LABEL[item.doc_type] ?? item.doc_type}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px] text-gray-400">
                              <span title={item.sha256_hash}>
                                {item.sha256_hash.slice(0, 12)}…
                              </span>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-gray-200 font-mono text-[11px]">
                                {item.evidence_date}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="text-[11px] font-mono text-gray-500">
                                  exp {item.expires_at}
                                </span>
                                {expired && (
                                  <span className="rounded-full border border-red-500/40 bg-red-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-red-300">
                                    Expired
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-center">
                              <span className="inline-flex items-center justify-center rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-gray-300">
                                {item.linked_control_count ?? 0}
                              </span>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => void handleDownload(item)}
                                  disabled={downloadingId === item.id}
                                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-gray-200 hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
                                  title="Download via 5-minute signed URL"
                                >
                                  <Download className="w-3 h-3" />
                                  {downloadingId === item.id
                                    ? "..."
                                    : "Download"}
                                </button>

                                {isAuditor && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => void handleVerify(item)}
                                      title={item.uploaded_by === user?.id ? "You uploaded this file, so another auditor has to verify or reject it." : undefined}
                                      disabled={
                                        verifyingId === item.id ||
                                        item.auditor_status === "verified" ||
                                        item.uploaded_by === user?.id
                                      }
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
                                    >
                                      <ShieldCheck className="w-3 h-3" />
                                      Verify
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectTarget(item);
                                        setRejectNote(item.auditor_note ?? "");
                                        setRejectError(null);
                                      }}
                                      title={item.uploaded_by === user?.id ? "You uploaded this file, so another auditor has to verify or reject it." : undefined}
                                      disabled={verifyingId === item.id || item.uploaded_by === user?.id}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-40 cursor-pointer"
                                    >
                                      <XCircle className="w-3 h-3" />
                                      Reject
                                    </button>
                                    {item.uploaded_by === user?.id && (
                                      <span className="text-[10px] text-gray-400 max-w-[180px]">
                                        You uploaded this file, so another auditor has to verify or reject it.
                                      </span>
                                    )}
                                  </>
                                )}

                                {canDelete && (
                                  <button
                                    type="button"
                                    onClick={() => setDeletingItem(item)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-gray-400 hover:text-red-300 hover:border-red-500/35 hover:bg-red-500/10 cursor-pointer"
                                    title="Delete evidence artifact"
                                    aria-label={`Delete ${item.title}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Reject Evidence Modal (Auditor Only) */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-evidence-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="reject-evidence-title"
                  className="text-lg font-bold text-white"
                >
                  Reject Evidence
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  {rejectTarget.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {rejectError && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                {rejectError}
              </div>
            )}

            <form onSubmit={handleConfirmReject} className="space-y-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-gray-300">
                  Rejection Reason (min 5 characters) *
                </label>
                <textarea
                  rows={3}
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  placeholder="Explain why this evidence artifact is insufficient or invalid..."
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-red-500/60"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingId === rejectTarget.id}
                  className="rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white hover:bg-red-400 disabled:opacity-50 cursor-pointer"
                >
                  {verifyingId === rejectTarget.id
                    ? "Saving..."
                    : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-evidence-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Lock className="w-5 h-5 text-red-400" />
                <h2
                  id="delete-evidence-title"
                  className="text-lg font-bold text-white"
                >
                  Delete Evidence Artifact?
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDeletingItem(null)}
                className="text-gray-400 hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-gray-300 leading-relaxed">
              This will permanently remove{" "}
              <span className="font-semibold text-white">
                {deletingItem.title}
              </span>{" "}
              from storage and unlink it from non-finalized assessments. If it
              is referenced by a finalized assessment, deletion will be blocked
              with <span className="font-mono text-red-300">EVIDENCE_LOCKED</span>.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingItem(null)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs text-gray-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleteBusy}
                className="rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white hover:bg-red-400 disabled:opacity-50 cursor-pointer"
              >
                {deleteBusy ? "Deleting..." : "Delete Artifact"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function EvidenceVaultPage() {
  return (
    <ProtectedRoute>
      <EvidenceVaultContent />
    </ProtectedRoute>
  );
}
