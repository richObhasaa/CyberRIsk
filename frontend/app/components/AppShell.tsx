"use client";

import { usePathname } from "next/navigation";
import { MarketingHeader } from "./MarketingHeader";
import { Footer } from "./Footer";
import { AppSidebar } from "./AppSidebar";
import { useOrg } from "../context/OrgContext";

const WORKBENCH_PREFIXES = [
  "/dashboard",
  "/assets",
  "/assessments",
  "/evidence",
  "/poam",
  "/auditor",
  "/org",
  "/check-url",
];

export function isWorkbenchRoute(pathname: string): boolean {
  const normalized = pathname || "/";
  return WORKBENCH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

export function isPublicRoute(pathname: string): boolean {
  return !isWorkbenchRoute(pathname);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { user } = useOrg();

  if (!isWorkbenchRoute(pathname)) {
    return (
      <div className="min-h-screen flex flex-col bg-[#020403] text-[#F3F4F6]">
        <MarketingHeader />
        <main className="flex-1">{children}</main>
        <Footer />
      </div>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#020403] text-[#F3F4F6]">
        {children}
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#020403] text-[#F3F4F6]">
      <AppSidebar />
      <main className="min-h-screen lg:pl-60">{children}</main>
    </div>
  );
}

export default AppShell;
