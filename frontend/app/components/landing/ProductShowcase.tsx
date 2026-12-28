import { CheckCircle2, Lock, ShieldCheck } from "lucide-react";

const VERIFICATION_RULES = [
  {
    code: "R1",
    label: "Not applicable",
    detail: "Excluded from function averages when marked N/A.",
    badge: "null",
    badgeClass: "border-white/[0.1] bg-white/[0.04] text-gray-300",
  },
  {
    code: "R2",
    label: "Stale evidence",
    detail: "Flags evidence expiring before the assessment period ends.",
    badge: "STALE_EVIDENCE",
    badgeClass: "border-amber-400/25 bg-amber-400/[0.08] text-amber-300",
  },
  {
    code: "R3",
    label: "Soft evidence gate",
    detail: "Claims ≥ 3 without fresh proof or passing scan cap at 2.50.",
    badge: "UNVERIFIED_CLAIM",
    badgeClass: "border-amber-400/25 bg-amber-400/[0.08] text-amber-300",
  },
  {
    code: "R4",
    label: "Scan contradiction",
    detail: "High-CIA open High/Critical finding caps claims ≥ 4 at 2.00.",
    badge: "EVIDENCE_CONFLICT",
    badgeClass: "border-red-500/30 bg-red-500/10 text-red-300",
  },
  {
    code: "R5",
    label: "Auditor override",
    detail: "Requires a ≥ 15-character rationale; original flags remain visible.",
    badge: "AUDIT_LOGGED",
    badgeClass: "border-[#B19EEF]/30 bg-[#B19EEF]/10 text-[#B19EEF]",
  },
] as const;

const CSF_FUNCTIONS = [
  { name: "Govern", current: 3.4, target: 4.0 },
  { name: "Identify", current: 3.1, target: 4.0 },
  { name: "Protect", current: 2.0, target: 4.0 },
  { name: "Detect", current: 2.8, target: 3.5 },
  { name: "Respond", current: 2.5, target: 3.5 },
  { name: "Recover", current: 2.9, target: 3.5 },
] as const;

