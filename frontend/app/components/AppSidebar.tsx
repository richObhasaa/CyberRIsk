"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  Building2,
  ChevronDown,
  ClipboardCheck,
  FileCheck2,
  Globe,
  History,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Scale,
  Server,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { AssetraLogo } from "./AssetraLogo";
import ChangePasswordModal from "./ChangePasswordModal";
import { useOrg } from "../context/OrgContext";
import type { OrgRole, Organization } from "../lib/apiClient";

const ROLE_LABELS: Record<OrgRole, string> = {
  org_admin: "Org Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function buildNavSections(
  role: OrgRole | null,
  orgs: Organization[]
): NavSection[] {
  const showAuditorQueue =
    role === "auditor" || orgs.some((org) => org.role === "auditor");
  const showAuditLog =
    role === "org_admin" || role === "security_lead" || role === "auditor";
  const showMembers = role === "org_admin";

  const sections: NavSection[] = [
    {
      title: "Workspace",
      items: [
        { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
        { href: "/assets", label: "Assets", icon: Server },
        { href: "/assessments", label: "Assessments", icon: ClipboardCheck },
        { href: "/evidence", label: "Evidence", icon: FileCheck2 },
        { href: "/poam", label: "POA&M", icon: ListChecks },
      ],
    },
  ];

  if (showAuditorQueue) {
    sections.push({
      title: "Review",
      items: [{ href: "/auditor", label: "Auditor Queue", icon: Scale }],
    });
  }

  sections.push({
    title: "Tools",
    items: [
      { href: "/check-url", label: "Quick Scan", icon: Globe },
      { href: "/user-manual", label: "User Manual", icon: BookOpen },
    ],
  });

  if (showMembers || showAuditLog) {
    const orgItems: NavItem[] = [];
    if (showMembers) {
      orgItems.push({ href: "/org/members", label: "Members", icon: Users });
    }
    if (showAuditLog) {
      orgItems.push({
        href: "/org/audit-log",
        label: "Audit Log",
        icon: History,
      });
    }
    sections.push({
      title: "Organization",
      items: orgItems,
    });
  }

  return sections;
}

interface SidebarContentProps {
  pathname: string;
  orgs: Organization[];
  activeOrg: Organization | null;
  role: OrgRole | null;
  userEmail: string;
  onSelectOrg: (orgId: string) => void;
  onNavigate?: () => void;
  onOpenPasswordModal: () => void;
  showCloseButton?: boolean;
  onClose?: () => void;
}

function SidebarContent({
  pathname,
  orgs,
  activeOrg,
  role,
  userEmail,
  onSelectOrg,
  onNavigate,
  onOpenPasswordModal,
  showCloseButton = false,
  onClose,
}: SidebarContentProps) {
  const sections = buildNavSections(role, orgs);
  const roleLabel = role ? ROLE_LABELS[role] ?? role : null;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 h-14 lg:h-16 flex items-center justify-between border-b border-white/[0.08] shrink-0">
        <AssetraLogo size="sm" href="/dashboard" />
        {showCloseButton && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="px-3 py-3 border-b border-white/[0.08] space-y-2 shrink-0">
        <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#090c12] px-2.5 py-2">
          <Building2 className="w-3.5 h-3.5 text-[#B19EEF] shrink-0" />
          {orgs.length > 1 ? (
            <div className="relative flex items-center flex-1 min-w-0">
              <select
                aria-label="Active organization"
                value={activeOrg?.id ?? ""}
                onChange={(e) => onSelectOrg(e.target.value)}
                className="appearance-none bg-transparent pr-5 text-xs font-medium text-[#F3F4F6] focus:outline-none cursor-pointer w-full truncate"
              >
                {orgs.map((org) => (
                  <option
                    key={org.id}
                    value={org.id}
                    className="bg-[#10141f] text-[#F3F4F6]"
                  >
                    {org.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 pointer-events-none absolute right-0" />
            </div>
          ) : orgs.length === 1 ? (
            <span className="text-xs font-medium text-[#F3F4F6] truncate">
              {activeOrg?.name ?? ""}
            </span>
          ) : (
            <span className="text-xs text-gray-500 truncate">
              No organization
            </span>
          )}
        </div>

        {roleLabel && (
          <div className="px-1">
            <span className="inline-flex items-center rounded-md border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#B19EEF]">
              {roleLabel}
            </span>
          </div>
        )}
      </div>

      <nav
        aria-label="Workspace navigation"
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
      >
        {sections.map((section) => (
          <div key={section.title} className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
              {section.title}
            </p>
            {section.items.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-[#B19EEF]/10 text-white"
                      : "text-gray-400 hover:bg-white/[0.04] hover:text-[#F3F4F6]"
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#B19EEF]"
                    />
                  )}
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-[#B19EEF]" : "text-gray-500"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t border-white/[0.08] p-3 space-y-1.5 shrink-0">
        {userEmail && (
          <p
            title={userEmail}
            className="px-3 pb-1 text-xs text-gray-400 truncate"
          >
            {userEmail}
          </p>
        )}
        <button
          type="button"
          onClick={onOpenPasswordModal}
          className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-400 hover:bg-white/[0.04] hover:text-[#F3F4F6] transition-colors cursor-pointer"
        >
          <KeyRound className="w-4 h-4 shrink-0 text-gray-500" />
          <span className="truncate">Change password</span>
        </button>
        <Link
          href="/logout"
          onClick={onNavigate}
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-gray-400 hover:bg-white/[0.04] hover:text-[#F3F4F6] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0 text-gray-500" />
          <span className="truncate">Sign out</span>
        </Link>
      </div>
    </div>
  );
}

export function AppSidebar() {
  const pathname = usePathname() ?? "/";
  const { user, orgs, activeOrg, role, setActiveOrgId } = useOrg();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    setMobileOpen(false);
  }
  const [showChangePassword, setShowChangePassword] = useState(false);

  const userEmail = user?.email ?? "";
  const roleLabel = role ? ROLE_LABELS[role] ?? role : null;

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

  function openDrawer() {
    setMobileOpen(true);
  }

  function closeDrawer() {
    setMobileOpen(false);
  }

  function handleOpenPasswordModal() {
    closeDrawer();
    setShowChangePassword(true);
  }

  return (
    <>
      <aside
        data-testid="app-sidebar"
        className="hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:w-60 bg-[#07090e] border-r border-white/[0.08] z-30"
      >
        <SidebarContent
          pathname={pathname}
          orgs={orgs}
          activeOrg={activeOrg}
          role={role}
          userEmail={userEmail}
          onSelectOrg={setActiveOrgId}
          onOpenPasswordModal={handleOpenPasswordModal}
        />
      </aside>

      <header className="lg:hidden sticky top-0 z-30 h-14 px-4 flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#07090e]/95 backdrop-blur-xl">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={openDrawer}
            aria-expanded={mobileOpen}
            aria-label="Open navigation menu"
            data-testid="mobile-menu-button"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.08] bg-[#090c12] text-gray-200 hover:text-white hover:border-white/20 transition-colors cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>
          <AssetraLogo size="sm" href="/dashboard" />
        </div>

        {(activeOrg || roleLabel) && (
          <div className="flex items-center gap-2 min-w-0">
            {activeOrg?.name && (
              <span className="text-xs font-medium text-gray-300 truncate max-w-[120px]">
                {activeOrg.name}
              </span>
            )}
            {roleLabel && (
              <span className="hidden sm:inline-flex items-center rounded-md border border-[#B19EEF]/30 bg-[#B19EEF]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#B19EEF] shrink-0">
                {roleLabel}
              </span>
            )}
          </div>
        )}
      </header>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            aria-hidden="true"
            onClick={closeDrawer}
            className="fixed inset-0 bg-black/70"
          />
          <div
            data-testid="mobile-sidebar-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="relative z-10 w-64 max-w-[80vw] h-full bg-[#07090e] border-r border-white/[0.08] flex flex-col"
          >
            <SidebarContent
              pathname={pathname}
              orgs={orgs}
              activeOrg={activeOrg}
              role={role}
              userEmail={userEmail}
              onSelectOrg={setActiveOrgId}
              onNavigate={closeDrawer}
              onOpenPasswordModal={handleOpenPasswordModal}
              showCloseButton
              onClose={closeDrawer}
            />
          </div>
        </div>
      )}

      {showChangePassword && (
        <ChangePasswordModal onClose={() => setShowChangePassword(false)} />
      )}
    </>
  );
}

export default AppSidebar;
