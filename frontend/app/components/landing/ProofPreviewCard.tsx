import { AlertTriangle, Lock, ShieldAlert } from "lucide-react";

export function ProofPreviewCard() {
  return (
    <div className="bg-[#090c12]/90 border border-white/[0.12] rounded-2xl shadow-2xl backdrop-blur-md overflow-hidden">
      {/* Control header */}
      <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-mono text-xs font-medium text-[#B19EEF]">
            CTRL-ENC-TRANSIT
          </span>
          <span className="inline-flex items-center rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-xs text-gray-300">
            Protect
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2.5 py-0.5 text-xs font-medium text-red-300">
            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
            EVIDENCE_CONFLICT
          </span>
          <span className="font-mono text-[11px] text-gray-400">Rule R4</span>
        </div>
      </div>

      {/* Deterministic score comparison */}
      <div className="p-5 space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-white/[0.08] bg-[#10141f]/70 p-4">
            <div className="text-xs text-gray-400">Claimed</div>
            <div className="mt-1 font-mono text-2xl font-medium text-gray-200 tabular-nums">
              4.0
            </div>
            <div className="mt-1 text-xs text-gray-500">
              Self-reported maturity
            </div>
          </div>

          <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.05] p-4">
            <div className="text-xs text-amber-200/90">Effective</div>
            <div className="mt-1 font-mono text-2xl font-medium text-amber-300 tabular-nums">
              2.00
            </div>
            <div className="mt-1 text-xs text-amber-200/75 leading-snug">
              Capped by high-severity scan conflict
            </div>
          </div>
        </div>

        {/* Linked passive scan finding */}
        <div className="rounded-xl border border-white/[0.08] bg-[#06080d] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldAlert
                className="w-4 h-4 text-red-400 shrink-0"
                aria-hidden="true"
              />
              <span className="font-mono text-xs font-medium text-white truncate">
                NO_HTTPS_REDIRECT
              </span>
            </div>
            <span className="inline-flex items-center rounded-md border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-300 shrink-0">
              High
            </span>
          </div>

          <p className="text-xs text-gray-400 leading-relaxed">
            HTTP listener did not respond with a permanent redirect to HTTPS
            during passive header and redirect analysis.
          </p>

          <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-gray-300">portal.acme.com</span>
            <span className="text-gray-400">High-CIA asset</span>
          </div>
        </div>
      </div>

      {/* Footer status bar */}
      <div className="px-5 py-3 border-t border-white/[0.08] bg-[#06080d]/80 flex items-center gap-2 text-xs text-gray-300">
        <Lock className="w-3.5 h-3.5 text-[#B19EEF] shrink-0" aria-hidden="true" />
        <span>Auditor review required before finalization</span>
      </div>
    </div>
  );
}

export default ProofPreviewCard;
