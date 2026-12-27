"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Globe,
  Info,
  Search,
  Server,
  ShieldCheck,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import { useOrg } from "../context/OrgContext";
import { ApiError, scannerApi } from "../lib/apiClient";
import LoggedInAsBar from "../components/LoggedInAsBar";

function QuickScanContent() {
  const router = useRouter();
  const { user, activeOrg } = useOrg();

  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrg?.id) {
      setError("Please create or select an organization before running a scan.");
      return;
    }

    const trimmed = url.trim();
    if (!trimmed) {
      setError("URL is required.");
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

    try {
      setLoading(true);
      setError("");
      const res = await scannerApi.quickScan({
        url: normalizedUrl,
        organization_id: activeOrg.id,
      });
      router.push(`/check-url/result?scanId=${encodeURIComponent(res.scan.id)}`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Quick scan failed. Please verify the URL and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative w-full min-h-screen bg-[#020403] text-white pt-28 pb-20 px-4 sm:px-8 flex flex-col items-center justify-center overflow-hidden">
      <div className="w-full max-w-xl relative z-10 space-y-5">
        {!activeOrg ? (
          <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-8 text-center shadow-[0_24px_80px_rgba(0,0,0,0.5)]">
            <div className="w-12 h-12 rounded-2xl bg-[#B19EEF]/15 border border-[#B19EEF]/30 text-[#B19EEF] flex items-center justify-center mx-auto mb-4">
              <Building2 className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-bold text-white mb-2">
              Organization Required
            </h1>
            <p className="text-sm text-gray-400 mb-6">
              Assetra quick scans are saved directly to your active organization&apos;s
              workspace. Create or select an organization to run a scan.
            </p>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors"
            >
              Go to Dashboard
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        ) : (
          <>
            <div className="text-center space-y-2 mb-6">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-3 py-1 text-[11px] font-semibold text-[#d3c8fa]">
                <Globe className="w-3.5 h-3.5" />
                Assetra Quick Scanner · {activeOrg.name}
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold text-white tracking-tight">
                Check URL Security Posture
              </h1>
              <p className="text-sm text-gray-400 max-w-md mx-auto">
                Inspect TLS configuration, HTTPS redirects, response security
                headers, and DNS hygiene for any public endpoint.
              </p>
            </div>

            {/* Passive-Only Scan Banner */}
            <div
              role="note"
              className="rounded-2xl border border-sky-500/30 bg-sky-500/[0.08] px-4 py-3.5 flex items-start gap-3"
            >
              <Info className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <div className="text-xs text-sky-100/90 leading-relaxed">
                <span className="font-semibold text-sky-200">
                  Passive-Only Scan:
                </span>{" "}
                Quick scans never probe TCP ports and only perform safe external
                observations (TLS, redirects, HTTP headers, and DNS records). To
                enable active exposed-port scanning,{" "}
                <Link
                  href="/assets"
                  className="underline decoration-sky-400/60 hover:text-white font-medium"
                >
                  register the asset and verify domain ownership
                </Link>
                .
              </div>
            </div>

            {/* Scan Form Card */}
            <form
              onSubmit={handleSubmit}
              className="rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.5)] space-y-5"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="quick-scan-url"
                  className="block text-xs font-semibold text-gray-300 ml-1 tracking-wide"
                >
                  Target URL
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="quick-scan-url"
                    type="text"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com"
                    autoComplete="url"
                    disabled={loading}
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-4 py-3 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-[#B19EEF]/60 focus:shadow-[0_0_20px_-5px_rgba(177,158,239,0.25)] transition-all disabled:opacity-60"
                  />
                </div>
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

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm transition-all shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)] active:scale-[0.99] disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                {loading ? "Running Passive Scan..." : "Run Passive Scan"}
              </button>

              <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                <span>Results persist automatically to your organization.</span>
                <Link
                  href="/assets"
                  className="inline-flex items-center gap-1 text-[#B19EEF] hover:text-[#d3c8fa] font-medium transition-colors"
                >
                  <Server className="w-3.5 h-3.5" />
                  Asset Registry
                </Link>
              </div>
            </form>
          </>
        )}
      </div>

      <div className="hidden md:block pointer-events-none absolute inset-x-0 bottom-0 h-96 bg-gradient-to-t from-[#B19EEF]/20 to-transparent" />
      <LoggedInAsBar userEmail={user?.email ?? ""} />
    </div>
  );
}

export default function CheckUrlPage() {
  return (
    <ProtectedRoute>
      <QuickScanContent />
    </ProtectedRoute>
  );
}
