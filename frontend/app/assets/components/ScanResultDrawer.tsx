"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  ExternalLink,
  History,
  Minus,
  Shield,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ApiError,
  assetApi,
  scannerApi,
  type AssetScan,
  type FindingSeverity,
  type OrgAsset,
  type ScanDiffResult,
  type ScanFinding,
} from "../../lib/apiClient";
import { getScoreColor, getScoreLabel } from "../../lib/resultUtilsweb";

interface ScanResultDrawerProps {
  open: boolean;
  orgId: string;
  asset: OrgAsset | null;
  initialScan?: AssetScan | null;
  initialFindings?: ScanFinding[] | null;
  initialDiff?: ScanDiffResult | null;
  onClose: () => void;
}

const SEVERITY_ORDER: FindingSeverity[] = ["critical", "high", "medium", "low"];

const SEVERITY_STYLES: Record<FindingSeverity, string> = {
  critical: "border-red-500/35 bg-red-500/15 text-red-300",
  high: "border-orange-500/35 bg-orange-500/15 text-orange-300",
  medium: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  low: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
};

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

export default function ScanResultDrawer({
  open,
  orgId,
  asset,
  initialScan = null,
  initialFindings = null,
  initialDiff = null,
  onClose,
}: ScanResultDrawerProps) {
  const [history, setHistory] = useState<AssetScan[]>([]);
  const [selectedScan, setSelectedScan] = useState<AssetScan | null>(null);
  const [findings, setFindings] = useState<ScanFinding[]>([]);
  const [diff, setDiff] = useState<ScanDiffResult | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingFindings, setLoadingFindings] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadScanDetails = useCallback(async (scanId: string) => {
    setLoadingFindings(true);
    setError(null);
    try {
      const res = await scannerApi.getScan(scanId);
      setSelectedScan(res.scan);
      setFindings(Array.isArray(res.findings) ? res.findings : []);
      setDiff(res.scan.diff_json ?? null);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load scan details."
      );
    } finally {
      setLoadingFindings(false);
    }
  }, []);

  const [prevDrawerKey, setPrevDrawerKey] = useState({
    open,
    assetId: asset?.id ?? null,
    orgId,
    initialScan,
    initialFindings,
    initialDiff,
  });
  if (
    prevDrawerKey.open !== open ||
    prevDrawerKey.assetId !== (asset?.id ?? null) ||
    prevDrawerKey.orgId !== orgId ||
    prevDrawerKey.initialScan !== initialScan ||
    prevDrawerKey.initialFindings !== initialFindings ||
    prevDrawerKey.initialDiff !== initialDiff
  ) {
    setPrevDrawerKey({
      open,
      assetId: asset?.id ?? null,
      orgId,
      initialScan,
      initialFindings,
      initialDiff,
    });
    if (open && asset && orgId) {
      setError(null);
      setLoadingHistory(true);
      if (initialScan) {
        setSelectedScan(initialScan);
        setFindings(initialFindings ?? []);
        setDiff(initialDiff ?? initialScan.diff_json ?? null);
      } else {
        setSelectedScan(null);
        setFindings([]);
        setDiff(null);
      }
    }
  }

  useEffect(() => {
    if (!open || !asset || !orgId) return;

    let cancelled = false;
    const assetId = asset.id;

    async function loadHistory() {
      try {
        const res = await assetApi.listScans(orgId, assetId);
        if (cancelled) return;
        const list = Array.isArray(res.scans) ? res.scans : [];
        setHistory(list);

        const targetScanId =
          !initialScan && list.length > 0
            ? list[0].id
            : initialScan && !initialFindings
              ? initialScan.id
              : null;

        if (targetScanId) {
          setLoadingFindings(true);
          try {
            const detailRes = await scannerApi.getScan(targetScanId);
            if (cancelled) return;
            setSelectedScan(detailRes.scan);
            setFindings(Array.isArray(detailRes.findings) ? detailRes.findings : []);
            setDiff(detailRes.scan.diff_json ?? null);
          } catch (err) {
            if (cancelled) return;
            setError(
              err instanceof ApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : "Failed to load scan details."
            );
          } finally {
            if (!cancelled) setLoadingFindings(false);
          }
        }
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to load scan history."
        );
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [open, asset, orgId, initialScan, initialFindings, initialDiff]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !asset) return null;

  const activeDiff = diff ?? selectedScan?.diff_json ?? null;
  const openPortsRaw = selectedScan?.observations_json?.openPorts;
  const openPorts = Array.isArray(openPortsRaw)
    ? openPortsRaw.filter((p): p is number => typeof p === "number")
    : null;

  const counts: Record<FindingSeverity, number> = {
    critical:
      selectedScan?.summary_counts_json?.critical ??
      findings.filter((f) => f.severity === "critical").length,
    high:
      selectedScan?.summary_counts_json?.high ??
      findings.filter((f) => f.severity === "high").length,
    medium:
      selectedScan?.summary_counts_json?.medium ??
      findings.filter((f) => f.severity === "medium").length,
    low:
      selectedScan?.summary_counts_json?.low ??
      findings.filter((f) => f.severity === "low").length,
  };

  const sortedFindings = [...findings].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl h-full flex flex-col bg-[#0a0d14] border-l border-white/15 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-white/10">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-[#B19EEF]">
                Asset Scan Report
              </span>
              {asset.status === "retired" && (
                <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  Retired · Read-Only
                </span>
              )}
            </div>
            <h2
              id="scan-drawer-title"
              className="text-lg font-bold text-white truncate"
            >
              {asset.name}
            </h2>
            <p className="text-xs font-mono text-gray-400 truncate mt-0.5">
              {selectedScan?.target_url || asset.url || asset.hostname || "—"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors cursor-pointer shrink-0"
            aria-label="Close scan drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Scan History Picker */}
          {history.length > 1 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                <History className="w-3.5 h-3.5" />
                Scan History ({history.length})
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {history.map((item) => {
                  const isSelected = selectedScan?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void loadScanDetails(item.id)}
                      className={`shrink-0 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "border-[#B19EEF]/60 bg-[#B19EEF]/15"
                          : "border-white/10 bg-white/[0.02] hover:border-white/25"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="text-sm font-bold tabular-nums"
                          style={{ color: getScoreColor(item.score) }}
                        >
                          {item.score}
                        </span>
                        <span className="text-[10px] font-mono text-gray-400">
                          {item.scan_profile === "passive_plus_ports"
                            ? "ports"
                            : "passive"}
                        </span>
                      </div>
                      <div className="text-[10px] text-gray-500 mt-0.5">
                        {formatDate(item.scanned_at)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!selectedScan && (loadingHistory || loadingFindings) ? (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] py-16 text-center text-sm text-gray-400">
              Loading scan details...
            </div>
          ) : !selectedScan ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] py-14 px-6 text-center">
              <Shield className="w-8 h-8 text-gray-600 mx-auto mb-2.5" />
              <p className="text-sm font-medium text-gray-300">
                No scans recorded for this asset yet
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {asset.status === "retired"
                  ? "This asset was retired without any persisted scans."
                  : asset.url
                    ? "Close this drawer and click Run Scan to capture a baseline security posture snapshot."
                    : "Add a URL to this asset to enable automated passive scanning."}
              </p>
            </div>
          ) : (
            <>
              {/* Score & Metadata Hero */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div
                      className="w-20 h-20 rounded-2xl border-2 flex flex-col items-center justify-center shrink-0"
                      style={{
                        borderColor: `${getScoreColor(selectedScan.score)}66`,
                        backgroundColor: `${getScoreColor(selectedScan.score)}14`,
                      }}
                    >
                      <span
                        className="text-3xl font-extrabold tabular-nums leading-none"
                        style={{ color: getScoreColor(selectedScan.score) }}
                      >
                        {selectedScan.score}
                      </span>
                      <span className="text-[10px] text-gray-400 mt-0.5">/ 100</span>
                    </div>

                    <div className="space-y-1.5">
                      <div
                        className="text-base font-bold"
                        style={{ color: getScoreColor(selectedScan.score) }}
                      >
                        {getScoreLabel(selectedScan.score)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedScan.scan_profile === "passive_plus_ports" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300 font-mono">
                            <ShieldCheck className="w-3 h-3" />
                            passive_plus_ports
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-300 font-mono">
                            <ShieldAlert className="w-3 h-3" />
                            passive_only
                          </span>
                        )}
                        {selectedScan.resolved_ip && (
                          <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-gray-300">
                            IP: {selectedScan.resolved_ip}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-400">
                        Scanned {formatDate(selectedScan.scanned_at)}
                      </p>
                    </div>
                  </div>

                  <Link
                    href={`/check-url/result?scanId=${encodeURIComponent(selectedScan.id)}`}
                    className="self-start sm:self-center inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-200 hover:bg-white/[0.1] transition-colors shrink-0"
                  >
                    Full View
                    <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>

                {/* Severity Counts */}
                <div className="grid grid-cols-4 gap-2 mt-4 pt-4 border-t border-white/[0.08]">
                  {SEVERITY_ORDER.map((sev) => (
                    <div
                      key={sev}
                      className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-center"
                    >
                      <div className="text-[10px] uppercase tracking-wider text-gray-400">
                        {sev}
                      </div>
                      <div
                        className={`text-lg font-bold tabular-nums mt-0.5 ${
                          counts[sev] > 0
                            ? sev === "critical"
                              ? "text-red-300"
                              : sev === "high"
                                ? "text-orange-300"
                                : sev === "medium"
                                  ? "text-amber-300"
                                  : "text-emerald-300"
                            : "text-gray-600"
                        }`}
                      >
                        {counts[sev]}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Diff Summary */}
              {activeDiff && (
                <div className="rounded-2xl border border-[#B19EEF]/25 bg-[#B19EEF]/[0.05] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#d3c8fa]">
                      Change From Previous Scan
                    </h3>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                        activeDiff.scoreDelta > 0
                          ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                          : activeDiff.scoreDelta < 0
                            ? "border-red-500/35 bg-red-500/15 text-red-300"
                            : "border-white/15 bg-white/[0.05] text-gray-300"
                      }`}
                    >
                      {activeDiff.scoreDelta > 0 ? (
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      ) : activeDiff.scoreDelta < 0 ? (
                        <ArrowDownRight className="w-3.5 h-3.5" />
                      ) : (
                        <Minus className="w-3.5 h-3.5" />
                      )}
                      {activeDiff.scoreDelta > 0
                        ? `+${activeDiff.scoreDelta}`
                        : activeDiff.scoreDelta}{" "}
                      pts
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1 text-red-200 font-medium">
                      +{activeDiff.newFindings.length} new
                    </span>
                    <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200 font-medium">
                      -{activeDiff.resolvedFindings.length} resolved
                    </span>
                    <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-gray-300 font-medium">
                      {activeDiff.unchangedCount} unchanged
                    </span>
                  </div>

                  {activeDiff.newFindings.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-red-300/90">
                        New Findings
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {activeDiff.newFindings.map((f) => (
                          <span
                            key={`new-${f.findingType}`}
                            className="rounded-md border border-red-500/25 bg-red-500/10 px-2 py-0.5 text-[11px] text-red-200"
                          >
                            {f.title} ({f.controlCode})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeDiff.resolvedFindings.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/90">
                        Resolved Findings
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {activeDiff.resolvedFindings.map((f) => (
                          <span
                            key={`res-${f.findingType}`}
                            className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200 line-through decoration-emerald-400/60"
                          >
                            {f.title} ({f.controlCode})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Open Ports (when passive_plus_ports) */}
              {openPorts !== null && (
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                    Exposed TCP Ports Checked
                  </h3>
                  {openPorts.length === 0 ? (
                    <p className="text-xs text-emerald-300">
                      No risky exposed ports detected.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {openPorts.map((port) => (
                        <span
                          key={port}
                          className="rounded-lg border border-orange-500/35 bg-orange-500/15 px-2.5 py-1 text-xs font-mono font-semibold text-orange-200"
                        >
                          Port {port} Open
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Findings List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                    Findings ({sortedFindings.length})
                  </h3>
                  {loadingFindings && (
                    <span className="text-[11px] text-gray-400">Loading...</span>
                  )}
                </div>

                {sortedFindings.length === 0 && !loadingFindings ? (
                  <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] px-4 py-6 text-center text-xs text-emerald-200">
                    No security findings detected in this scan.
                  </div>
                ) : (
                  sortedFindings.map((finding) => (
                    <div
                      key={finding.id || `${finding.finding_type}-${finding.control_code}`}
                      className="rounded-xl border border-white/10 bg-white/[0.025] p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                SEVERITY_STYLES[finding.severity] ??
                                "border-white/15 bg-white/10 text-gray-300"
                              }`}
                            >
                              {finding.severity}
                            </span>
                            <span className="rounded-md border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-[#d3c8fa]">
                              {finding.control_code}
                            </span>
                            {finding.status === "resolved" && (
                              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                resolved
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-white">
                            {finding.title}
                          </h4>
                        </div>
                      </div>

                      <p className="text-xs text-gray-300 leading-relaxed">
                        {finding.description}
                      </p>

                      {finding.remediation_hint && (
                        <div className="rounded-lg border border-white/[0.08] bg-black/30 px-3 py-2 text-xs text-gray-300">
                          <span className="font-semibold text-[#B19EEF]">
                            Remediation:{" "}
                          </span>
                          {finding.remediation_hint}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
