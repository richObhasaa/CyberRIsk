export interface ManualNavGroup {
  title: string;
  items: Array<{ label: string; href: string }>;
}

export const manualGroups: ManualNavGroup[] = [
  {
    title: "Getting Started",
    items: [
      { label: "The big picture", href: "#overview" },
      { label: "Who can do what", href: "#roles" },
      { label: "Account and organization", href: "#start" },
    ],
  },
  {
    title: "Set up and scan",
    items: [
      { label: "Assets", href: "#assets" },
      { label: "Domain verification", href: "#domains" },
      { label: "Scans", href: "#scans" },
      { label: "Evidence vault", href: "#evidence" },
    ],
  },
  {
    title: "Audit",
    items: [
      { label: "Run an assessment", href: "#assessment" },
      { label: "Carry forward", href: "#carry" },
      { label: "Auditor review", href: "#auditor" },
      { label: "Gap report", href: "#report" },
    ],
  },
  {
    title: "Follow up",
    items: [
      { label: "Remediation tracker", href: "#poam" },
      { label: "How scores work", href: "#scoring" },
    ],
  },
  {
    title: "Help",
    items: [
      { label: "FAQ", href: "#faq" },
      { label: "Not available yet", href: "#roadmap" },
    ],
  },
];
