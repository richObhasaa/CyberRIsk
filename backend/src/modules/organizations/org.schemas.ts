import { z } from "zod";

export const orgRoleSchema = z.enum([
  "org_admin",
  "security_lead",
  "contributor",
  "auditor",
]);

export const audienceTagSchema = z.enum([
  "technical",
  "governance",
  "business",
]);

export const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  business_sector: z.string().trim().min(1).max(120).optional(),
  employee_range: z.string().trim().min(1).max(60).optional(),
});

export const createInviteSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),
  role: orgRoleSchema,
  audience_tag: audienceTagSchema.nullable().optional(),
});

export const acceptInviteParamsSchema = z.object({
  token: z.string().trim().min(1).max(256),
});

export const memberParamsSchema = z.object({
  orgId: z.string().uuid(),
  memberId: z.string().uuid(),
});

export const updateMemberSchema = z
  .object({
    role: orgRoleSchema.optional(),
    audience_tag: audienceTagSchema.nullable().optional(),
  })
  .refine(
    (data) => data.role !== undefined || data.audience_tag !== undefined,
    { message: "At least one of role or audience_tag must be provided" }
  );

export type CreateOrgInput = z.infer<typeof createOrgSchema>;
export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
