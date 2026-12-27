import crypto from "crypto";
import { ENV } from "../../config/env";
import { supabaseAdmin } from "../../db/supabase";
import { AppError } from "../../middleware/errorHandler";
import type { AudienceTag, OrgRole } from "../../middleware/requireAuth";
import { writeAuditLog } from "../audit-log/auditLog.service";
import type {
  CreateInviteInput,
  CreateOrgInput,
  UpdateMemberInput,
} from "./org.schemas";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  business_sector: string | null;
  employee_range: string | null;
  created_at: string;
}

interface MemberRow {
  id: string;
  organization_id: string;
  user_id: string;
  role: OrgRole;
  audience_tag: AudienceTag | null;
  invited_by: string | null;
  created_at: string;
}

interface InviteRow {
  id: string;
  organization_id: string;
  email: string;
  role: OrgRole;
  audience_tag: AudienceTag | null;
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

function hashInviteToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function slugifyOrgName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "org"}-${suffix}`;
}

async function countOrgAdmins(orgId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from("organization_members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("role", "org_admin");

  if (error) {
    throw error;
  }

  return count ?? 0;
}

export async function listUserOrganizations(userId: string) {
  const { data: memberships, error: memError } = await supabaseAdmin
    .from("organization_members")
    .select("organization_id, role, audience_tag")
    .eq("user_id", userId);

  if (memError) {
    throw memError;
  }

  const rows = (memberships ?? []) as Pick<
    MemberRow,
    "organization_id" | "role" | "audience_tag"
  >[];

  if (rows.length === 0) {
    return [];
  }

  const orgIds = rows.map((row) => row.organization_id);
  const { data: orgs, error: orgError } = await supabaseAdmin
    .from("organizations")
    .select("id, name, slug, business_sector, employee_range, created_at")
    .in("id", orgIds);

  if (orgError) {
    throw orgError;
  }

  const orgById = new Map(((orgs ?? []) as OrgRow[]).map((org) => [org.id, org]));

  return rows
    .map((membership) => {
      const org = orgById.get(membership.organization_id);
      if (!org) return null;
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        business_sector: org.business_sector,
        employee_range: org.employee_range,
        role: membership.role,
        audience_tag: membership.audience_tag ?? null,
        created_at: org.created_at,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

export async function createOrganization(
  userId: string,
  input: CreateOrgInput,
  ipAddress: string | null
) {
  const slug = slugifyOrgName(input.name);

  const { data: org, error: orgError } = await supabaseAdmin
    .from("organizations")
    .insert({
      name: input.name,
      slug,
      business_sector: input.business_sector ?? null,
      employee_range: input.employee_range ?? null,
    })
    .select("id, name, slug, business_sector, employee_range, created_at")
    .single();

  if (orgError || !org) {
    throw orgError ?? new Error("Failed to create organization");
  }

  const { error: memError } = await supabaseAdmin
    .from("organization_members")
    .insert({
      organization_id: org.id,
      user_id: userId,
      role: "org_admin",
      audience_tag: null,
      invited_by: null,
    });

  if (memError) {
    throw memError;
  }

  await writeAuditLog({
    organizationId: org.id,
    actorUserId: userId,
    entityType: "organization",
    entityId: org.id,
    action: "ORG_CREATED",
    after: {
      name: org.name,
      slug: org.slug,
      business_sector: org.business_sector,
      employee_range: org.employee_range,
    },
    ipAddress,
  });

  return {
    ...(org as OrgRow),
    role: "org_admin" as const,
  };
}

const LOOKUP_BATCH = 5;

interface MemberIdentity {
  full_name: string | null;
  email: string | null;
}

// Only ids taken from this organization's member rows are looked up; failures give nulls.
async function lookupIdentities(userIds: string[]): Promise<Map<string, MemberIdentity>> {
  const result = new Map<string, MemberIdentity>();
  for (let i = 0; i < userIds.length; i += LOOKUP_BATCH) {
    const batch = userIds.slice(i, i + LOOKUP_BATCH);
    await Promise.all(
      batch.map(async (id) => {
        let identity: MemberIdentity = { full_name: null, email: null };
        try {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
          const user = error ? null : data?.user;
          if (user) {
            const meta = user.user_metadata as Record<string, unknown> | undefined;
            const name = typeof meta?.full_name === "string" ? meta.full_name.trim() : "";
            identity = {
              full_name: name || null,
              email: typeof user.email === "string" && user.email ? user.email : null,
            };
          }
        } catch {
          // a failed lookup only means no display details for this member
        }
        result.set(id, identity);
      })
    );
  }
  return result;
}

export async function listOrganizationMembers(
  orgId: string,
  callerRole: OrgRole
) {
  const { data: memberRows, error: memError } = await supabaseAdmin
    .from("organization_members")
    .select("id, user_id, role, audience_tag, created_at")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: true });

  if (memError) {
    throw memError;
  }

  const memberBase = (memberRows ?? []) as Pick<
    MemberRow,
    "id" | "user_id" | "role" | "audience_tag" | "created_at"
  >[];
  const identities = await lookupIdentities(memberBase.map((m) => m.user_id));
  const members = memberBase.map((m) => ({
    ...m,
    full_name: identities.get(m.user_id)?.full_name ?? null,
    email: identities.get(m.user_id)?.email ?? null,
  }));

  if (callerRole !== "org_admin") {
    return { members };
  }

  const nowIso = new Date().toISOString();
  const { data: inviteRows, error: inviteError } = await supabaseAdmin
    .from("organization_invites")
    .select("id, email, role, audience_tag, expires_at, created_at")
    .eq("organization_id", orgId)
    .is("accepted_at", null)
    .gt("expires_at", nowIso)
    .order("created_at", { ascending: false });

  if (inviteError) {
    throw inviteError;
  }

  return {
    members,
    pendingInvites: inviteRows ?? [],
  };
}

export async function createInvite(
  orgId: string,
  actorUserId: string,
  input: CreateInviteInput,
  ipAddress: string | null
) {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
  const email = input.email.toLowerCase();

  const { data: invite, error } = await supabaseAdmin
    .from("organization_invites")
    .insert({
      organization_id: orgId,
      email,
      role: input.role,
      audience_tag: input.audience_tag ?? null,
      token_hash: tokenHash,
      invited_by: actorUserId,
      expires_at: expiresAt,
    })
    .select("id, email, role, audience_tag, expires_at")
    .single();

  if (error || !invite) {
    throw error ?? new Error("Failed to create invite");
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_invite",
    entityId: invite.id,
    action: "INVITE_CREATED",
    after: {
      email: invite.email,
      role: invite.role,
      audience_tag: invite.audience_tag,
      expires_at: invite.expires_at,
    },
    ipAddress,
  });

  return {
    id: invite.id,
    email: invite.email,
    role: invite.role as OrgRole,
    audience_tag: (invite.audience_tag ?? null) as AudienceTag | null,
    expires_at: invite.expires_at,
    inviteUrl: `${ENV.APP_ORIGIN}/invites/${rawToken}`,
  };
}

export async function acceptInvite(
  rawToken: string,
  user: { id: string; email: string },
  ipAddress: string | null
) {
  const tokenHash = hashInviteToken(rawToken);

  const { data: inviteRow, error: inviteError } = await supabaseAdmin
    .from("organization_invites")
    .select(
      "id, organization_id, email, role, audience_tag, invited_by, expires_at, accepted_at"
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (inviteError) {
    throw inviteError;
  }

  if (!inviteRow) {
    throw new AppError(404, "INVITE_NOT_FOUND", "Invite not found");
  }

  const invite = inviteRow as Omit<InviteRow, "created_at">;

  if (invite.accepted_at) {
    throw new AppError(
      410,
      "INVITE_ALREADY_USED",
      "This invite has already been accepted"
    );
  }

  if (new Date(invite.expires_at) <= new Date()) {
    throw new AppError(410, "INVITE_EXPIRED", "This invite has expired");
  }

  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new AppError(
      403,
      "INVITE_EMAIL_MISMATCH",
      "Invite email does not match the signed-in account"
    );
  }

  const { data: existingMember, error: existingError } = await supabaseAdmin
    .from("organization_members")
    .select("id")
    .eq("organization_id", invite.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existingError) {
    throw existingError;
  }

  if (existingMember) {
    throw new AppError(
      409,
      "ALREADY_MEMBER",
      "You are already a member of this organization"
    );
  }

  const { error: insertError } = await supabaseAdmin
    .from("organization_members")
    .insert({
      organization_id: invite.organization_id,
      user_id: user.id,
      role: invite.role,
      audience_tag: invite.audience_tag ?? null,
      invited_by: invite.invited_by,
    });

  if (insertError) {
    if ((insertError as { code?: string }).code === "23505") {
      throw new AppError(
        409,
        "ALREADY_MEMBER",
        "You are already a member of this organization"
      );
    }
    throw insertError;
  }

  const { error: updateError } = await supabaseAdmin
    .from("organization_invites")
    .update({ accepted_at: new Date().toISOString() })
    .eq("id", invite.id);

  if (updateError) {
    throw updateError;
  }

  // Void any other unaccepted invites for the same org and email.
  // invite.id already has accepted_at set above, so .is("accepted_at", null) excludes it.
  const { error: voidError } = await supabaseAdmin
    .from("organization_invites")
    .delete()
    .eq("organization_id", invite.organization_id)
    .eq("email", invite.email.toLowerCase())
    .is("accepted_at", null);

  if (voidError) {
    throw voidError;
  }

  await writeAuditLog({
    organizationId: invite.organization_id,
    actorUserId: user.id,
    entityType: "organization_invite",
    entityId: invite.id,
    action: "INVITE_ACCEPTED",
    after: {
      user_id: user.id,
      role: invite.role,
      audience_tag: invite.audience_tag ?? null,
    },
    ipAddress,
  });

  return {
    organization_id: invite.organization_id,
    role: invite.role,
    audience_tag: invite.audience_tag ?? null,
  };
}

export async function updateMember(
  orgId: string,
  memberId: string,
  actorUserId: string,
  input: UpdateMemberInput,
  ipAddress: string | null
) {
  const { data: targetRow, error: fetchError } = await supabaseAdmin
    .from("organization_members")
    .select("id, user_id, role, audience_tag, created_at")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (fetchError) {
    throw fetchError;
  }

  if (!targetRow) {
    throw new AppError(404, "MEMBER_NOT_FOUND", "Organization member not found");
  }

  const target = targetRow as Pick<
    MemberRow,
    "id" | "user_id" | "role" | "audience_tag" | "created_at"
  >;

  if (
    target.role === "org_admin" &&
    input.role !== undefined &&
    input.role !== "org_admin"
  ) {
    const adminCount = await countOrgAdmins(orgId);
    if (adminCount <= 1) {
      throw new AppError(
        409,
        "LAST_ORG_ADMIN",
        "Cannot demote the last organization admin"
      );
    }
  }

  const patch: Partial<Pick<MemberRow, "role" | "audience_tag">> = {};
  if (input.role !== undefined) {
    patch.role = input.role;
  }
  if (input.audience_tag !== undefined) {
    patch.audience_tag = input.audience_tag;
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from("organization_members")
    .update(patch)
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .select("id, user_id, role, audience_tag, created_at")
    .single();

  if (updateError || !updated) {
    throw updateError ?? new Error("Failed to update member");
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_member",
    entityId: memberId,
    action: "MEMBER_UPDATED",
    before: {
      role: target.role,
      audience_tag: target.audience_tag,
    },
    after: {
      role: updated.role,
      audience_tag: updated.audience_tag,
    },
    ipAddress,
  });

  return updated;
}

export async function cancelInvite(
  orgId: string,
  inviteId: string,
  actorUserId: string,
  ipAddress: string | null
) {
  const { data: inviteRow, error: fetchError } = await supabaseAdmin
    .from("organization_invites")
    .select("id, email, role, accepted_at")
    .eq("id", inviteId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (fetchError) {
    throw fetchError;
  }

  if (!inviteRow) {
    throw new AppError(404, "INVITE_NOT_FOUND", "Invite not found");
  }

  const invite = inviteRow as Pick<
    InviteRow,
    "id" | "email" | "role" | "accepted_at"
  >;

  if (invite.accepted_at) {
    throw new AppError(
      409,
      "INVITE_ALREADY_ACCEPTED",
      "Accepted invites cannot be cancelled"
    );
  }

  const { data: deleted, error: deleteError } = await supabaseAdmin
    .from("organization_invites")
    .delete()
    .eq("id", inviteId)
    .eq("organization_id", orgId)
    .is("accepted_at", null)
    .select("id")
    .maybeSingle();

  if (deleteError) {
    throw deleteError;
  }

  if (!deleted) {
    throw new AppError(
      409,
      "INVITE_ALREADY_ACCEPTED",
      "Accepted invites cannot be cancelled"
    );
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_invite",
    entityId: inviteId,
    action: "INVITE_CANCELLED",
    before: {
      email: invite.email,
      role: invite.role,
    },
    ipAddress,
  });
}

export async function removeMember(
  orgId: string,
  memberId: string,
  actorUserId: string,
  ipAddress: string | null
) {
  const { data: targetRow, error: fetchError } = await supabaseAdmin
    .from("organization_members")
    .select("id, user_id, role, audience_tag, created_at")
    .eq("id", memberId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (fetchError) {
    throw fetchError;
  }

  if (!targetRow) {
    throw new AppError(404, "MEMBER_NOT_FOUND", "Organization member not found");
  }

  const target = targetRow as Pick<
    MemberRow,
    "id" | "user_id" | "role" | "audience_tag" | "created_at"
  >;

  if (target.role === "org_admin") {
    const adminCount = await countOrgAdmins(orgId);
    if (adminCount <= 1) {
      throw new AppError(
        409,
        "LAST_ORG_ADMIN",
        "Cannot remove the last organization admin"
      );
    }
  }

  const { error: deleteError } = await supabaseAdmin
    .from("organization_members")
    .delete()
    .eq("id", memberId)
    .eq("organization_id", orgId);

  if (deleteError) {
    throw deleteError;
  }

  let voidedEmail: string | null = null;
  let voidedOpenInvites = 0;
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(
      target.user_id
    );
    const email = !error ? data?.user?.email : undefined;
    if (typeof email === "string" && email.trim().length > 0) {
      voidedEmail = email.trim().toLowerCase();
      const { data: voided, error: voidError } = await supabaseAdmin
        .from("organization_invites")
        .delete()
        .eq("organization_id", orgId)
        .eq("email", voidedEmail)
        .is("accepted_at", null)
        .select("id");
      if (!voidError && Array.isArray(voided)) {
        voidedOpenInvites = voided.length;
      }
    }
  } catch {
    // lookup failure must not block member removal
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "organization_member",
    entityId: memberId,
    action: "MEMBER_REMOVED",
    before: {
      user_id: target.user_id,
      role: target.role,
      audience_tag: target.audience_tag,
    },
    ...(voidedEmail
      ? {
          after: {
            voided_email: voidedEmail,
            voided_open_invites: voidedOpenInvites,
          },
        }
      : {}),
    ipAddress,
  });
}
