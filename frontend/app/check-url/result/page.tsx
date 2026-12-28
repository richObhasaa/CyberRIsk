"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, Search } from "lucide-react";
import ProtectedRoute from "@/app/components/ProtectedRoute";
import { useOrg } from "../../context/OrgContext";
import {
  ApiError,
  scannerApi,
  type AssetScan,
  type ScanFinding,
} from "../../lib/apiClient";
import ResultUI from "./resultUi";

function ResultContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { role } = useOrg();
  const scanId = searchParams.get("scanId");

  const [scan, setScan] = useState<AssetScan | null>(null);
  const [findings, setFindings] = useState<ScanFinding[]>([]);
  const [loading, setLoading] = useState(Boolean(scanId));
  const [error, setError] = useState<string | null>(null);

  const loadScan = useCallback(async () => {
    if (!scanId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await scannerApi.getScan(scanId);
      setScan(res.scan);
      setFindings(Array.isArray(res.findings) ? res.findings : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to load scan report."
      );
    } finally {
      setLoading(false);
    }
  }, [scanId]);

  const [prevScanId, setPrevScanId] = useState(scanId);
  if (prevScanId !== scanId) {
    setPrevScanId(scanId);
    setLoading(Boolean(scanId));
    setError(null);
  }

  useEffect(() => {
    if (!scanId) return;
    let cancelled = false;
    scannerApi
      .getScan(scanId)
      .then((res) => {
        if (cancelled) return;
        setScan(res.scan);
        setFindings(Array.isArray(res.findings) ? res.findings : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Unable to load scan report."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scanId]);

  if (!scanId) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-white/10 bg-[#0a0d14]/85 p-8 text-center space-y-4">
          <Search className="w-8 h-8 text-[#B19EEF] mx-auto" />
          <h1 className="font-display text-xl font-bold">No Scan Selected</h1>
          <p className="text-sm text-gray-400">
            Missing <code className="text-gray-300">scanId</code> query parameter.
            Run a new passive quick scan to view persisted results.
          </p>
          <Link
            href="/check-url"
            className="inline-flex items-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Quick Scan
          </Link>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-gray-400 flex items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3">
          <div className="h-7 w-7 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
          <p className="text-xs tracking-wide">Loading scan report...</p>
        </div>
      </div>
    );
  }

  if (error || !scan) {
    return (
      <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 px-4">
        <div className="max-w-lg mx-auto rounded-2xl border border-red-500/30 bg-[#0a0d14]/85 p-8 text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-red-400 mx-auto" />
          <h1 className="font-display text-xl font-bold">Failed to Load Scan</h1>
          <p className="text-sm text-red-200/90">
            {error || "Scan record could not be found."}
          </p>
          <div className="flex items-center justify-center gap-3">
            <Link
              href="/check-url"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-sm font-semibold hover:bg-gray-200 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Quick Scan
            </Link>
            <button
              type="button"
              onClick={() => void loadScan()}
              className="rounded-xl border border-white/15 px-4 py-2 text-sm text-gray-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ResultUI
      scan={scan}
      findings={findings}
      canSaveAsAsset={role === "org_admin" || role === "security_lead"}
      onBack={() => router.push("/check-url")}
      onAssetAttached={(updatedScan) => setScan(updatedScan)}
    />
  );
}

export default function ResultPage() {
  return (
    <ProtectedRoute>
      <Suspense
        fallback={
          <div className="min-h-screen w-full bg-[#020403] text-gray-400 flex items-center justify-center px-4">
            <div className="flex flex-col items-center gap-3">
              <div className="h-7 w-7 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
              <p className="text-xs tracking-wide">Loading scan report...</p>
            </div>
          </div>
        }
      >
        <ResultContent />
      </Suspense>
    </ProtectedRoute>
  );
}
