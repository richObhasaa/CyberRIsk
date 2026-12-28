import { ClipboardCheck, FilePenLine, Shield, Users } from "lucide-react";

const ROLES = [
  {
    name: "Org Admin",
    icon: Users,
    permissions: [
      "Manage organization membership and role assignments",
      "Configure tenant settings and audit scope",
      "View all assets, assessments, and POA&M registers",
    ],
    boundary: "Cannot bypass auditor separation-of-duties locks on finalization.",
  },
  {
    name: "Security Lead",
    icon: Shield,
    permissions: [
      "Register assets, verify DNS TXT ownership, and run scans",
      "Create assessment periods and submit completed drafts",
      "Assign remediation owners and track POA&M due dates",
    ],
    boundary: "Cannot finalize an assessment or override auditor decisions.",
  },
  {
    name: "Contributor",
    icon: FilePenLine,
    permissions: [
      "Upload SHA-256 fingerprinted policy and log evidence",
      "Document control responses and claimed maturity ratings",
      "Update assigned remediation items with supporting notes",
    ],
    boundary: "Recorded in editor history; blocked from approving own edits.",
  },
  {
    name: "Auditor",
    icon: ClipboardCheck,
    permissions: [
      "Verify or reject submitted evidence with timestamps",
      "Review flagged controls in the independent auditor queue",
      "Apply documented R5 overrides and freeze final reports",
    ],
    boundary: "Read-only on draft editing; override requires ≥ 15-char rationale.",
  },
] as const;

export function RolesGrid() {
  return (
    <section
      id="roles"
      className="scroll-mt-16 bg-[#020403] py-20 lg:py-24"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="max-w-[68ch] space-y-3">
          <h2 className="font-display font-bold text-white tracking-[-0.02em] leading-tight text-2xl sm:text-3xl">
            Four roles, clear boundaries
          </h2>
          <p className="text-sm sm:text-base text-gray-400 leading-relaxed">
            Multi-tenant RBAC keeps asset owners, evidence contributors, and
            independent auditors strictly separated inside every organization.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {ROLES.map((role) => {
            const Icon = role.icon;
            return (
              <article
                key={role.name}
                className="bg-[#090c12] border border-white/[0.08] rounded-xl p-6 flex flex-col gap-5"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg border border-white/[0.1] bg-[#10141f] flex items-center justify-center shrink-0">
                    <Icon
                      className="w-4 h-4 text-[#B19EEF]"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="font-display font-semibold text-white text-base">
                    {role.name}
                  </h3>
                </div>

                <ul className="space-y-2.5 text-sm text-gray-300 leading-relaxed flex-1">
                  {role.permissions.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-2 w-1 h-1 rounded-full bg-[#B19EEF] shrink-0"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                <p className="pt-4 border-t border-white/[0.08] text-xs text-gray-400 leading-relaxed">
                  {role.boundary}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export default RolesGrid;
