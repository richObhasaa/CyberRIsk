"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Server, Shield, WifiOff } from "lucide-react";

const HEALTH_ENDPOINT = "/api/v1/health";
const ATTEMPT_TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 2_500;
const MAX_AUTO_WAIT_SECONDS = 90;

type GateStatus = "checking" | "ready" | "timed_out";

async function checkBackendHealth(signal: AbortSignal): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);

  const forwardAbort = () => controller.abort();
  signal.addEventListener("abort", forwardAbort, { once: true });

  try {
    const res = await fetch(HEALTH_ENDPOINT, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });

    if (res.status === 429) {
      // Rate-limited response still confirms Express is up and handling requests.
      return true;
    }

    if (!res.ok) return false;

    const data = (await res.json()) as {
      success?: unknown;
      status?: unknown;
      service?: unknown;
    };
    return (
      data?.success === true &&
      data?.status === "ok" &&
      data?.service === "assetra-api"
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", forwardAbort);
  }
}

function statusHeadline(elapsedSeconds: number): string {
  if (elapsedSeconds < 4) return "Connecting to Assetra";
  if (elapsedSeconds < 20) return "Waking up the backend server";
  return "Almost ready — finishing startup";
}

function statusDescription(elapsedSeconds: number): string {
  if (elapsedSeconds < 4) {
    return "Checking that the API server is ready before loading your workspace.";
  }
  return "The backend server is starting up from sleep. This can take 30 to 60 seconds on the first visit — you will enter automatically as soon as it responds.";
}

export default function BackendStartupGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const [status, setStatus] = useState<GateStatus>("checking");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [attempt, setAttempt] = useState(1);
  const [retryCycle, setRetryCycle] = useState(0);
  const startedAtRef = useRef<number>(0);

  const handleManualRetry = useCallback(() => {
    setElapsedSeconds(0);
    setAttempt(1);
    setStatus("checking");
    setRetryCycle((c) => c + 1);
  }, []);

  useEffect(() => {
    if (status !== "checking") return;

    let cancelled = false;
    const abortController = new AbortController();
    startedAtRef.current = Date.now();

    const ticker = setInterval(() => {
      if (cancelled) return;
      const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsedSeconds(secs);
    }, 1000);

    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const probe = async (currentAttempt: number) => {
      if (cancelled) return;
      setAttempt(currentAttempt);

      const healthy = await checkBackendHealth(abortController.signal);
      if (cancelled) return;

      if (healthy) {
        setStatus("ready");
        return;
      }

      const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
      if (elapsed >= MAX_AUTO_WAIT_SECONDS) {
        setElapsedSeconds(elapsed);
        setStatus("timed_out");
        return;
      }

      retryTimer = setTimeout(() => {
        void probe(currentAttempt + 1);
      }, RETRY_DELAY_MS);
    };

    void probe(1);

    return () => {
      cancelled = true;
      abortController.abort();
      clearInterval(ticker);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [status, retryCycle]);

  if (status === "ready") {
    return <>{children}</>;
  }

  const isTimedOut = status === "timed_out";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={!isTimedOut}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#020403] px-4 text-white overflow-hidden"
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-96 bg-gradient-to-t from-[#B19EEF]/25 to-transparent" />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/10 bg-[#07090e]/90 backdrop-blur-xl p-8 shadow-[0_24px_80px_rgba(0,0,0,0.7)] text-center space-y-6">
        {/* Brand + Icon */}
        <div className="flex flex-col items-center gap-4">
          <div className="relative flex items-center justify-center">
            {!isTimedOut && (
              <span className="absolute inline-flex h-16 w-16 rounded-full bg-[#B19EEF]/20 animate-ping" />
            )}
            <div
              className={`relative flex h-14 w-14 items-center justify-center rounded-2xl border ${
                isTimedOut
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border-[#B19EEF]/40 bg-[#B19EEF]/15 text-[#B19EEF]"
              }`}
            >
              {isTimedOut ? (
                <WifiOff className="w-7 h-7" aria-hidden="true" />
              ) : (
                <Shield className="w-7 h-7" aria-hidden="true" />
              )}
            </div>
          </div>

          <span className="text-xs font-semibold tracking-[0.2em] uppercase text-[#B19EEF]">
            Assetra
          </span>
        </div>

        {/* Status Copy */}
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-white">
            {isTimedOut
              ? "Backend is still starting up"
              : statusHeadline(elapsedSeconds)}
          </h1>
          <p className="text-xs leading-relaxed text-gray-400">
            {isTimedOut
              ? "The API server did not respond within 90 seconds. It may still be booting or temporarily unreachable."
              : statusDescription(elapsedSeconds)}
          </p>
        </div>

        {/* Progress Indicator */}
        {!isTimedOut ? (
          <div className="space-y-3">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#B19EEF]/60 via-[#B19EEF] to-white/80 transition-all duration-700"
                style={{
                  width: `${Math.min(92, Math.max(12, Math.round((elapsedSeconds / 60) * 85) + 12))}%`,
                }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                <Server className="w-3 h-3 text-[#B19EEF]" aria-hidden="true" />
                Attempt #{attempt}
              </span>
              <span>{elapsedSeconds}s elapsed</span>
            </div>

            {elapsedSeconds >= 8 && (
              <button
                type="button"
                onClick={handleManualRetry}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-gray-300 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Check again now
              </button>
            )}
          </div>
        ) : (
          <div className="pt-1">
            <button
              type="button"
              onClick={handleManualRetry}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white text-black px-5 py-2.5 text-sm font-semibold hover:bg-gray-200 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Retry Connection
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
