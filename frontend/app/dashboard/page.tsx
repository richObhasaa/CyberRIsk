"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Building2,
  ClipboardCheck,
  FileCheck2,
  Globe,
  ListChecks,
  Plus,
  Server,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import ProtectedRoute from "../components/ProtectedRoute";
import { useOrg } from "../context/OrgContext";
import { ApiError, orgApi } from "../lib/apiClient";
import { SelectInput, TextInput } from "../components/formComponents";

const ROLE_BADGE_STYLES: Record<string, string> = {
  org_admin: "bg-[#B19EEF]/20 text-[#d3c8fa] border-[#B19EEF]/40",
  security_lead: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  contributor: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  auditor: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

const ROLE_LABELS: Record<string, string> = {
  org_admin: "Org Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

const EMPLOYEE_RANGE_OPTIONS = [
  { label: "Select range (optional)", value: "" },
  { label: "1–10", value: "1-10" },
  { label: "11–50", value: "11-50" },
  { label: "51–200", value: "51-200" },
  { label: "201–1000", value: "201-1000" },
  { label: "1000+", value: "1000+" },
];

const UPCOMING_MODULES = [
  {
    title: "POA&M Tracker",
    milestone: "M4",
    description:
      "Prioritize remediation milestones, assign owners, and track closure deadlines.",
    icon: ListChecks,
  },
];

function CreateOrgForm({
  onCreated,
  submitLabel = "Create Organization",
  onCancel,
}: {
  onCreated: (orgId: string) => void;
  submitLabel?: string;
  onCancel?: () => void;
}) {
  const [name, setName] = useState("");
  const [businessSector, setBusinessSector] = useState("");
  const [employeeRange, setEmployeeRange] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Organization name is required.");
      return;
    }

    try {
      setSubmitting(true);
      const res = await orgApi.create({
        name: name.trim(),
        business_sector: businessSector.trim() || undefined,
        employee_range: employeeRange || undefined,
      });
      onCreated(res.organization.id);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to create organization.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      <TextInput
        label="Organization Name *"
        placeholder="e.g. Acme Financial Corp"
        value={name}
        onChange={setName}
      />

      <TextInput
        label="Business Sector"
        placeholder="e.g. Financial Services, Healthcare, SaaS"
        value={businessSector}
        onChange={setBusinessSector}
      />

      <SelectInput
        label="Employee Range"
        value={employeeRange}
        onChange={setEmployeeRange}
        options={EMPLOYEE_RANGE_OPTIONS}
      />

      <div className="flex items-center justify-end gap-3 pt-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl border border-white/15 text-sm text-gray-300 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="px-5 py-2.5 rounded-xl bg-white text-black text-sm font-semibold hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer"
        >
          {submitting ? "Creating..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

function DashboardContent() {
  const { user, orgs, activeOrg, role, setActiveOrgId, refreshOrgs } = useOrg();
  const [showNewOrgModal, setShowNewOrgModal] = useState(false);

  async function handleOrgCreated(orgId: string) {
    await refreshOrgs();
    setActiveOrgId(orgId);
    setShowNewOrgModal(false);
  }

  return (
    <div className="min-h-screen w-full bg-[#020403] text-white pt-28 pb-20 px-4 sm:px-8 relative overflow-hidden">
      <div className="max-w-6xl mx-auto relative z-10">
        {orgs.length === 0 ? (
          <div className="max-w-lg mx-auto mt-6 rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl p-8 shadow-[0_24px_80px_rgba(0,0,0,0.5)]">
            <div className="flex items-center justify-center w-12 h-12 rounded-2xl bg-[#B19EEF]/15 border border-[#B19EEF]/30 text-[#B19EEF] mb-5">
              <Building2 className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-bold text-white mb-2">
              Create Your First Organization
            </h1>
            <p className="text-sm text-gray-400 mb-6">
              Welcome to Assetra
              {user?.email ? `, ${user.email}` : ""}. Organizations isolate your
              security assets, members, assessments, and audit evidence.
            </p>
            <CreateOrgForm
              onCreated={handleOrgCreated}
              submitLabel="Create Organization & Continue"
            />
          </div>
        ) : (
          <div className="space-y-8">
            {/* Active Organization Header */}
            <div className="rounded-2xl border border-white/10 bg-[#0a0d14]/80 backdrop-blur-xl p-6 sm:p-8">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-semibold uppercase tracking-widest text-[#B19EEF]">
                      Assetra Workspace
                    </span>
                    {role && (
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                          ROLE_BADGE_STYLES[role] ?? "bg-white/10 text-gray-300 border-white/20"
                        }`}
                      >
                        {ROLE_LABELS[role] ?? role}
                      </span>
                    )}
                  </div>
                  <h1 className="text-3xl font-bold text-white">
                    {activeOrg?.name}
                  </h1>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
                    <span className="font-mono rounded-md bg-white/[0.05] border border-white/10 px-2 py-0.5 text-gray-300">
                      {activeOrg?.slug}
                    </span>
                    {activeOrg?.business_sector && (
                      <span>Sector: {activeOrg.business_sector}</span>
                    )}
                    {activeOrg?.employee_range && (
                      <span>Size: {activeOrg.employee_range} employees</span>
                    )}
                  </div>
                </div>

                {/* Org Switcher & + New Org */}
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="org-switcher"
                      className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 ml-1"
                    >
                      Active Organization
                    </label>
                    <select
                      id="org-switcher"
                      value={activeOrg?.id ?? ""}
                      onChange={(e) => setActiveOrgId(e.target.value)}
                      className="rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#B19EEF]/60 cursor-pointer min-w-[200px]"
                    >
                      {orgs.map((org) => (
                        <option
                          key={org.id}
                          value={org.id}
                          className="bg-[#0b0e16] text-white"
                        >
                          {org.name} ({ROLE_LABELS[org.role] ?? org.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowNewOrgModal(true)}
                    className="self-end inline-flex items-center gap-1.5 rounded-xl bg-white text-black px-4 py-2 text-sm font-semibold hover:bg-gray-200 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    New Org
                  </button>
                </div>
              </div>
            </div>

            {/* M1 Quick Actions */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">
                  Quick Actions
                </h2>
                <span className="text-xs text-gray-500">Available now</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <Link
                  href="/assessments"
                  className="group rounded-2xl border border-[#B19EEF]/35 bg-[#B19EEF]/[0.08] hover:bg-[#B19EEF]/[0.13] p-6 transition-all flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-[#B19EEF]/20 text-[#d3c8fa] flex items-center justify-center mb-4">
                      <ClipboardCheck className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-white mb-1">
                      Risk Assessments
                    </h3>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Run unified 6-function NIST CSF 2.0 assessments with live
                      scan telemetry and evidence gating.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B19EEF] group-hover:translate-x-0.5 transition-transform">
                    Open assessments <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>

                <Link
                  href="/evidence"
                  className="group rounded-2xl border border-[#B19EEF]/30 bg-[#B19EEF]/[0.06] hover:bg-[#B19EEF]/[0.11] p-6 transition-all flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-[#B19EEF]/20 text-[#d3c8fa] flex items-center justify-center mb-4">
                      <FileCheck2 className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-white mb-1">
                      Evidence Vault
                    </h3>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Upload SHA-256 verified artifacts, manage expiries, and
                      link evidence across controls.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B19EEF] group-hover:translate-x-0.5 transition-transform">
                    Open vault <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>

                {(role === "auditor" ||
                  orgs.some((o) => o.role === "auditor")) && (
                  <Link
                    href="/auditor"
                    className="group rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] hover:bg-amber-500/[0.11] p-6 transition-all flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center mb-4">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-semibold text-white mb-1">
                        Auditor Queue
                      </h3>
                      <p className="text-xs text-gray-400 leading-relaxed">
                        Review submitted assessments, verify evidence, resolve
                        conflicts, and finalize audits.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 group-hover:translate-x-0.5 transition-transform">
                      Open queue <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </Link>
                )}

                <Link
                  href="/assets"
                  className="group rounded-2xl border border-[#B19EEF]/30 bg-[#B19EEF]/[0.06] hover:bg-[#B19EEF]/[0.11] p-6 transition-all flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-[#B19EEF]/20 text-[#d3c8fa] flex items-center justify-center mb-4">
                      <Server className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-white mb-1">
                      Asset Registry
                    </h3>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Inventory systems, set CIA criticality, verify domains, and
                      run tracked posture scans.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B19EEF] group-hover:translate-x-0.5 transition-transform">
                    Open assets <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>

                {role === "org_admin" ? (
                  <Link
                    href="/org/members"
                    className="group rounded-2xl border border-[#B19EEF]/30 bg-[#B19EEF]/[0.06] hover:bg-[#B19EEF]/[0.11] p-6 transition-all flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-[#B19EEF]/20 text-[#d3c8fa] flex items-center justify-center mb-4">
                        <Users className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-semibold text-white mb-1">
                        Manage Members &amp; Invites
                      </h3>
                      <p className="text-xs text-gray-400 leading-relaxed">
                        Invite teammates, assign roles and audience tags, or
                        update access for {activeOrg?.name}.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B19EEF] group-hover:translate-x-0.5 transition-transform">
                      Open members <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </Link>
                ) : (
                  <Link
                    href="/org/members"
                    className="group rounded-2xl border border-white/10 bg-white/[0.03] hover:border-white/25 p-6 transition-all flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center mb-4">
                        <Users className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-semibold text-white mb-1">
                        Organization Members
                      </h3>
                      <p className="text-xs text-gray-400 leading-relaxed">
                        View the member directory and assigned roles inside{" "}
                        {activeOrg?.name}.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-300 group-hover:text-white group-hover:translate-x-0.5 transition-all">
                      View directory <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </Link>
                )}

                <Link
                  href="/check-url"
                  className="group rounded-2xl border border-white/10 bg-white/[0.03] hover:border-[#B19EEF]/40 p-6 transition-all flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center mb-4">
                      <Globe className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-white mb-1">
                      Quick URL Scan
                    </h3>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Run an external security posture scan against any public
                      endpoint for headers, ports, and redirects.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-300 group-hover:text-white group-hover:translate-x-0.5 transition-all">
                    Launch scanner <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>

                <Link
                  href="/user-manual"
                  className="group rounded-2xl border border-white/10 bg-white/[0.03] hover:border-[#B19EEF]/40 p-6 transition-all flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center mb-4">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-semibold text-white mb-1">
                      User Manual
                    </h3>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      Read platform documentation, role permissions, and
                      assessment guidance.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-300 group-hover:text-white group-hover:translate-x-0.5 transition-all">
                    Read manual <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </Link>
              </div>
            </section>

            {/* M2–M4 Upcoming Modules */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">
                  Upcoming Workspace Modules
                </h2>
                <span className="text-xs text-gray-500">Roadmap M2–M4</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {UPCOMING_MODULES.map((mod) => {
                  const Icon = mod.icon;
                  return (
                    <div
                      key={mod.title}
                      className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-5 opacity-75"
                    >
                      <div className="flex items-start justify-between mb-3">
                        <div className="w-9 h-9 rounded-lg bg-white/[0.05] text-gray-400 flex items-center justify-center">
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          {mod.milestone} · Upcoming
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-gray-200 mb-1">
                        {mod.title}
                      </h3>
                      <p className="text-xs text-gray-500 leading-relaxed">
                        {mod.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* New Organization Modal */}
      {showNewOrgModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-org-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0a0d14] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h2 id="new-org-title" className="text-lg font-bold text-white">
                Create New Organization
              </h2>
              <button
                type="button"
                onClick={() => setShowNewOrgModal(false)}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <CreateOrgForm
              onCreated={handleOrgCreated}
              onCancel={() => setShowNewOrgModal(false)}
            />
          </div>
        </div>
      )}

      <div className="hidden md:block pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-[#B19EEF]/15 to-transparent" />
    </div>
  );
}

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}
