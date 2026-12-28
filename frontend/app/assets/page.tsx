"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Eye,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import { SelectInput, TextInput } from "../components/formComponents";
import { useOrg } from "../context/OrgContext";
import {
  ApiError,
  assetApi,
  type AssetEnvironment,
  type AssetScan,
  type AssetStatus,
  type AssetType,
  type CiaLevel,
  type OrgAsset,
  type ScanDiffResult,
  type ScanFinding,
} from "../lib/apiClient";
import { getScoreColor } from "../lib/resultUtilsweb";
import DomainVerifyModal from "./components/DomainVerifyModal";
import ScanResultDrawer from "./components/ScanResultDrawer";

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

const CIA_WEIGHT: Record<CiaLevel, number> = { low: 1, medium: 3, high: 5 };

const CIA_BADGE_STYLE: Record<CiaLevel, string> = {
  low: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  medium: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  high: "border-red-500/30 bg-red-500/15 text-red-300",
};

const ENV_BADGE_STYLE: Record<AssetEnvironment, string> = {
  prod: "border-red-500/30 bg-red-500/10 text-red-200",
  staging: "border-amber-500/30 bg-amber-500/10 text-amber-200",
  dev: "border-sky-500/30 bg-sky-500/10 text-sky-200",
};

function previewImpactScore(c: CiaLevel, i: CiaLevel, a: CiaLevel): string {
  const vals = [CIA_WEIGHT[c], CIA_WEIGHT[i], CIA_WEIGHT[a]];
  const peak = Math.max(...vals);
  const avg = (vals[0] + vals[1] + vals[2]) / 3;
  return (peak * 0.6 + avg * 0.4).toFixed(2);
}

function assetTypeLabel(type: AssetType): string {
  return ASSET_TYPE_OPTIONS.find((opt) => opt.value === type)?.label ?? type;
}

function ciaShort(level: CiaLevel): string {
  return level.charAt(0).toUpperCase();
}

interface AssetFormState {
  name: string;
  asset_type: AssetType;
  url: string;
  hostname: string;
  owner: string;
  location: string;
  environment: AssetEnvironment;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
}

const DEFAULT_FORM: AssetFormState = {
  name: "",
  asset_type: "web_app",
  url: "",
  hostname: "",
  owner: "",
  location: "",
  environment: "prod",
  confidentiality: "medium",
  integrity: "medium",
  availability: "medium",
};

