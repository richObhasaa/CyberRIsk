"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  Save,
  Server,
  SlidersHorizontal,
} from "lucide-react";
import {
  ApiError,
  assetApi,
  type AssessmentAssetSnapshot,
  type OrgAsset,
} from "../../../lib/apiClient";

const SCOPING_TOGGLES: Array<{
  key: string;
  label: string;
  description: string;
}> = [
  {
    key: "public_web",
    label: "Public Web / APIs",
    description: "Internet-facing web applications, portals, or APIs",
  },
  {
    key: "cloud_or_infra",
    label: "Cloud or Infrastructure",
    description: "AWS/GCP/Azure, Kubernetes, VMs, or on-prem servers",
  },
  {
    key: "third_party_vendors",
    label: "Third-Party Vendors",
    description: "SaaS providers, processors, or supply-chain partners",
  },
  {
    key: "physical_datacenter",
    label: "Physical Datacenter",
    description: "Physical server rooms, racks, or hosted cages",
  },
  {
    key: "remote_workforce",
    label: "Remote Workforce",
    description: "Employees or contractors working outside office networks",
  },
];

const DEFAULT_SCOPING_ANSWERS: Record<string, boolean> = {
  public_web: true,
  cloud_or_infra: true,
  third_party_vendors: true,
  physical_datacenter: false,
  remote_workforce: true,
};

interface ScopingPanelProps {
  orgId: string;
  assessmentId: string;
  scopingAnswers: Record<string, boolean>;
  activeAssets: OrgAsset[];
  activeAssetsLoaded: boolean;
  assetSnapshots: AssessmentAssetSnapshot[];
  canEdit: boolean;
  readOnlyReason?: string | null;
  onSaveScoping: (payload: {
    scoping_answers: Record<string, boolean>;
    asset_ids: string[];
  }) => Promise<void>;
  onScansComplete: () => Promise<void>;
}

function computeInitialSelection(
  assetSnapshots: AssessmentAssetSnapshot[],
  activeAssets: OrgAsset[],
  activeAssetsLoaded: boolean
): string[] {
  const ids = assetSnapshots.map((s) => s.asset_id);
  return activeAssetsLoaded
    ? ids.filter((id) => activeAssets.some((a) => a.id === id))
    : ids;
}

