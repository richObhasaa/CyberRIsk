const WORKFLOW_STEPS = [
  {
    number: "01",
    title: "Register & verify assets",
    description:
      "Catalog web, API, and infrastructure assets with CIA criticality scoring and DNS TXT domain ownership verification.",
  },
  {
    number: "02",
    title: "Run passive scans & collect evidence",
    description:
      "Scan public endpoints for TLS, headers, redirects, cookies, and DNS posture; attach SHA-256 hashed evidence files.",
  },
  {
    number: "03",
    title: "Assess across 6 NIST CSF 2.0 functions",
    description:
      "Score all 36 controls with deterministic verification rules that cap unsupported or conflicting claims automatically.",
  },
  {
    number: "04",
    title: "Independent sign-off & remediation",
    description:
      "Enforce separation of duties in the auditor queue, freeze the gap report and PDF, and track fixes in the POA&M register.",
  },
] as const;

export function WorkflowSteps() {
  return (
    <section
      id="workflow"
      className="scroll-mt-16 border-b border-white/[0.08] bg-[#020403] py-20 lg:py-24"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="max-w-[68ch] space-y-3">
          <h2 className="font-display font-bold text-white tracking-[-0.02em] leading-tight text-2xl sm:text-3xl">
            How an audit runs
          </h2>
          <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
            Every assessment moves through a fixed sequence so maturity scores
            stay tied to verifiable assets, scans, and hashed evidence.
          </p>
        </div>

        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-6">
          {WORKFLOW_STEPS.map((step) => (
            <li
              key={step.number}
              className="border-t border-white/[0.12] pt-5 space-y-3"
            >
              <span className="block font-mono text-sm font-medium text-[#B19EEF]">
                {step.number}
              </span>
              <h3 className="font-display font-semibold text-white text-base leading-snug">
                {step.title}
              </h3>
              <p className="text-sm text-gray-400 leading-relaxed">
                {step.description}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export default WorkflowSteps;
