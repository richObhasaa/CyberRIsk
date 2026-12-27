import { z } from "zod";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const isoDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoDate, { message: "Must be a valid YYYY-MM-DD date" });

export const evidenceDocTypeSchema = z.enum([
  "policy",
  "screenshot",
  "log",
  "report",
  "config_export",
]);

export const evidenceIdParamsSchema = z.object({
  orgId: z.string().uuid(),
  evidenceId: z.string().uuid(),
});

export const uploadEvidenceSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    doc_type: evidenceDocTypeSchema,
    evidence_date: isoDateSchema,
    expires_at: isoDateSchema.optional(),
  })
  .refine(
    (data) => !data.expires_at || data.expires_at >= data.evidence_date,
    {
      message: "expires_at must be on or after evidence_date",
      path: ["expires_at"],
    }
  );

export const verifyEvidenceSchema = z
  .object({
    auditor_status: z.enum(["verified", "rejected"]),
    auditor_note: z.string().trim().max(2000).optional(),
  })
  .refine(
    (data) =>
      data.auditor_status !== "rejected" ||
      (typeof data.auditor_note === "string" &&
        data.auditor_note.trim().length >= 5),
    {
      message:
        "auditor_note of at least 5 characters is required when rejecting evidence",
      path: ["auditor_note"],
    }
  );

export type EvidenceDocType = z.infer<typeof evidenceDocTypeSchema>;
export type UploadEvidenceInput = z.infer<typeof uploadEvidenceSchema>;
export type VerifyEvidenceInput = z.infer<typeof verifyEvidenceSchema>;
