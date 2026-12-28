import Link from "next/link";
import { HeroBackdrop } from "./components/HeroBackdrop";
import { ProofPreviewCard } from "./components/landing/ProofPreviewCard";
import { WorkflowSteps } from "./components/landing/WorkflowSteps";
import { ProductShowcase } from "./components/landing/ProductShowcase";
import { RolesGrid } from "./components/landing/RolesGrid";

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden min-h-[82vh] flex items-center border-b border-white/[0.08]">
        <HeroBackdrop />

        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center relative z-10">
          <div className="lg:col-span-7 space-y-6">
            <h1 className="font-display font-bold text-white tracking-[-0.03em] leading-[1.08] text-[clamp(2.25rem,4.5vw,3.75rem)]">
              Prove your security posture. Do not just claim it.
            </h1>

            <p className="max-w-[60ch] text-base sm:text-lg text-gray-300 leading-relaxed">
              Assetra runs deterministic NIST CSF 2.0 audits backed by passive
              scans, SHA-256 evidence integrity, and independent auditor
              sign-off.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/auth#register"
                className="inline-flex items-center justify-center bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-5 py-2.5 rounded-lg text-sm transition-colors"
              >
                Start an audit
              </Link>
              <Link
                href="/user-manual"
                className="inline-flex items-center justify-center border border-white/[0.16] text-white hover:bg-white/[0.05] font-medium px-5 py-2.5 rounded-lg text-sm transition-colors"
              >
                Read the manual
              </Link>
            </div>

            <p className="text-xs text-gray-400 font-mono pt-1">
              Deterministic scoring · 6 NIST CSF 2.0 functions · Multi-tenant
              RBAC
            </p>
          </div>

          <div className="lg:col-span-5">
            <ProofPreviewCard />
          </div>
        </div>
      </section>

      <WorkflowSteps />
      <ProductShowcase />
      <RolesGrid />

      <section className="border-t border-white/[0.08] bg-[#06080d] py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-[60ch]">
            <h2 className="font-display font-bold text-white tracking-[-0.02em] text-2xl sm:text-3xl">
              Run your first NIST CSF 2.0 assessment
            </h2>
            <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
              Create an organization, verify your first domain, and run a
              deterministic baseline audit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              href="/auth#register"
              className="inline-flex items-center justify-center bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-5 py-2.5 rounded-lg text-sm transition-colors"
            >
              Create an account
            </Link>
            <Link
              href="/auth#login"
              className="inline-flex items-center justify-center border border-white/[0.16] text-white hover:bg-white/[0.05] font-medium px-5 py-2.5 rounded-lg text-sm transition-colors"
            >
              Sign in
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
