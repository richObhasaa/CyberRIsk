"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, ChevronDown, Shield } from "lucide-react";
import { useOrg } from "../context/OrgContext";

interface NavbarProps {
  mode: "short" | "long" | "dashboard" | "hidden" | null;
}

const ROLE_LABELS: Record<string, string> = {
  org_admin: "Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

export default function Navbar({ mode }: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const { user, orgs, activeOrg, role, setActiveOrgId } = useOrg();

  useEffect(() => {
    let isScrolled = false;
    const handleScroll = () => {
      const currentScroll = window.scrollY > 20;
      if (currentScroll !== isScrolled) {
        isScrolled = currentScroll;
        setScrolled(currentScroll);
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const isShort = scrolled || mode === "short" || mode === "dashboard";
  const isAuthenticated = Boolean(user);

  return (
    <div
      className={`${
        mode === "hidden" ? "hidden" : ""
      } fixed top-0 left-0 right-0 z-50 flex justify-center pt-4 px-4 transition-all duration-300 pointer-events-none`}
    >
      <nav
        className={`
          pointer-events-auto
          inline-flex items-center justify-between gap-4
          border border-white/[0.08] bg-[#07090e]/75
          shadow-[0_8px_32px_0_rgba(0,0,0,0.45)] backdrop-blur-2xl backdrop-saturate-150
          transition-all duration-500 motion-reduce:duration-100 rounded-full
          ${
            isShort
              ? "max-w-5xl w-auto py-2 px-4"
              : "w-full max-w-6xl py-2.5 px-5"
          }
        `}
      >
        {/* Left: Brand */}
        <Link
          href={isAuthenticated ? "/dashboard" : "/"}
          className="flex items-center gap-2 shrink-0 group"
        >
          <div className="flex items-center justify-center w-7 h-7 rounded-full bg-[#B19EEF]/15 border border-[#B19EEF]/40 text-[#B19EEF] group-hover:bg-[#B19EEF]/25 transition-colors">
            <Shield className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold tracking-wide text-white">
            Assetra
          </span>
        </Link>

        {/* Center: Links */}
        <div
          className={`${
            mode === "short" ? "hidden" : "hidden md:flex"
          } items-center gap-5`}
        >
          {isAuthenticated && (
            <Link
              href="/dashboard"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              Dashboard
            </Link>
          )}
          {isAuthenticated && (
            <Link
              href="/assets"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              Assets
            </Link>
          )}
          {isAuthenticated && (
            <Link
              href="/assessments"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              Assessments
            </Link>
          )}
          {isAuthenticated && (
            <Link
              href="/evidence"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              Evidence
            </Link>
          )}
          {isAuthenticated && (
            <Link
              href="/poam"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              POA&amp;M
            </Link>
          )}
          {isAuthenticated &&
            (role === "auditor" || orgs.some((o) => o.role === "auditor")) && (
              <Link
                href="/auditor"
                className="text-sm font-medium text-amber-300 hover:text-amber-200 transition-colors"
              >
                Auditor Queue
              </Link>
            )}
          <Link
            href="/check-url"
            className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
          >
            Quick Scan
          </Link>
          {isAuthenticated && role === "org_admin" && (
            <Link
              href="/org/members"
              className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
            >
              Members
            </Link>
          )}
          <Link
            href="/user-manual"
            className="text-sm font-medium text-gray-300 hover:text-white transition-colors"
          >
            Manual
          </Link>
        </div>

        {/* Right: Org Switcher + Auth CTA */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isAuthenticated && activeOrg && (
            <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] pl-2.5 pr-2 py-1">
              <Building2 className="w-3.5 h-3.5 text-[#B19EEF] shrink-0" />
              {orgs.length > 1 ? (
                <div className="relative flex items-center">
                  <select
                    aria-label="Switch active organization"
                    value={activeOrg.id}
                    onChange={(e) => setActiveOrgId(e.target.value)}
                    className="appearance-none bg-transparent pr-4 text-xs font-medium text-white focus:outline-none cursor-pointer max-w-[130px] truncate"
                  >
                    {orgs.map((org) => (
                      <option
                        key={org.id}
                        value={org.id}
                        className="bg-[#0b0e16] text-white"
                      >
                        {org.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3 h-3 text-gray-400 pointer-events-none absolute right-0" />
                </div>
              ) : (
                <span className="text-xs font-medium text-white max-w-[130px] truncate">
                  {activeOrg.name}
                </span>
              )}
              {role && (
                <span className="rounded-full bg-[#B19EEF]/15 border border-[#B19EEF]/30 px-2 py-0.5 text-[10px] font-semibold text-[#B19EEF] uppercase tracking-wider">
                  {ROLE_LABELS[role] ?? role}
                </span>
              )}
            </div>
          )}

          {!isAuthenticated ? (
            <Link
              href="/auth#login"
              className="px-4 py-1.5 rounded-full bg-white text-black text-xs sm:text-sm font-semibold border border-transparent hover:bg-transparent hover:text-white hover:border-white transition-colors"
            >
              Get Started
            </Link>
          ) : (
            <Link
              href="/logout"
              className="px-4 py-1.5 rounded-full bg-transparent text-white text-xs sm:text-sm font-medium border border-white/30 hover:bg-white hover:text-black hover:border-white transition-colors"
            >
              Logout
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}
