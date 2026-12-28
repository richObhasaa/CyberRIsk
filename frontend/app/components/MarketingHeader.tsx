"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { AssetraLogo } from "./AssetraLogo";
import { useOrg } from "../context/OrgContext";

const NAV_LINKS = [
  { href: "/#workflow", label: "Workflow" },
  { href: "/#capabilities", label: "Capabilities" },
  { href: "/#roles", label: "Roles" },
  { href: "/user-manual", label: "Manual" },
] as const;

export function MarketingHeader() {
  const pathname = usePathname() ?? "/";
  const { user, loading } = useOrg();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setMobileOpen(false);
  }

  const isAuthenticated = !loading && Boolean(user);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  function toggleMenu() {
    setMobileOpen((open) => !open);
  }

  function closeMenu() {
    setMobileOpen(false);
  }

  return (
    <header className="sticky top-0 z-40 h-16 border-b border-white/[0.08] bg-[#020403]/85 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-full flex items-center justify-between gap-6">
        <AssetraLogo size="md" href="/" />

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-sm text-gray-300"
        >
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === "/user-manual" &&
              (pathname === "/user-manual" ||
                pathname.startsWith("/user-manual/"));
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive ? "page" : undefined}
                className={`transition-colors hover:text-white ${
                  isActive ? "text-white font-medium" : "text-gray-300"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        <div className="hidden md:flex items-center gap-3">
          {isAuthenticated ? (
            <>
              <Link
                href="/logout"
                className="px-3 py-2 text-sm text-gray-300 hover:text-white transition-colors"
              >
                Sign out
              </Link>
              <Link
                href="/dashboard"
                className="bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-4 py-2 rounded-lg text-sm transition-colors whitespace-nowrap"
              >
                Open workspace
              </Link>
            </>
          ) : (
            <>
              <Link
                href="/auth#login"
                className="px-3 py-2 text-sm text-gray-300 hover:text-white transition-colors"
              >
                Sign in
              </Link>
              <Link
                href="/auth#register"
                className="bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-4 py-2 rounded-lg text-sm transition-colors whitespace-nowrap"
              >
                Start an audit
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={toggleMenu}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
          className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#090c12] text-gray-200 hover:text-white hover:border-white/20 transition-colors cursor-pointer"
        >
          {mobileOpen ? (
            <X className="w-4 h-4" />
          ) : (
            <Menu className="w-4 h-4" />
          )}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-b border-white/[0.08] bg-[#090c12]/95 backdrop-blur-xl">
          <nav
            aria-label="Mobile navigation"
            className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col gap-1"
          >
            {NAV_LINKS.map((link) => {
              const isActive =
                link.href === "/user-manual" &&
                (pathname === "/user-manual" ||
                  pathname.startsWith("/user-manual/"));
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={closeMenu}
                  aria-current={isActive ? "page" : undefined}
                  className={`rounded-lg px-3 py-2 text-sm transition-colors ${
                    isActive
                      ? "bg-[#B19EEF]/10 text-white font-medium"
                      : "text-gray-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            <div className="mt-3 pt-3 border-t border-white/[0.08] flex flex-col gap-2">
              {isAuthenticated ? (
                <>
                  <Link
                    href="/dashboard"
                    onClick={closeMenu}
                    className="text-center bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-4 py-2 rounded-lg text-sm transition-colors"
                  >
                    Open workspace
                  </Link>
                  <Link
                    href="/logout"
                    onClick={closeMenu}
                    className="text-center rounded-lg px-4 py-2 text-sm text-gray-300 hover:text-white hover:bg-white/[0.05] transition-colors"
                  >
                    Sign out
                  </Link>
                </>
              ) : (
                <>
                  <Link
                    href="/auth#register"
                    onClick={closeMenu}
                    className="text-center bg-[#B19EEF] text-[#090c12] hover:bg-[#c4b5f5] font-medium px-4 py-2 rounded-lg text-sm transition-colors"
                  >
                    Start an audit
                  </Link>
                  <Link
                    href="/auth#login"
                    onClick={closeMenu}
                    className="text-center rounded-lg px-4 py-2 text-sm text-gray-300 hover:text-white hover:bg-white/[0.05] transition-colors"
                  >
                    Sign in
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

export default MarketingHeader;
