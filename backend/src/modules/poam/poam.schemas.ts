import { z } from "zod";

const uuidSchema = z.string().uuid();

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid calendar date");

export const poamStatusSchema = z.enum([
  "open",
  "in_progress",
  "pending_reverify",
  "remediated",
  "accepted_risk",
]);

export const poamPrioritySchema = z.enum(["critical", "high", "medium", "low"]);

export const poamIdParamsSchema = z.object({
  poamId: uuidSchema,
});

export const listPoamQuerySchema = z.object({
  status: poamStatusSchema.optional(),
  priority: poamPrioritySchema.optional(),
  owner_user_id: uuidSchema.optional(),
  assessment_id: uuidSchema.optional(),
});

// Reason length is checked in the service, after the role check, so a forbidden caller sees 403 first.
export const updatePoamSchema = z
  .object({
    owner_user_id: uuidSchema.nullable().optional(),
    due_date: isoDateSchema.nullable().optional(),
    status: poamStatusSchema.optional(),
    acceptance_reason: z.string().max(2000).optional(),
    resolution_note: z.string().max(2000).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.owner_user_id !== undefined ||
      data.due_date !== undefined ||
      data.status !== undefined,
    { message: "Provide owner_user_id, due_date or status" }
  )
  .refine(
    (data) => data.acceptance_reason === undefined || data.status === "accepted_risk",
    { message: "acceptance_reason only applies to status accepted_risk", path: ["acceptance_reason"] }
  )
  .refine(
    (data) => data.resolution_note === undefined || data.status === "remediated",
    { message: "resolution_note only applies to status remediated", path: ["resolution_note"] }
  );

export const generatePoamSchema = z.object({
  assessment_id: uuidSchema,
});

export type ListPoamQuery = z.infer<typeof listPoamQuerySchema>;
export type UpdatePoamInput = z.infer<typeof updatePoamSchema>;
export type GeneratePoamInput = z.infer<typeof generatePoamSchema>;
