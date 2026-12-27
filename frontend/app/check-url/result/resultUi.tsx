"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Minus,
  Plus,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { SelectInput, TextInput } from "@/app/components/formComponents";
import {
  ApiError,
  scannerApi,
  type AssetEnvironment,
  type AssetScan,
  type AssetType,
  type CiaLevel,
  type FindingSeverity,
  type ScanFinding,
} from "../../lib/apiClient";
import { getScoreColor, getScoreLabel } from "../../lib/resultUtilsweb";

interface ResultUIProps {
  scan: AssetScan;
  findings: ScanFinding[];
  canSaveAsAsset: boolean;
  onBack: () => void;
  onAssetAttached: (updatedScan: AssetScan) => void;
}

const SEVERITY_ORDER: FindingSeverity[] = ["critical", "high", "medium", "low"];

const SEVERITY_META: Record<
  FindingSeverity,
  { label: string; badge: string; heading: string }
> = {
  critical: {
    label: "Critical",
    badge: "border-red-500/35 bg-red-500/15 text-red-300",
    heading: "text-red-300",
  },
  high: {
    label: "High",
    badge: "border-orange-500/35 bg-orange-500/15 text-orange-300",
    heading: "text-orange-300",
  },
  medium: {
    label: "Medium",
    badge: "border-amber-500/35 bg-amber-500/15 text-amber-300",
    heading: "text-amber-300",
  },
  low: {
    label: "Low",
    badge: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    heading: "text-emerald-300",
  },
};

const ASSET_TYPE_OPTIONS: { label: string; value: AssetType }[] = [
  { label: "Web App", value: "web_app" },
  { label: "API", value: "api" },
  { label: "Server", value: "server" },
  { label: "Database", value: "database" },
  { label: "Network", value: "network" },
  { label: "Endpoint", value: "endpoint" },
  { label: "SaaS", value: "saas" },
];

const ENV_OPTIONS: { label: string; value: AssetEnvironment }[] = [
  { label: "Production", value: "prod" },
  { label: "Staging", value: "staging" },
  { label: "Development", value: "dev" },
];

const CIA_OPTIONS: { label: string; value: CiaLevel }[] = [
  { label: "Low (1)", value: "low" },
  { label: "Medium (3)", value: "medium" },
  { label: "High (5)", value: "high" },
];

function defaultAssetNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export default function ResultUI({
  scan,
  findings,
  canSaveAsAsset,
  onBack,
  onAssetAttached,
}: ResultUIProps) {
  const [selectedControl, setSelectedControl] = useState<string>("all");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attachedNotice, setAttachedNotice] = useState<string | null>(null);

  const [assetName, setAssetName] = useState(() =>
    defaultAssetNameFromUrl(scan.target_url)
  );
  const [assetType, setAssetType] = useState<AssetType>("web_app");
  const [environment, setEnvironment] = useState<AssetEnvironment>("prod");
  const [owner, setOwner] = useState("");
  const [location, setLocation] = useState("");
  const [confidentiality, setConfidentiality] = useState<CiaLevel>("medium");
  const [integrity, setIntegrity] = useState<CiaLevel>("medium");
  const [availability, setAvailability] = useState<CiaLevel>("medium");

  useEffect(() => {
    if (!saveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSaveOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveOpen]);

  const score = scan.score ?? 0;
  const diff = scan.diff_json ?? null;

  const counts: Record<FindingSeverity, number> = useMemo(
    () => ({
      critical:
        scan.summary_counts_json?.critical ??
        findings.filter((f) => f.severity === "critical").length,
      high:
        scan.summary_counts_json?.high ??
        findings.filter((f) => f.severity === "high").length,
      medium:
        scan.summary_counts_json?.medium ??
        findings.filter((f) => f.severity === "medium").length,
      low:
        scan.summary_counts_json?.low ??
        findings.filter((f) => f.severity === "low").length,
    }),
    [scan.summary_counts_json, findings]
  );

  const controlCodes = useMemo(() => {
    const set = new Set<string>();
    for (const f of findings) set.add(f.control_code);
    return Array.from(set).sort();
  }, [findings]);

  const filteredFindings = useMemo(
    () =>
      selectedControl === "all"
        ? findings
        : findings.filter((f) => f.control_code === selectedControl),
    [findings, selectedControl]
  );

  const groupedBySeverity = useMemo(() => {
    return SEVERITY_ORDER.map((severity) => ({
      severity,
      items: filteredFindings.filter((f) => f.severity === severity),
    })).filter((g) => g.items.length > 0);
  }, [filteredFindings]);

  const openPortsRaw = scan.observations_json?.openPorts;
  const openPorts = Array.isArray(openPortsRaw)
    ? openPortsRaw.filter((p): p is number => typeof p === "number")
    : null;

  const redirectObs = scan.observations_json?.redirect as
    | {
        httpProbedUrl?: string;
        finalUrl?: string | null;
        hops?: string[];
        statusCode?: number;
        error?: string | null;
      }
    | undefined;
  const redirectHops = Array.isArray(redirectObs?.hops)
    ? redirectObs.hops.filter((h): h is string => typeof h === "string")
    : [];
  const hasRedirectObs = Boolean(
    redirectObs && (redirectObs.finalUrl || redirectHops.length > 0)
  );

  async function handleSaveAsAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!assetName.trim()) {
      setSaveError("Asset name is required.");
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const res = await scannerApi.attachAsset(scan.id, {
        name: assetName.trim(),
        asset_type: assetType,
        environment,
        owner: owner.trim() || undefined,
        location: location.trim() || undefined,
        confidentiality,
        integrity,
        availability,
      });
      onAssetAttached(res.scan);
      setAttachedNotice(
        `Saved "${res.asset.name}" to your Asset Registry and linked this scan.`
      );
      setSaveOpen(false);
    } catch (err) {
      setSaveError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save as organization asset."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-28 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-5xl mx-auto space-y-6 relative z-10">
        {/* Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-400 hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Quick Scan
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/assets"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-gray-200 hover:bg-white/[0.09] transition-colors"
            >
              <Server className="w-3.5 h-3.5 text-[#B19EEF]" />
              Asset Registry
            </Link>

            {canSaveAsAsset && scan.asset_id === null && (
              <button
                type="button"
                onClick={() => {
                  setSaveError(null);
                  setSaveOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B19EEF] text-[#07090e] px-4 py-2 text-xs font-semibold hover:bg-[#c6b7f5] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save as Org Asset
              </button>
            )}
          </div>
        </div>

        {/* Attached Banner */}
        {attachedNotice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{attachedNotice}</span>
            </div>
            <Link
              href="/assets"
              className="font-semibold text-emerald-300 underline hover:text-white"
            >
              View in Assets
            </Link>
          </div>
        )}

        {/* Score Hero Card */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-6">
            <div
              className="w-28 h-28 rounded-3xl border-2 flex flex-col items-center justify-center shrink-0"
              style={{
                borderColor: `${getScoreColor(score)}66`,
                backgroundColor: `${getScoreColor(score)}14`,
              }}
            >
              <span
                className="text-4xl font-extrabold tabular-nums leading-none"
                style={{ color: getScoreColor(score) }}
              >
                {score}
              </span>
              <span className="text-[11px] text-gray-400 mt-1">/ 100</span>
            </div>

            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-xl font-bold"
                  style={{ color: getScoreColor(score) }}
                >
                  {getScoreLabel(score)}
                </span>
                {scan.scan_profile === "passive_plus_ports" ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 font-mono">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    passive_plus_ports
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300 font-mono">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    passive_only
                  </span>
                )}
                {scan.asset_id && (
                  <span className="rounded-full border border-[#B19EEF]/35 bg-[#B19EEF]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#d3c8fa]">
                    Linked to Asset
                  </span>
                )}
              </div>

              <div className="font-mono text-sm text-white break-all">
                {scan.target_url}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
                <span>{new Date(scan.scanned_at).toLocaleString()}</span>
                {scan.resolved_ip && (
                  <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-gray-300">
                    Resolved IP: {scan.resolved_ip}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Severity Breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-5 border-t border-white/[0.08]">
            {SEVERITY_ORDER.map((sev) => (
              <div
                key={sev}
                className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3"
              >
                <div className="text-[11px] uppercase tracking-wider text-gray-400">
                  {SEVERITY_META[sev].label}
                </div>
                <div
                  className={`text-2xl font-bold tabular-nums mt-1 ${
                    counts[sev] > 0 ? SEVERITY_META[sev].heading : "text-gray-600"
                  }`}
                >
                  {counts[sev]}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Diff Summary (if present) */}
        {diff && (
          <section className="rounded-2xl border border-[#B19EEF]/25 bg-[#B19EEF]/[0.05] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#d3c8fa]">
                Scan Diff vs Previous Snapshot
              </h2>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1 text-red-200 font-medium">
                  +{diff.newFindings.length} new
                </span>
                <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-emerald-200 font-medium">
                  -{diff.resolvedFindings.length} resolved
                </span>
                <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-gray-300 font-medium">
                  {diff.unchangedCount} unchanged
                </span>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm font-bold tabular-nums ${
                diff.scoreDelta > 0
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                  : diff.scoreDelta < 0
                    ? "border-red-500/35 bg-red-500/15 text-red-300"
                    : "border-white/15 bg-white/[0.05] text-gray-300"
              }`}
            >
              {diff.scoreDelta > 0 ? (
                <ArrowUpRight className="w-4 h-4" />
              ) : diff.scoreDelta < 0 ? (
                <ArrowDownRight className="w-4 h-4" />
              ) : (
                <Minus className="w-4 h-4" />
              )}
              {diff.scoreDelta > 0 ? `+${diff.scoreDelta}` : diff.scoreDelta} pts
            </span>
          </section>
        )}

        {/* Findings Section */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-lg font-bold text-white">
              Security Findings ({filteredFindings.length})
            </h2>

            {controlCodes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedControl("all")}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    selectedControl === "all"
                      ? "border-[#B19EEF]/50 bg-[#B19EEF]/20 text-white"
                      : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white"
                  }`}
                >
                  All Controls
                </button>
                {controlCodes.map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setSelectedControl(code)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                      selectedControl === code
                        ? "border-[#B19EEF]/50 bg-[#B19EEF]/20 text-[#d3c8fa]"
                        : "border-white/10 bg-white/[0.03] text-gray-400 hover:text-white"
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            )}
          </div>

          {groupedBySeverity.length === 0 ? (
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] px-5 py-8 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-emerald-200">
                No findings matched this view.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {groupedBySeverity.map(({ severity, items }) => (
                <div key={severity} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold uppercase tracking-wider ${SEVERITY_META[severity].heading}`}
                    >
                      {SEVERITY_META[severity].label} ({items.length})
                    </span>
                    <div className="h-px flex-1 bg-white/[0.08]" />
                  </div>

                  <div className="space-y-3">
                    {items.map((finding) => (
                      <div
                        key={finding.id || `${finding.finding_type}-${finding.control_code}`}
                        className="rounded-xl border border-white/10 bg-white/[0.025] p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${SEVERITY_META[finding.severity].badge}`}
                          >
                            {finding.severity}
                          </span>
                          <span className="rounded-md border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-[#d3c8fa]">
                            {finding.control_code}
                          </span>
                          <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-gray-400">
                            {finding.finding_type}
                          </span>
                          {finding.status === "resolved" && (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                              resolved
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm font-semibold text-white">
                          {finding.title}
                        </h3>

                        <p className="text-xs text-gray-300 leading-relaxed">
                          {finding.description}
                        </p>

                        {finding.remediation_hint && (
                          <div className="rounded-lg border border-white/[0.08] bg-black/35 px-3.5 py-2.5 text-xs text-gray-300">
                            <span className="font-semibold text-[#B19EEF]">
                              Remediation:{" "}
                            </span>
                            {finding.remediation_hint}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Technical Observations (Ports / Redirect) */}
        {(openPorts !== null || hasRedirectObs) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {openPorts !== null && (
              <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-5 space-y-3">
                <h2 className="text-sm font-bold text-white">
                  Exposed TCP Ports
                </h2>
                {openPorts.length === 0 ? (
                  <p className="text-xs text-emerald-300">
                    No risky exposed ports detected during authorized scan.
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
              </section>
            )}

            {hasRedirectObs && redirectObs && (
              <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-white">
                    Redirect Check
                  </h2>
                  {typeof redirectObs.statusCode === "number" && (
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-mono text-gray-300">
                      HTTP {redirectObs.statusCode}
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-400 break-all">
                  <span className="text-gray-500">Probed: </span>
                  <span className="font-mono text-gray-200">
                    {redirectObs.httpProbedUrl || scan.target_url}
                  </span>
                </div>
                {redirectObs.finalUrl && (
                  <div className="text-xs text-gray-400 break-all">
                    <span className="text-gray-500">Final: </span>
                    <span className="font-mono text-gray-200">
                      {redirectObs.finalUrl}
                    </span>
                  </div>
                )}
                {redirectHops.length > 0 && (
                  <div className="pt-1 space-y-1">
                    <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                      Hops ({redirectHops.length})
                    </div>
                    <ol className="space-y-1 text-xs font-mono text-gray-300 list-decimal list-inside break-all">
                      {redirectHops.map((hop, idx) => (
                        <li key={`${idx}-${hop}`}>{hop}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>

      {/* Save as Org Asset Modal */}
      {saveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-asset-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSaveOpen(false);
          }}
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2
                  id="save-asset-modal-title"
                  className="text-lg font-bold text-white"
                >
                  Save as Organization Asset
                </h2>
                <p className="text-xs text-gray-400 mt-0.5 font-mono truncate max-w-sm">
                  {scan.target_url}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSaveOpen(false)}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
                aria-label="Close save as asset modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAsAsset} className="space-y-4">
              {saveError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{saveError}</span>
                </div>
              )}

              <TextInput
                label="Asset Name *"
                placeholder="e.g. Public Marketing Website"
                value={assetName}
                onChange={setAssetName}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SelectInput
                  label="Asset Type"
                  value={assetType}
                  onChange={(v) => setAssetType(v as AssetType)}
                  options={ASSET_TYPE_OPTIONS}
                />
                <SelectInput
                  label="Environment"
                  value={environment}
                  onChange={(v) => setEnvironment(v as AssetEnvironment)}
                  options={ENV_OPTIONS}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <TextInput
                  label="Owner (optional)"
                  placeholder="Security / Web Team"
                  value={owner}
                  onChange={setOwner}
                />
                <TextInput
                  label="Location (optional)"
                  placeholder="Cloudflare / AWS"
                  value={location}
                  onChange={setLocation}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <SelectInput
                  label="Confidentiality"
                  value={confidentiality}
                  onChange={(v) => setConfidentiality(v as CiaLevel)}
                  options={CIA_OPTIONS}
                />
                <SelectInput
                  label="Integrity"
                  value={integrity}
                  onChange={(v) => setIntegrity(v as CiaLevel)}
                  options={CIA_OPTIONS}
                />
                <SelectInput
                  label="Availability"
                  value={availability}
                  onChange={(v) => setAvailability(v as CiaLevel)}
                  options={CIA_OPTIONS}
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSaveOpen(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-sm text-gray-300 hover:text-white transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-white text-black px-5 py-2 text-sm font-semibold hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Saving..." : "Save & Link Scan"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="hidden md:block pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-[#B19EEF]/15 to-transparent" />
    </div>
  );
}
