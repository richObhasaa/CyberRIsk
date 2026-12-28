import Link from "next/link";
import { AssetraLogo } from "./AssetraLogo";

export function Footer() {
  const year = new Date().getUTCFullYear();

  return (
    <footer className="border-t border-white/[0.08] bg-[#05070b] text-gray-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div className="space-y-3">
          <AssetraLogo size="sm" href="/" />
          <p className="text-sm text-gray-400 leading-relaxed max-w-xs">
            Deterministic cybersecurity risk and NIST CSF 2.0 audit platform.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-200">
            Product
          </h3>
          <ul className="space-y-2 text-sm">
            <li>
              <Link href="/#workflow" className="hover:text-white transition-colors">
                Workflow
              </Link>
            </li>
            <li>
              <Link
                href="/#capabilities"
                className="hover:text-white transition-colors"
              >
                Capabilities
              </Link>
            </li>
            <li>
              <Link href="/#roles" className="hover:text-white transition-colors">
                Roles
              </Link>
            </li>
            <li>
              <Link href="/auth#login" className="hover:text-white transition-colors">
                Sign In
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-200">
            Resources
          </h3>
          <ul className="space-y-2 text-sm">
            <li>
              <Link
                href="/user-manual"
                className="hover:text-white transition-colors"
              >
                User Manual
              </Link>
            </li>
            <li>
              <Link
                href="/auth#register"
                className="hover:text-white transition-colors"
              >
                Create Account
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-200">
            Security model
          </h3>
          <p className="text-sm text-gray-400 leading-relaxed">
            NIST CSF 2.0 · NIST SP 800-30 residual risk · SHA-256 evidence
            integrity · Role-based separation of duties
          </p>
        </div>
      </div>

      <div className="border-t border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-gray-500">
          <p>© {year} Assetra</p>
          <p>Evidence-driven cybersecurity governance</p>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
