"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  ChevronDown,
  KeyRound,
  Menu,
  Shield,
  X,
} from "lucide-react";
import { useOrg } from "../context/OrgContext";
import ChangePasswordModal from "./ChangePasswordModal";

interface NavbarProps {
  mode: "short" | "long" | "dashboard" | "hidden" | null;
}

const ROLE_LABELS: Record<string, string> = {
  org_admin: "Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

interface NavLinkItem {
  href: string;
  label: string;
  accent?: boolean;
}

export default function Navbar({ mode }: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const pathname = usePathname();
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

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const isShort = scrolled || mode === "short" || mode === "dashboard";
  const isAuthenticated = Boolean(user);
  const canViewAuditLog =
    isAuthenticated &&
    (role === "org_admin" || role === "security_lead" || role === "auditor");
  const canViewAuditorQueue =
    isAuthenticated &&
    (role === "auditor" || orgs.some((o) => o.role === "auditor"));

  const navLinks: NavLinkItem[] = [
    ...(isAuthenticated
      ? [
          { href: "/dashboard", label: "Dashboard" },
          { href: "/assets", label: "Assets" },
          { href: "/assessments", label: "Assessments" },
          { href: "/evidence", label: "Evidence" },
          { href: "/poam", label: "POA&M" },
        ]
      : []),
    ...(canViewAuditorQueue
      ? [{ href: "/auditor", label: "Auditor Queue", accent: true }]
      : []),
    { href: "/check-url", label: "Quick Scan" },
    ...(isAuthenticated && role === "org_admin"
      ? [{ href: "/org/members", label: "Members" }]
      : []),
    ...(canViewAuditLog ? [{ href: "/org/audit-log", label: "Audit Log" }] : []),
    { href: "/user-manual", label: "Manual" },
  ];

  return (
    <>
      <div
        className={`${
          mode === "hidden" ? "hidden" : ""
        } fixed top-0 left-0 right-0 z-50 flex flex-col items-center pt-4 px-4 transition-all duration-300 pointer-events-none`}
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
                ? "max-w-6xl w-full md:w-auto py-2 px-4"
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

          {/* Center: Desktop Links */}
          <div
            className={`${
              mode === "short" ? "hidden" : "hidden md:flex"
            } items-center gap-4 lg:gap-5`}
          >
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`text-sm font-medium whitespace-nowrap transition-colors ${
                  link.accent
                    ? "text-amber-300 hover:text-amber-200"
                    : "text-gray-300 hover:text-white"
                }`}
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* Right: Org Switcher + Password + Auth CTA + Mobile Toggle */}
          <div className="flex items-center gap-2 shrink-0">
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

            {isAuthenticated && (
              <button
                type="button"
                onClick={() => setPasswordModalOpen(true)}
                aria-label="Change password"
                title="Change password"
                className="hidden md:inline-flex items-center justify-center w-8 h-8 rounded-full border border-white/15 bg-white/[0.04] text-gray-300 hover:text-white hover:border-white/30 hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
            )}

            {!isAuthenticated ? (
              <Link
                href="/auth#login"
                className="hidden md:inline-flex px-4 py-1.5 rounded-full bg-white text-black text-xs sm:text-sm font-semibold border border-transparent hover:bg-transparent hover:text-white hover:border-white transition-colors whitespace-nowrap"
              >
                Get Started
              </Link>
            ) : (
              <Link
                href="/logout"
                className="hidden md:inline-flex px-4 py-1.5 rounded-full bg-transparent text-white text-xs sm:text-sm font-medium border border-white/30 hover:bg-white hover:text-black hover:border-white transition-colors whitespace-nowrap"
              >
                Logout
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
              aria-label="Toggle navigation menu"
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-full border border-white/15 bg-white/[0.04] text-gray-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
            >
              {mobileOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <Menu className="w-4 h-4" />
              )}
            </button>
          </div>
        </nav>

        {/* Mobile Menu Panel */}
        {mobileOpen && (
          <div className="md:hidden pointer-events-auto mt-2 w-full max-w-md rounded-2xl border border-white/10 bg-[#07090e]/95 shadow-[0_20px_60px_rgba(0,0,0,0.65)] backdrop-blur-2xl p-4 space-y-3 max-h-[calc(100vh-5.5rem)] overflow-y-auto">
            {isAuthenticated && activeOrg && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Building2 className="w-4 h-4 text-[#B19EEF] shrink-0" />
                  {orgs.length > 1 ? (
                    <div className="relative flex items-center flex-1 min-w-0">
                      <select
                        aria-label="Switch active organization"
                        value={activeOrg.id}
                        onChange={(e) => setActiveOrgId(e.target.value)}
                        className="appearance-none bg-transparent pr-5 text-xs font-medium text-white focus:outline-none cursor-pointer w-full truncate"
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
                      <ChevronDown className="w-3.5 h-3.5 text-gray-400 pointer-events-none absolute right-0" />
                    </div>
                  ) : (
                    <span className="text-xs font-medium text-white truncate">
                      {activeOrg.name}
                    </span>
                  )}
                </div>
                {role && (
                  <span className="rounded-full bg-[#B19EEF]/15 border border-[#B19EEF]/30 px-2 py-0.5 text-[10px] font-semibold text-[#B19EEF] uppercase tracking-wider shrink-0">
                    {ROLE_LABELS[role] ?? role}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-col gap-1">
              {navLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className={`rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                    pathname === link.href
                      ? "bg-white/[0.08] text-white"
                      : link.accent
                      ? "text-amber-300 hover:bg-white/[0.05] hover:text-amber-200"
                      : "text-gray-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
            </div>

            <div className="border-t border-white/10 pt-3 flex flex-col gap-2">
              {isAuthenticated ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      setPasswordModalOpen(true);
                    }}
                    className="flex items-center justify-center gap-2 w-full px-4 py-2 rounded-xl border border-white/15 bg-white/[0.04] text-sm font-medium text-gray-200 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4 text-[#B19EEF]" />
                    Change Password
                  </button>
                  <Link
                    href="/logout"
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center justify-center w-full px-4 py-2 rounded-xl border border-white/30 bg-transparent text-sm font-medium text-white hover:bg-white hover:text-black transition-colors"
                  >
                    Logout
                  </Link>
                </>
              ) : (
                <Link
                  href="/auth#login"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center justify-center w-full px-4 py-2 rounded-xl bg-white text-black text-sm font-semibold hover:bg-gray-200 transition-colors"
                >
                  Get Started
                </Link>
              )}
            </div>
          </div>
        )}
      </div>

      {passwordModalOpen && (
        <ChangePasswordModal onClose={() => setPasswordModalOpen(false)} />
      )}
    </>
  );
}
