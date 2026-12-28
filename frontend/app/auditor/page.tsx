"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Clock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import {
  ApiError,
  auditorApi,
  type AuditorQueueItem,
} from "../lib/apiClient";

function AuditorQueueContent() {
  const [queue, setQueue] = useState<AuditorQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await auditorApi.queue();
      setQueue(Array.isArray(res.queue) ? res.queue : []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : "Failed to load auditor queue."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    auditorApi
      .queue()
      .then((res) => {
        if (cancelled) return;
        setQueue(Array.isArray(res.queue) ? res.queue : []);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : "Failed to load auditor queue."
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-6 lg:pt-8 pb-20 px-4 sm:px-8">
      <div className="max-w-6xl mx-auto space-y-6">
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
              <ShieldCheck className="w-7 h-7 text-amber-400" />
              Auditor Review Queue
            </h1>
            <p className="text-sm text-gray-400">
              Submitted assessments across organizations where you hold the{" "}
              <span className="text-amber-300 font-medium">auditor</span> role,
              prioritized by evidence conflicts and unverified claims.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-gray-200 hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
            />
            Refresh Queue
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {loading && queue.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 p-14 text-center text-sm text-gray-400">
            Loading submitted assessments...
          </div>
        ) : queue.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-[#0a0d14]/60 p-14 text-center space-y-2">
            <ShieldCheck className="w-10 h-10 text-gray-600 mx-auto" />
            <h2 className="text-base font-semibold text-white">
              Queue is clear
            </h2>
            <p className="text-xs text-gray-400 max-w-md mx-auto">
              There are currently no submitted assessments awaiting your review
              across your auditor organizations.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {queue.map((item) => {
              const targetId = item.assessment_id ?? item.id;
              return (
                <div
                  key={`${item.organization_id}-${targetId}`}
                  className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 hover:border-amber-500/40 transition-colors p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-0.5 text-gray-200">
                        <Building2 className="w-3 h-3 text-[#B19EEF]" />
                        {item.organization_name}
                      </span>
                      <span className="rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                        {item.status}
                      </span>
                      <span className="text-[11px] font-mono text-gray-500">
                        {item.period_start} → {item.period_end}
                      </span>
                    </div>

                    <h2 className="text-lg font-bold text-white truncate">
                      {item.title}
                    </h2>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                          item.conflicts_count > 0
                            ? "border-red-500/45 bg-red-500/15 text-red-300"
                            : "border-white/10 bg-white/[0.03] text-gray-400"
                        }`}
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {item.conflicts_count} Conflict
                        {item.conflicts_count === 1 ? "" : "s"}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                          item.unverified_count > 0
                            ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                            : "border-white/10 bg-white/[0.03] text-gray-400"
                        }`}
                      >
                        {item.unverified_count} Unverified
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold ${
                          item.stale_count > 0
                            ? "border-orange-500/45 bg-orange-500/15 text-orange-300"
                            : "border-white/10 bg-white/[0.03] text-gray-400"
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        {item.stale_count} Stale
                      </span>

                      {item.submitted_at && (
                        <span className="text-gray-500 ml-1">
                          Submitted{" "}
                          {new Date(item.submitted_at).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </div>

                  <Link
                    href={`/auditor/${encodeURIComponent(targetId)}?orgId=${encodeURIComponent(item.organization_id)}`}
                    className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 text-black hover:bg-amber-300 px-4 py-2.5 text-xs font-bold transition-colors"
                  >
                    Review Assessment
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuditorQueuePage() {
  return (
    <ProtectedRoute>
      <AuditorQueueContent />
    </ProtectedRoute>
  );
}