function AssetsContent() {
  const { activeOrg, role } = useOrg();
  const canManage = role === "org_admin" || role === "security_lead";

  const [tab, setTab] = useState<AssetStatus>("active");
  const [assets, setAssets] = useState<OrgAsset[]>([]);
  const [loading, setLoading] = useState(() => Boolean(activeOrg?.id));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Domain verification modal
  const [domainModalOpen, setDomainModalOpen] = useState(false);

  // Create / Edit asset modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<OrgAsset | null>(null);
  const [form, setForm] = useState<AssetFormState>(DEFAULT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);

  // Retire confirmation modal
  const [retiringAsset, setRetiringAsset] = useState<OrgAsset | null>(null);
  const [retireBusy, setRetireBusy] = useState(false);

  // Scanning state & drawer
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerAsset, setDrawerAsset] = useState<OrgAsset | null>(null);
  const [drawerScan, setDrawerScan] = useState<AssetScan | null>(null);
  const [drawerFindings, setDrawerFindings] = useState<ScanFinding[] | null>(null);
  const [drawerDiff, setDrawerDiff] = useState<ScanDiffResult | null>(null);

  const activeOrgId = activeOrg?.id;

  const loadAssets = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await assetApi.list(activeOrgId, tab);
      setAssets(Array.isArray(res.assets) ? res.assets : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to load assets."
      );
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, tab]);

  const [prevLoadKey, setPrevLoadKey] = useState({ activeOrgId, tab });
  if (prevLoadKey.activeOrgId !== activeOrgId || prevLoadKey.tab !== tab) {
    setPrevLoadKey({ activeOrgId, tab });
    if (activeOrgId) {
      setLoading(true);
      setError(null);
    }
  }

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    assetApi
      .list(activeOrgId, tab)
      .then((res) => {
        if (cancelled) return;
        setAssets(Array.isArray(res.assets) ? res.assets : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to load assets."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, tab]);

  useEffect(() => {
    if (!formOpen && !retiringAsset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFormOpen(false);
        setEditingAsset(null);
        setRetiringAsset(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [formOpen, retiringAsset]);

  const stats = useMemo(() => {
    const verifiedCount = assets.filter((a) => a.domain_verified).length;
    const highCiaCount = assets.filter(
      (a) =>
        a.confidentiality === "high" ||
        a.integrity === "high" ||
        a.availability === "high"
    ).length;
    const scored = assets
      .map((a) => a.latest_scan?.score)
      .filter((s): s is number => typeof s === "number");
    const avgScore =
      scored.length > 0
        ? Math.round(scored.reduce((sum, s) => sum + s, 0) / scored.length)
        : null;
    return { verifiedCount, highCiaCount, avgScore };
  }, [assets]);

  function openCreateModal() {
    setEditingAsset(null);
    setForm(DEFAULT_FORM);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditModal(asset: OrgAsset) {
    setEditingAsset(asset);
    setForm({
      name: asset.name,
      asset_type: asset.asset_type,
      url: asset.url ?? "",
      hostname: asset.hostname ?? "",
      owner: asset.owner ?? "",
      location: asset.location ?? "",
      environment: asset.environment,
      confidentiality: asset.confidentiality,
      integrity: asset.integrity,
      availability: asset.availability,
    });
    setFormError(null);
    setFormOpen(true);
  }

  async function handleSaveAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id) return;
    if (!form.name.trim()) {
      setFormError("Asset name is required.");
      return;
    }

    setSavingForm(true);
    setFormError(null);
    setNotice(null);
    try {
      if (editingAsset) {
        await assetApi.update(activeOrg.id, editingAsset.id, {
          name: form.name.trim(),
          asset_type: form.asset_type,
          url: form.url.trim() || null,
          hostname: form.hostname.trim() || null,
          owner: form.owner.trim() || null,
          location: form.location.trim() || null,
          environment: form.environment,
          confidentiality: form.confidentiality,
          integrity: form.integrity,
          availability: form.availability,
        });
        setNotice(`Updated asset "${form.name.trim()}".`);
      } else {
        await assetApi.create(activeOrg.id, {
          name: form.name.trim(),
          asset_type: form.asset_type,
          url: form.url.trim() || undefined,
          hostname: form.hostname.trim() || undefined,
          owner: form.owner.trim() || undefined,
          location: form.location.trim() || undefined,
          environment: form.environment,
          confidentiality: form.confidentiality,
          integrity: form.integrity,
          availability: form.availability,
        });
        setNotice(`Registered asset "${form.name.trim()}".`);
        if (tab !== "active") setTab("active");
      }
      setFormOpen(false);
      setEditingAsset(null);
      await loadAssets();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to save asset."
      );
    } finally {
      setSavingForm(false);
    }
  }

  async function handleConfirmRetire() {
    if (!activeOrg?.id || !retiringAsset) return;
    setRetireBusy(true);
    setError(null);
    setNotice(null);
    try {
      await assetApi.retire(activeOrg.id, retiringAsset.id);
      setNotice(`Retired "${retiringAsset.name}". Scan history remains read-only.`);
      setRetiringAsset(null);
      await loadAssets();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to retire asset."
      );
      setRetiringAsset(null);
    } finally {
      setRetireBusy(false);
    }
  }

  async function handleRunScan(asset: OrgAsset) {
    if (!activeOrg?.id) return;
    setScanningId(asset.id);
    setError(null);
    setNotice(null);
    try {
      const res = await assetApi.runScan(activeOrg.id, asset.id);
      setDrawerAsset(asset);
      setDrawerScan(res.scan);
      setDrawerFindings(res.findings);
      setDrawerDiff(res.diff);
      setDrawerOpen(true);

      setNotice(
        res.domainVerified
          ? `Completed passive + port scan for "${asset.name}" (score ${res.scan.score}/100).`
          : `Completed passive-only scan for "${asset.name}" (score ${res.scan.score}/100). Verify its domain to enable exposed-port checks.`
      );
      await loadAssets();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to run asset scan."
      );
    } finally {
      setScanningId(null);
    }
  }

  function handleViewScan(asset: OrgAsset) {
    setDrawerAsset(asset);
    setDrawerScan(null);
    setDrawerFindings(null);
    setDrawerDiff(null);
    setDrawerOpen(true);
  }

  if (!activeOrg) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-8 text-center">
          <Server className="w-8 h-8 text-[#B19EEF] mx-auto mb-3" />
          <h1 className="font-display text-xl font-bold mb-2">No Active Organization</h1>
          <p className="text-sm text-gray-400 mb-6">
            Create or select an organization from your dashboard to manage assets and verify domains.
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
      <div className="max-w-7xl mx-auto space-y-6 relative z-10">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-white mb-3 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
            </Link>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-3xl font-bold text-white">Asset Registry</h1>
              <span className="rounded-full border border-[#B19EEF]/30 bg-[#B19EEF]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#d3c8fa]">
                {activeOrg.name}
              </span>
            </div>
            <p className="text-sm text-gray-400 mt-1">
              Track organizational systems, CIA criticality scores, verified domains, and recurring posture scans.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDomainModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/[0.09] transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#B19EEF]" />
              Verify Domains
            </button>
            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Register Asset
              </button>
            )}
          </div>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 px-5 py-4">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              {tab === "active" ? "Active Assets" : "Retired Assets"}
            </div>
            <div className="text-2xl font-bold text-white tabular-nums mt-1">
              {assets.length}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 px-5 py-4">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              Verified Domains
            </div>
            <div className="text-2xl font-bold text-emerald-300 tabular-nums mt-1">
              {stats.verifiedCount}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 px-5 py-4">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              High-CIA Critical
            </div>
            <div className="text-2xl font-bold text-red-300 tabular-nums mt-1">
              {stats.highCiaCount}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 px-5 py-4">
            <div className="text-[11px] uppercase tracking-wider text-gray-400">
              Avg Latest Score
            </div>
            <div
              className="text-2xl font-bold tabular-nums mt-1"
              style={{
                color:
                  stats.avgScore !== null ? getScoreColor(stats.avgScore) : "#6b7280",
              }}
            >
              {stats.avgScore !== null ? `${stats.avgScore}` : "—"}
            </div>
          </div>
        </div>

        {/* Alerts */}
        {error && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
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

        {notice && (
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs text-emerald-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filter Tabs + Refresh */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-white/10 bg-[#0a0d14]/80 p-1">
            {(["active", "retired"] as AssetStatus[]).map((statusTab) => (
              <button
                key={statusTab}
                type="button"
                onClick={() => setTab(statusTab)}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  tab === statusTab
                    ? "bg-[#B19EEF] text-[#07090e]"
                    : "text-gray-400 hover:text-white"
                }`}
              >
                {statusTab}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadAssets()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-gray-300 hover:text-white hover:border-white/25 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Asset Table */}
        <section className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-gray-400">
                  <th className="px-5 py-3.5 font-semibold">Asset</th>
                  <th className="px-4 py-3.5 font-semibold">Type / Env</th>
                  <th className="px-4 py-3.5 font-semibold">Target</th>
                  <th className="px-4 py-3.5 font-semibold">C / I / A</th>
                  <th className="px-4 py-3.5 font-semibold">Domain</th>
                  <th className="px-4 py-3.5 font-semibold">Latest Scan</th>
                  <th className="px-5 py-3.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {loading && assets.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-sm text-gray-400">
                      Loading assets...
                    </td>
                  </tr>
                ) : assets.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-14 text-center">
                      <Server className="w-8 h-8 text-gray-600 mx-auto mb-3" />
                      <p className="text-sm font-medium text-gray-300">
                        {tab === "active"
                          ? "No active assets registered yet"
                          : "No retired assets"}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        {tab === "active"
                          ? canManage
                            ? "Click Register Asset above or save a Quick Scan result to start tracking systems."
                            : "Ask an Org Admin or Security Lead to register organization assets."
                          : "Retired assets remain preserved here with read-only scan history."}
                      </p>
                    </td>
                  </tr>
                ) : (
                  assets.map((asset) => {
                    const isScanning = scanningId === asset.id;
                    const latest = asset.latest_scan;
                    const diff = latest?.diff_json;
                    const newCount = diff?.newFindings?.length ?? 0;
                    const resolvedCount = diff?.resolvedFindings?.length ?? 0;

                    return (
                      <tr
                        key={asset.id}
                        className="hover:bg-white/[0.02] transition-colors align-top"
                      >
                        <td className="px-5 py-4 min-w-[180px]">
                          <div className="font-semibold text-white">{asset.name}</div>
                          {(asset.owner || asset.location) && (
                            <div className="text-[11px] text-gray-500 mt-0.5">
                              {[asset.owner, asset.location].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-gray-200">
                              {assetTypeLabel(asset.asset_type)}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                ENV_BADGE_STYLE[asset.environment]
                              }`}
                            >
                              {asset.environment}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-4 max-w-[220px]">
                          {asset.url ? (
                            <div className="font-mono text-xs text-gray-200 truncate" title={asset.url}>
                              {asset.url}
                            </div>
                          ) : asset.hostname ? (
                            <div className="font-mono text-xs text-gray-300 truncate" title={asset.hostname}>
                              {asset.hostname}
                            </div>
                          ) : (
                            <span className="text-xs text-gray-600">—</span>
                          )}
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {(
                              [
                                ["C", asset.confidentiality],
                                ["I", asset.integrity],
                                ["A", asset.availability],
                              ] as const
                            ).map(([label, level]) => (
                              <span
                                key={label}
                                title={`${label}: ${level}`}
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${CIA_BADGE_STYLE[level]}`}
                              >
                                {label}:{ciaShort(level)}
                              </span>
                            ))}
                          </div>
                          <div className="text-[11px] text-gray-400 tabular-nums mt-1">
                            Impact:{" "}
                            <span className="font-semibold text-white">
                              {Number(asset.cia_impact_score).toFixed(2)}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap">
                          {asset.url || asset.hostname ? (
                            asset.domain_verified ? (
                              <button
                                type="button"
                                onClick={() => setDomainModalOpen(true)}
                                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                Verified (Ports Enabled)
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDomainModalOpen(true)}
                                className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
                              >
                                <ShieldAlert className="w-3 h-3" />
                                Unverified (Passive Only)
                              </button>
                            )
                          ) : (
                            <span className="text-xs text-gray-600">N/A</span>
                          )}
                        </td>

                        <td className="px-4 py-4 whitespace-nowrap">
                          {latest ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span
                                  className="text-sm font-bold tabular-nums"
                                  style={{ color: getScoreColor(latest.score) }}
                                >
                                  {latest.score}/100
                                </span>
                                <span className="text-[10px] font-mono text-gray-500">
                                  {latest.scan_profile === "passive_plus_ports"
                                    ? "ports"
                                    : "passive"}
                                </span>
                              </div>
                              {diff && (newCount > 0 || resolvedCount > 0) && (
                                <div className="flex items-center gap-1.5">
                                  {newCount > 0 && (
                                    <span className="rounded border border-red-500/25 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                                      +{newCount} new
                                    </span>
                                  )}
                                  {resolvedCount > 0 && (
                                    <span className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                      -{resolvedCount} resolved
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-gray-500">Not scanned</span>
                          )}
                        </td>

                        <td className="px-5 py-4 text-right whitespace-nowrap">
                          {tab === "retired" || asset.status === "retired" ? (
                            <button
                              type="button"
                              onClick={() => handleViewScan(asset)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-200 hover:bg-white/[0.1] transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View Scan History
                            </button>
                          ) : (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {asset.url && (
                                <button
                                  type="button"
                                  disabled={isScanning}
                                  onClick={() => void handleRunScan(asset)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#B19EEF] text-[#07090e] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#c6b7f5] transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                  {isScanning ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Play className="w-3 h-3" />
                                  )}
                                  {isScanning ? "Scanning..." : "Run Scan"}
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleViewScan(asset)}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-gray-200 hover:bg-white/[0.1] transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                View Scan
                              </button>

                              {canManage && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(asset)}
                                    className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] p-1.5 text-gray-300 hover:text-white hover:bg-white/[0.1] transition-colors cursor-pointer"
                                    aria-label={`Edit ${asset.name}`}
                                    title="Edit asset"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRetiringAsset(asset)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition-colors cursor-pointer"
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                    Retire
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Register / Edit Asset Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="asset-form-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setFormOpen(false);
              setEditingAsset(null);
            }
          }}
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h2 id="asset-form-title" className="text-lg font-bold text-white">
                {editingAsset ? "Edit Asset" : "Register Organization Asset"}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingAsset(null);
                }}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
                aria-label="Close asset form modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAsset} className="space-y-4">
              {formError && (
                <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
                  {formError}
                </div>
              )}

              <TextInput
                label="Asset Name *"
                placeholder="e.g. Customer Portal API"
                value={form.name}
                onChange={(v) => setForm((f) => ({ ...f, name: v }))}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <SelectInput
                  label="Asset Type *"
                  value={form.asset_type}
                  onChange={(v) =>
                    setForm((f) => ({ ...f, asset_type: v as AssetType }))
                  }
                  options={ASSET_TYPE_OPTIONS}
                />
                <SelectInput
                  label="Environment"
                  value={form.environment}
                  onChange={(v) =>
                    setForm((f) => ({ ...f, environment: v as AssetEnvironment }))
                  }
                  options={ENV_OPTIONS}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <TextInput
                  label="URL (enables scanning)"
                  placeholder="https://app.acme.com"
                  value={form.url}
                  onChange={(v) => setForm((f) => ({ ...f, url: v }))}
                />
                <TextInput
                  label="Hostname (optional)"
                  placeholder="app.acme.com"
                  value={form.hostname}
                  onChange={(v) => setForm((f) => ({ ...f, hostname: v }))}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <TextInput
                  label="Owner (optional)"
                  placeholder="Platform Engineering"
                  value={form.owner}
                  onChange={(v) => setForm((f) => ({ ...f, owner: v }))}
                />
                <TextInput
                  label="Location (optional)"
                  placeholder="AWS us-east-1"
                  value={form.location}
                  onChange={(v) => setForm((f) => ({ ...f, location: v }))}
                />
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-200">
                    CIA Criticality Ratings
                  </span>
                  <span className="rounded-full border border-[#B19EEF]/35 bg-[#B19EEF]/15 px-2.5 py-0.5 text-xs font-bold text-[#d3c8fa] tabular-nums">
                    Score:{" "}
                    {previewImpactScore(
                      form.confidentiality,
                      form.integrity,
                      form.availability
                    )}{" "}
                    / 5.00
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <SelectInput
                    label="Confidentiality"
                    value={form.confidentiality}
                    onChange={(v) =>
                      setForm((f) => ({ ...f, confidentiality: v as CiaLevel }))
                    }
                    options={CIA_OPTIONS}
                  />
                  <SelectInput
                    label="Integrity"
                    value={form.integrity}
                    onChange={(v) =>
                      setForm((f) => ({ ...f, integrity: v as CiaLevel }))
                    }
                    options={CIA_OPTIONS}
                  />
                  <SelectInput
                    label="Availability"
                    value={form.availability}
                    onChange={(v) =>
                      setForm((f) => ({ ...f, availability: v as CiaLevel }))
                    }
                    options={CIA_OPTIONS}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingAsset(null);
                  }}
                  className="rounded-xl border border-white/15 px-4 py-2.5 text-sm text-gray-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {savingForm
                    ? "Saving..."
                    : editingAsset
                      ? "Save Changes"
                      : "Register Asset"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Retire Confirmation Modal */}
      {retiringAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="retire-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRetiringAsset(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl space-y-4">
            <h2 id="retire-modal-title" className="text-lg font-bold text-white">
              Retire Asset?
            </h2>
            <p className="text-sm text-gray-400">
              Retiring{" "}
              <span className="text-white font-semibold">{retiringAsset.name}</span>{" "}
              locks it from future edits and scans while keeping its full scan history
              available in the <span className="text-white">Retired</span> tab.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRetiringAsset(null)}
                className="rounded-xl border border-white/15 px-4 py-2 text-sm text-gray-300 hover:text-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={retireBusy}
                onClick={() => void handleConfirmRetire()}
                className="rounded-xl bg-red-500 text-white px-4 py-2 text-sm font-semibold hover:bg-red-400 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {retireBusy ? "Retiring..." : "Confirm Retire"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Domain Verification Modal */}
      <DomainVerifyModal
        open={domainModalOpen}
        orgId={activeOrg.id}
        orgName={activeOrg.name}
        canManage={canManage}
        onClose={() => setDomainModalOpen(false)}
        onDomainsChanged={() => void loadAssets()}
      />

      {/* Scan Result Drawer */}
      <ScanResultDrawer
        open={drawerOpen}
        orgId={activeOrg.id}
        asset={drawerAsset}
        initialScan={drawerScan}
        initialFindings={drawerFindings}
        initialDiff={drawerDiff}
        onClose={() => setDrawerOpen(false)}
      />

    </div>
  );
}

export default function AssetsPage() {
  return (
    <ProtectedRoute>
      <AssetsContent />
    </ProtectedRoute>
  );
}