export default function ScopingPanel({
  orgId,
  assessmentId,
  scopingAnswers,
  activeAssets,
  activeAssetsLoaded,
  assetSnapshots,
  canEdit,
  readOnlyReason,
  onSaveScoping,
  onScansComplete,
}: ScopingPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [localAnswers, setLocalAnswers] = useState<Record<string, boolean>>(() => ({
    ...DEFAULT_SCOPING_ANSWERS,
    ...scopingAnswers,
  }));
  // Start from the snapshot assets that are still active; a retired asset cannot be unticked, so it must not be sent.
  // If the active list did not load, keep the snapshot as it is and block saving instead of clearing the scope.
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>(() =>
    computeInitialSelection(assetSnapshots, activeAssets, activeAssetsLoaded)
  );
  const retiredSnapshots = activeAssetsLoaded
    ? assetSnapshots.filter((s) => !activeAssets.some((a) => a.id === s.asset_id))
    : [];

  // Sync local scoping state whenever the active assessment or refreshed snapshots change
  const [prevScopeProps, setPrevScopeProps] = useState({
    assessmentId,
    scopingAnswers,
    assetSnapshots,
    activeAssets,
    activeAssetsLoaded,
  });
  if (
    prevScopeProps.assessmentId !== assessmentId ||
    prevScopeProps.scopingAnswers !== scopingAnswers ||
    prevScopeProps.assetSnapshots !== assetSnapshots ||
    prevScopeProps.activeAssets !== activeAssets ||
    prevScopeProps.activeAssetsLoaded !== activeAssetsLoaded
  ) {
    setPrevScopeProps({
      assessmentId,
      scopingAnswers,
      assetSnapshots,
      activeAssets,
      activeAssetsLoaded,
    });
    setLocalAnswers({
      ...DEFAULT_SCOPING_ANSWERS,
      ...scopingAnswers,
    });
    setSelectedAssetIds(
      computeInitialSelection(assetSnapshots, activeAssets, activeAssetsLoaded)
    );
  }
  const [saving, setSaving] = useState(false);
  const [scanningAll, setScanningAll] = useState(false);
  const [scanProgress, setScanProgress] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const webAssetsInScope = activeAssets.filter(
    (a) =>
      selectedAssetIds.includes(a.id) &&
      Boolean(a.url) &&
      (a.asset_type === "web_app" || a.asset_type === "api")
  );

  function toggleAnswer(key: string) {
    if (!canEdit) return;
    setLocalAnswers((prev) => ({ ...prev, [key]: !prev[key] }));
    setFeedback(null);
  }

  function toggleAsset(assetId: string) {
    if (!canEdit) return;
    setSelectedAssetIds((prev) =>
      prev.includes(assetId)
        ? prev.filter((id) => id !== assetId)
        : [...prev, assetId]
    );
    setFeedback(null);
  }

  async function handleSave() {
    if (!canEdit) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveScoping({
        scoping_answers: localAnswers,
        asset_ids: selectedAssetIds,
      });
      setFeedback({
        type: "success",
        text: "Scoping and in-scope asset snapshot updated.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text:
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : "Failed to save scoping.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleScanAllWebAssets() {
    if (webAssetsInScope.length === 0) return;
    setScanningAll(true);
    setFeedback(null);
    let succeeded = 0;
    const failed: string[] = [];

    for (let i = 0; i < webAssetsInScope.length; i++) {
      const asset = webAssetsInScope[i];
      setScanProgress(
        `Scanning ${i + 1}/${webAssetsInScope.length}: ${asset.name}...`
      );
      try {
        await assetApi.runScan(orgId, asset.id);
        succeeded++;
      } catch (err) {
        failed.push(
          `${asset.name} (${err instanceof ApiError ? err.code : "failed"})`
        );
      }
    }

    setScanProgress(null);
    setScanningAll(false);
    await onScansComplete();

    if (failed.length === 0) {
      setFeedback({
        type: "success",
        text: `Scanned ${succeeded} web asset${succeeded === 1 ? "" : "s"}. Telemetry refreshed.`,
      });
    } else {
      setFeedback({
        type: "error",
        text: `Scanned ${succeeded} asset(s); failed: ${failed.join(", ")}`,
      });
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02] transition-colors cursor-pointer text-left"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <SlidersHorizontal className="w-4 h-4 text-[#B19EEF]" />
          <span className="text-sm font-semibold text-white">
            Assessment Scoping &amp; In-Scope Assets
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-mono text-gray-300">
            {assetSnapshots.length} asset{assetSnapshots.length === 1 ? "" : "s"}
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-gray-400">
            {SCOPING_TOGGLES.filter((t) => localAnswers[t.key]).length}/
            {SCOPING_TOGGLES.length} scopes active
          </span>
          {!canEdit && readOnlyReason && (
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              Read-Only · {readOnlyReason}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-gray-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-white/10 p-5 space-y-5">
          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                feedback.type === "success"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-red-500/35 bg-red-500/10 text-red-200"
              }`}
            >
              {feedback.type === "success" && (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {!activeAssetsLoaded && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              The list of active assets could not be loaded, so scoping cannot be saved right now.
              Reload the page to try again.
            </div>
          )}
          {retiredSnapshots.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Retired and left out of the scope when you save or submit:{" "}
              {retiredSnapshots.map((s) => s.name).join(", ")}.
            </div>
          )}

          {/* 5 Scoping Toggles */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
              Environment Scoping Toggles
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {SCOPING_TOGGLES.map((item) => {
                const enabled = Boolean(localAnswers[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => toggleAnswer(item.key)}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      enabled
                        ? "border-[#B19EEF]/50 bg-[#B19EEF]/12 text-white"
                        : "border-white/10 bg-white/[0.02] text-gray-400"
                    } ${canEdit ? "cursor-pointer hover:border-[#B19EEF]/60" : "opacity-75 cursor-not-allowed"}`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-semibold leading-tight">
                        {item.label}
                      </span>
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          enabled ? "bg-[#B19EEF]" : "bg-white/15"
                        }`}
                      />
                    </div>
                    <p className="text-[11px] text-gray-400 leading-snug">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Assets Multi-Select + Scan All Web Assets */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#B19EEF]" />
                In-Scope Active Assets ({selectedAssetIds.length}/
                {activeAssets.length})
              </h3>

              <button
                type="button"
                onClick={() => void handleScanAllWebAssets()}
                disabled={scanningAll || webAssetsInScope.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40 cursor-pointer"
                title={
                  webAssetsInScope.length === 0
                    ? "Select at least one web_app or api asset with a URL"
                    : "Run automated passive/port scan on all in-scope web assets"
                }
              >
                <Play className="w-3 h-3" />
                {scanningAll
                  ? scanProgress ?? "Scanning..."
                  : `Scan All Web Assets (${webAssetsInScope.length})`}
              </button>
            </div>

            {activeAssets.length === 0 ? (
              <p className="text-xs text-gray-500 rounded-xl border border-dashed border-white/10 p-4 text-center">
                No active assets registered in this organization.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                {activeAssets.map((asset) => {
                  const checked = selectedAssetIds.includes(asset.id);
                  const snap = assetSnapshots.find(
                    (s) => s.asset_id === asset.id
                  );
                  return (
                    <label
                      key={asset.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition-colors ${
                        checked
                          ? "border-[#B19EEF]/40 bg-[#B19EEF]/[0.07]"
                          : "border-white/10 bg-white/[0.02]"
                      } ${canEdit ? "cursor-pointer hover:border-white/25" : "opacity-80 cursor-not-allowed"}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canEdit}
                          onChange={() => toggleAsset(asset.id)}
                          className="accent-[#B19EEF]"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-white truncate">
                            {asset.name}
                          </div>
                          <div className="text-[10px] font-mono text-gray-400 truncate">
                            {asset.asset_type} · {asset.environment}
                            {snap?.latest_scan_score != null
                              ? ` · scan ${snap.latest_scan_score}`
                              : ""}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-mono text-gray-300">
                        CIA {Number(asset.cia_impact_score).toFixed(1)}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="flex items-center justify-end pt-1">
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !activeAssetsLoaded}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-xs font-semibold hover:bg-gray-200 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? "Saving..." : "Save Scoping"}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
