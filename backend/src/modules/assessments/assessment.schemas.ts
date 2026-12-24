import { z } from "zod";

const uuidSchema = z.string().uuid();

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isoDateSchema = z
  .string()
  .regex(ISO_DATE_RE, "Date must be in YYYY-MM-DD format")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid calendar date");

export const assessmentIdParamsSchema = z.object({
  id: uuidSchema,
});

export const controlParamsSchema = z.object({
  id: uuidSchema,
  controlId: uuidSchema,
});

export const controlEvidenceParamsSchema = z.object({
  id: uuidSchema,
  controlId: uuidSchema,
  evidenceId: uuidSchema,
});

export const createAssessmentSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(200),
    framework_code: z.string().trim().min(1).max(100).default("nist_csf_2"),
    period_start: isoDateSchema,
    period_end: isoDateSchema,
    target_maturity_default: z.number().min(1).max(5).default(3.0),
    asset_ids: z.array(uuidSchema).optional(),
    carry_from_assessment_id: uuidSchema.optional(),
  })
  .refine((data) => data.period_start <= data.period_end, {
    message: "period_start must be on or before period_end",
    path: ["period_end"],
  });

export const scopingSchema = z.object({
  scoping_answers: z.record(z.string(), z.boolean()).optional(),
  asset_ids: z.array(uuidSchema).optional(),
});

export const updateControlAssessmentSchema = z.object({
  is_applicable: z.boolean().optional(),
  na_justification: z.string().trim().max(2000).nullable().optional(),
  target_maturity: z.number().min(1).max(5).optional(),
  claimed_maturity: z.number().int().min(1).max(5).nullable().optional(),
  inherent_likelihood: z.number().min(1).max(5).nullable().optional(),
  contributor_note: z.string().trim().max(4000).nullable().optional(),
  assigned_to: uuidSchema.nullable().optional(),
  confirm_carried_over: z.boolean().optional(),
});

export const linkEvidenceSchema = z.object({
  evidence_id: uuidSchema,
});

export const controlReviewItemSchema = z.object({
  control_id: uuidSchema,
  auditor_review_status: z.enum(["approved", "revision_required"]),
  auditor_comment: z.string().trim().max(4000).nullable().optional(),
  auditor_override_maturity: z.number().min(1).max(5).nullable().optional(),
  auditor_override_reason: z.string().trim().max(4000).nullable().optional(),
});

export const reviewAssessmentSchema = z.object({
  control_reviews: z.array(controlReviewItemSchema).default([]),
  request_revision: z.boolean().optional().default(false),
});

export const finalizeAssessmentSchema = z.object({
  auditor_summary: z
    .string()
    .trim()
    .min(10, "auditor_summary must be at least 10 characters")
    .max(5000),
});

export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;
export type ScopingInput = z.infer<typeof scopingSchema>;
export type UpdateControlAssessmentInput = z.infer<typeof updateControlAssessmentSchema>;
export type LinkEvidenceInput = z.infer<typeof linkEvidenceSchema>;
export type ControlReviewItemInput = z.infer<typeof controlReviewItemSchema>;
export type ReviewAssessmentInput = z.infer<typeof reviewAssessmentSchema>;
export type FinalizeAssessmentInput = z.infer<typeof finalizeAssessmentSchema>;
