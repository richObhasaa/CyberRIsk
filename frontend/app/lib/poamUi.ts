import type {
  OrgMember,
  OrgRole,
  PoamItem,
  PoamPriority,
  PoamStatus,
} from "./apiClient";

export const MIN_REASON_LENGTH = 15;

export const POAM_STATUS_LABEL: Record<PoamStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  pending_reverify: "Pending verification",
  remediated: "Remediated",
  accepted_risk: "Risk accepted",
};

export const POAM_PRIORITY_LABEL: Record<PoamPriority, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const POAM_STATUS_BADGE: Record<PoamStatus, string> = {
  open: "border-amber-500/35 bg-amber-500/15 text-amber-300",
  in_progress: "border-sky-500/35 bg-sky-500/15 text-sky-300",
  pending_reverify: "border-[#B19EEF]/40 bg-[#B19EEF]/15 text-[#cdbff7]",
  remediated: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  accepted_risk: "border-gray-500/40 bg-gray-500/15 text-gray-300",
};

export const POAM_PRIORITY_BADGE: Record<PoamPriority, string> = {
  critical: "border-red-500/40 bg-red-500/15 text-red-300",
  high: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  medium: "border-yellow-500/40 bg-yellow-500/15 text-yellow-300",
  low: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
};

export const ROLE_LABEL: Record<OrgRole, string> = {
  org_admin: "Admin",
  security_lead: "Security Lead",
  contributor: "Contributor",
  auditor: "Auditor",
};

export const ACTIVE_STATUSES: readonly PoamStatus[] = [
  "open",
  "in_progress",
  "pending_reverify",
];

const TRANSITIONS: Record<PoamStatus, readonly PoamStatus[]> = {
  open: ["in_progress", "pending_reverify"],
  in_progress: ["open", "pending_reverify"],
  pending_reverify: ["in_progress"],
  remediated: [],
  accepted_risk: [],
};

export const MOVE_LABEL: Record<string, string> = {
  "open>in_progress": "Start work",
  "open>pending_reverify": "Ready for verification",
  "in_progress>open": "Move back to open",
  "in_progress>pending_reverify": "Ready for verification",
  "pending_reverify>in_progress": "Back to in progress",
};

export function isActiveStatus(status: PoamStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

// UTC date string, same basis the backend uses for due dates
export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function isOverdue(item: PoamItem, today: string): boolean {
  return isActiveStatus(item.status) && item.due_date !== null && item.due_date < today;
}

export interface PoamPermissions {
  statusMoves: PoamStatus[];
  canEditOwnerDue: boolean;
  canAcceptRisk: boolean;
  canSignOff: boolean;
  signOffBlockedReason: string | null;
  canReverify: boolean;
}

export function poamPermissions(
  role: OrgRole | null,
  userId: string | null,
  item: PoamItem
): PoamPermissions {
  const none: PoamPermissions = {
    statusMoves: [],
    canEditOwnerDue: false,
    canAcceptRisk: false,
    canSignOff: false,
    signOffBlockedReason: null,
    canReverify: false,
  };
  if (!role || !isActiveStatus(item.status)) return none;

  const moves = [...TRANSITIONS[item.status]];
  const manager = role === "org_admin" || role === "security_lead";
  const ownsItem = userId !== null && item.owner_user_id === userId;

  if (manager) {
    return {
      statusMoves: moves,
      canEditOwnerDue: true,
      canAcceptRisk: role === "org_admin",
      canSignOff: false,
      signOffBlockedReason: null,
      canReverify: item.scan_backed,
    };
  }
  if (role === "contributor") {
    return {
      ...none,
      statusMoves: ownsItem ? moves : [],
      canReverify: ownsItem && item.scan_backed,
    };
  }
  const readyForSignOff = item.status === "pending_reverify";
  return {
    ...none,
    canSignOff: readyForSignOff && !ownsItem,
    signOffBlockedReason:
      readyForSignOff && ownsItem
        ? "You own this item, so another auditor has to sign it off. A clean re-scan can still close it."
        : null,
    canReverify: item.scan_backed,
  };
}

export type OwnerLabeler = (userId: string | null) => string;

// members is null when the list could not be loaded
export function buildOwnerLabeler(
  members: OrgMember[] | null,
  self: { id: string; name: string } | null,
  opts: { youPrefix?: boolean } = {}
): OwnerLabeler {
  const youPrefix = opts.youPrefix ?? true;
  const list = members ?? [];
  const byUser = new Map(list.map((m) => [m.user_id, m]));
  const nameCounts = new Map<string, number>();
  for (const m of list) {
    const key = m.full_name?.trim().toLowerCase();
    if (key) nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  const display = (m: OrgMember): string => {
    const name = m.full_name?.trim();
    if (name) {
      const shared = (nameCounts.get(name.toLowerCase()) ?? 0) > 1;
      return shared && m.email ? `${name} (${m.email})` : name;
    }
    if (m.email) return m.email;
    return `${ROLE_LABEL[m.role]} ${m.user_id.slice(0, 6)}`;
  };
  return (userId) => {
    if (!userId) return "Unassigned";
    const member = byUser.get(userId);
    const isSelf = self !== null && userId === self.id;
    if (isSelf) {
      const hasName = member && (member.full_name?.trim() || member.email);
      const label = hasName ? display(member) : self.name;
      return youPrefix ? `You (${label})` : label;
    }
    if (member) return display(member);
    return members === null ? "Name unavailable" : "Former member";
  };
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  return iso.slice(0, 10);
}
