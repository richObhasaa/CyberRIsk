"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  FileCheck2,
  Link2,
  Search,
  Unlink,
  UploadCloud,
  X,
} from "lucide-react";
import { SelectInput, TextInput } from "../../../components/formComponents";
import {
  ApiError,
  evidenceApi,
  type EvidenceArtifact,
  type EvidenceDocType,
} from "../../../lib/apiClient";

const DOC_TYPE_OPTIONS: { label: string; value: EvidenceDocType }[] = [
  { label: "Policy", value: "policy" },
  { label: "Screenshot", value: "screenshot" },
  { label: "Log Export", value: "log" },
  { label: "Report", value: "report" },
  { label: "Config Export", value: "config_export" },
];

const ACCEPTED_EXTENSIONS = ".pdf,.png,.jpg,.jpeg,.docx,.txt,.json,.csv";
const MAX_BYTES = 10 * 1024 * 1024;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

interface EvidencePickerDrawerProps {
  open: boolean;
  orgId: string;
  controlCode: string;
  controlTitle: string;
  linkedEvidenceIds: string[];
  onClose: () => void;
  onLink: (evidenceId: string) => Promise<void>;
  onUnlink: (evidenceId: string) => Promise<void>;
}

export default function EvidencePickerDrawer({
  open,
  orgId,
  controlCode,
  controlTitle,
  linkedEvidenceIds,
  onClose,
  onLink,
  onUnlink,
}: EvidencePickerDrawerProps) {
  const [tab, setTab] = useState<"vault" | "upload">("vault");
  const [vault, setVault] = useState<EvidenceArtifact[]>([]);
  const [loading, setLoading] = useState(Boolean(open && orgId));
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Quick upload state
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<EvidenceDocType>("policy");
  const [evidenceDate, setEvidenceDate] = useState(todayIso());
  const [expiresAt, setExpiresAt] = useState("");
  const [uploading, setUploading] = useState(false);

  const loadVault = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await evidenceApi.list(orgId);
      setVault(Array.isArray(res.evidence) ? res.evidence : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load org evidence vault."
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
    if (open && orgId) {
      setTab("vault");
      setError(null);
      setLoading(true);
    }
  }

  useEffect(() => {
    if (!open || !orgId) return;
    let cancelled = false;
    evidenceApi
      .list(orgId)
      .then((res) => {
        if (cancelled) return;
        setVault(Array.isArray(res.evidence) ? res.evidence : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load org evidence vault."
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const filtered = vault.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.original_filename.toLowerCase().includes(q) ||
      item.doc_type.toLowerCase().includes(q)
    );
  });

  async function handleToggleLink(item: EvidenceArtifact) {
    setError(null);
    setBusyId(item.id);
    try {
      if (linkedEvidenceIds.includes(item.id)) {
        await onUnlink(item.id);
      } else {
        await onLink(item.id);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : "Failed to update evidence link."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleUploadAndLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!file) {
      setError("Select a file to upload.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("FILE_TOO_LARGE: File exceeds 10 MB limit.");
      return;
    }
    if (title.trim().length < 2) {
      setError("Title must be at least 2 characters.");
      return;
    }

    const fd = new FormData();
    fd.append("file", file);
    fd.append("title", title.trim());
    fd.append("doc_type", docType);
    fd.append("evidence_date", evidenceDate);
    if (expiresAt) fd.append("expires_at", expiresAt);

    try {
      setUploading(true);
      const uploaded = await evidenceApi.upload(orgId, fd);
      await onLink(uploaded.evidence.id);
      setFile(null);
      setTitle("");
      setExpiresAt("");
      if (fileRef.current) fileRef.current.value = "";
      await loadVault();
      setTab("vault");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError("Failed to upload and link evidence.");
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidence-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg h-full flex flex-col bg-[#0a0d14] border-l border-white/15 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b border-white/10">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-widest text-[#B19EEF]">
              <FileCheck2 className="w-3.5 h-3.5" />
              Link Evidence · {controlCode}
            </div>
            <h2
              id="evidence-picker-title"
              className="text-base font-bold text-white truncate mt-1"
            >
              {controlTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white cursor-pointer"
            aria-label="Close evidence picker"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-white/10 px-6 pt-3 gap-4 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTab("vault")}
            className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
              tab === "vault"
                ? "border-[#B19EEF] text-white"
                : "border-transparent text-gray-400 hover:text-white"
            }`}
          >
            Org Vault ({vault.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("upload")}
            className={`pb-2.5 border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
              tab === "upload"
                ? "border-[#B19EEF] text-white"
                : "border-transparent text-gray-400 hover:text-white"
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            Upload &amp; Link New
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {tab === "vault" ? (
            <>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search artifacts by title, filename, or type..."
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] pl-9 pr-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#B19EEF]/60"
                />
              </div>

              {loading ? (
                <div className="py-10 text-center text-xs text-gray-400">
                  Loading evidence vault...
                </div>
              ) : filtered.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-xs text-gray-500 space-y-2">
                  <p>No matching artifacts in the vault.</p>
                  <button
                    type="button"
                    onClick={() => setTab("upload")}
                    className="text-[#B19EEF] hover:underline font-semibold cursor-pointer"
                  >
                    Upload a new artifact instead →
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {filtered.map((item) => {
                    const isLinked = linkedEvidenceIds.includes(item.id);
                    const expired = item.is_expired ?? item.expires_at < todayIso();
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
                          isLinked
                            ? "border-[#B19EEF]/45 bg-[#B19EEF]/[0.08]"
                            : "border-white/10 bg-white/[0.02]"
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-white truncate">
                              {item.title}
                            </span>
                            <span
                              className={`rounded-full border px-1.5 py-0.2 text-[9px] font-semibold uppercase ${
                                item.auditor_status === "verified"
                                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                  : item.auditor_status === "rejected"
                                    ? "border-red-500/35 bg-red-500/15 text-red-300"
                                    : "border-amber-500/35 bg-amber-500/15 text-amber-300"
                              }`}
                            >
                              {item.auditor_status}
                            </span>
                            {expired && (
                              <span className="rounded-full border border-red-500/35 bg-red-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-red-300">
                                Expired
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400 font-mono truncate">
                            {item.doc_type} · {item.sha256_hash.slice(0, 10)}… ·
                            exp {item.expires_at}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleToggleLink(item)}
                          disabled={busyId === item.id}
                          className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50 ${
                            isLinked
                              ? "border-white/20 bg-white/[0.06] text-gray-200 hover:border-red-500/40 hover:text-red-300"
                              : "border-[#B19EEF]/40 bg-[#B19EEF]/15 text-[#d3c8fa] hover:bg-[#B19EEF]/25"
                          }`}
                        >
                          {isLinked ? (
                            <>
                              <Unlink className="w-3 h-3" />
                              Unlink
                            </>
                          ) : (
                            <>
                              <Link2 className="w-3 h-3" />
                              Link
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleUploadAndLink} className="space-y-4">
              <div
                onClick={() => fileRef.current?.click()}
                className="rounded-xl border-2 border-dashed border-white/15 bg-white/[0.02] hover:border-[#B19EEF]/50 p-5 text-center cursor-pointer transition-colors"
              >
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPTED_EXTENSIONS}
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] ?? null;
                    setFile(picked);
                    if (picked && !title.trim()) {
                      setTitle(
                        picked.name
                          .replace(/\.[^.]+$/, "")
                          .replace(/[_-]+/g, " ")
                          .trim()
                      );
                    }
                  }}
                />
                {file ? (
                  <p className="text-xs text-white font-medium flex items-center justify-center gap-1.5">
                    <Check className="w-4 h-4 text-emerald-400" />
                    {file.name}
                  </p>
                ) : (
                  <div className="space-y-1">
                    <p className="text-xs text-gray-200 font-medium">
                      Click to choose file
                    </p>
                    <p className="text-[11px] text-gray-500">
                      PDF, PNG, JPG, DOCX, TXT, JSON, CSV · ≤10 MB
                    </p>
                  </div>
                )}
              </div>

              <TextInput
                label="Title *"
                placeholder="e.g. Okta MFA Enforcement Screenshot"
                value={title}
                onChange={setTitle}
              />

              <SelectInput
                label="Document Type *"
                value={docType}
                onChange={(v) => setDocType(v as EvidenceDocType)}
                options={DOC_TYPE_OPTIONS}
              />

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-gray-300">
                    Evidence Date *
                  </label>
                  <input
                    type="date"
                    value={evidenceDate}
                    onChange={(e) => setEvidenceDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-gray-300">
                    Expires At (optional)
                  </label>
                  <input
                    type="date"
                    value={expiresAt}
                    min={evidenceDate}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#B19EEF]/60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={uploading || !file}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white text-black px-4 py-2.5 text-xs font-semibold hover:bg-gray-200 disabled:opacity-50 cursor-pointer"
              >
                <UploadCloud className="w-4 h-4" />
                {uploading ? "Uploading & Linking..." : "Upload & Link Immediately"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