export function ProductShowcase() {
  return (
    <section
      id="capabilities"
      className="scroll-mt-16 border-b border-white/[0.08] bg-[#04060a] py-20 lg:py-24"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20">
        <div className="max-w-[68ch] space-y-3">
          <h2 className="font-display font-bold text-white tracking-[-0.02em] leading-tight text-2xl sm:text-3xl">
            Deterministic proof, not self-reported spreadsheets
          </h2>
          <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
            Scoring logic lives in the engine instead of reviewer memory, so two
            auditors inspecting the same evidence produce the same effective
            rating.
          </p>
        </div>

        {/* Panel A: Verification rules & separation of duties */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-4 max-w-[68ch]">
            <h3 className="font-display font-semibold text-white text-xl sm:text-2xl tracking-[-0.015em]">
              Verification rules &amp; separation of duties
            </h3>
            <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
              Every control runs through Rules{" "}
              <span className="font-mono text-gray-200">R1</span>–
              <span className="font-mono text-gray-200">R5</span> automatically.
              Unsupported claims are capped at{" "}
              <span className="font-mono text-gray-200">2.50</span>, and open
              High or Critical scan findings on High-CIA assets cap{" "}
              <span className="font-mono text-gray-200">EVIDENCE_CONFLICT</span>{" "}
              claims at <span className="font-mono text-gray-200">2.00</span>.
            </p>
            <p className="text-sm text-gray-400 leading-relaxed">
              The <span className="font-mono text-gray-200">assessment_editors</span>{" "}
              history table records every contributor who modifies a draft,
              blocking self-approval during auditor sign-off.
            </p>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-2xl border border-white/[0.08] bg-[#090c12] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-gray-200">
                  Deterministic rule evaluation
                </span>
                <span className="font-mono text-[11px] text-gray-400">
                  rules.engine.ts
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {VERIFICATION_RULES.map((rule) => (
                  <div
                    key={rule.code}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="font-mono text-xs font-medium text-[#B19EEF] mt-0.5 shrink-0">
                        {rule.code}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-gray-100">
                          {rule.label}
                        </div>
                        <div className="text-xs text-gray-400 leading-relaxed">
                          {rule.detail}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`inline-flex self-start sm:self-center items-center rounded-md border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap shrink-0 ${rule.badgeClass}`}
                    >
                      {rule.badge}
                    </span>
                  </div>
                ))}
              </div>

              <div className="px-5 py-3 border-t border-white/[0.08] bg-[#06080d] flex items-center gap-2 text-xs text-gray-300">
                <Lock
                  className="w-3.5 h-3.5 text-[#B19EEF] shrink-0"
                  aria-hidden="true"
                />
                <span>
                  <span className="font-mono text-gray-200">
                    assessment_editors
                  </span>{" "}
                  lock active · contributors cannot finalize their own edits
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Panel B: Frozen gap report & live POA&M tracker */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 lg:order-1 order-2">
            <div className="rounded-2xl border border-white/[0.08] bg-[#090c12] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-gray-200">
                  NIST CSF 2.0 maturity snapshot
                </span>
                <div className="flex items-center gap-4 text-[11px] text-gray-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-sm bg-[#B19EEF]" />
                    Effective
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-0.5 h-3 bg-white/70" />
                    Target
                  </span>
                </div>
              </div>

              <div className="p-5 space-y-3.5">
                {CSF_FUNCTIONS.map((fn) => {
                  const currentPct = (fn.current / 5) * 100;
                  const targetPct = (fn.target / 5) * 100;
                  return (
                    <div
                      key={fn.name}
                      className="grid grid-cols-[84px_1fr_76px] items-center gap-3 text-xs"
                    >
                      <span className="text-gray-200 font-medium">
                        {fn.name}
                      </span>
                      <div className="relative h-2.5 rounded-full bg-white/[0.06] overflow-visible">
                        <div
                          className="h-full rounded-full bg-[#B19EEF]/85"
                          style={{ width: `${currentPct}%` }}
                        />
                        <div
                          aria-hidden="true"
                          className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-white/80 rounded-full"
                          style={{ left: `${targetPct}%` }}
                        />
                      </div>
                      <span className="font-mono text-right text-gray-300 tabular-nums">
                        {fn.current.toFixed(1)} / {fn.target.toFixed(1)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Live POA&M item transition */}
              <div className="px-5 py-4 border-t border-white/[0.08] bg-[#06080d] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-gray-400">POA&amp;M remediation item</span>
                  <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Re-scan verified
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#090c12] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-white">
                      NO_HTTPS_REDIRECT
                    </div>
                    <div className="text-xs text-gray-400">
                      portal.acme.com · Owner: Platform Ops
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-md border border-red-500/25 bg-red-500/10 px-2 py-0.5 text-red-300 line-through">
                      Open
                    </span>
                    <span className="text-gray-500" aria-hidden="true">
                      to
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 font-medium">
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      Closed
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 lg:order-2 order-1 space-y-4 max-w-[68ch]">
            <h3 className="font-display font-semibold text-white text-xl sm:text-2xl tracking-[-0.015em]">
              Frozen gap report &amp; live POA&amp;M tracker
            </h3>
            <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
              Once an independent auditor signs off, Assetra freezes the
              snapshot across all six NIST CSF 2.0 functions so historical gap
              reports and exported PDFs never shift underneath past audits.
            </p>
            <p className="text-sm text-gray-400 leading-relaxed">
              Open gaps carry into the live Plan of Action &amp; Milestones
              register with an assigned owner and due date. Items move from{" "}
              <span className="text-gray-200">Open</span> to{" "}
              <span className="text-gray-200">Closed</span> after a fresh
              passive re-scan confirms the finding is resolved.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export default ProductShowcase;
