import { randomUUID } from "crypto";
import path from "path";
import { ENV } from "../../config/env";
import { supabaseAdmin } from "../../db/supabase";
import { AppError } from "../../middleware/errorHandler";
import { writeAuditLog } from "../audit-log/auditLog.service";
import type {
  EvidenceDocType,
  UploadEvidenceInput,
  VerifyEvidenceInput,
} from "./evidence.schemas";
import { computeSha256, detectVerifiedFileType } from "./magicBytes";

export const EVIDENCE_BUCKET = "evidence-vault";
export const MAX_EVIDENCE_FILE_BYTES = 10 * 1024 * 1024;
export const SIGNED_URL_EXPIRES_SECONDS = 300;
const DEFAULT_EXPIRY_DAYS = 365;

export type AuditorStatus = "pending" | "verified" | "rejected";

export interface EvidenceRow {
  id: string;
  organization_id: string;
  title: string;
  doc_type: EvidenceDocType;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256_hash: string;
  evidence_date: string;
  expires_at: string;
  auditor_status: AuditorStatus;
  auditor_note: string | null;
  verified_by: string | null;
  verified_at: string | null;
  uploaded_by: string;
  created_at: string;
}

export interface EnrichedEvidenceRow extends EvidenceRow {
  linked_control_count: number;
  is_expired: boolean;
}

export interface EvidenceVerifiedEvent {
  organizationId: string;
  evidenceId: string;
  auditorStatus: "verified" | "rejected";
  verifiedBy: string;
}

export type EvidenceVerifiedHook = (
  event: EvidenceVerifiedEvent
) => Promise<void> | void;

const evidenceVerifiedHooks: EvidenceVerifiedHook[] = [];

export function registerEvidenceVerifiedHook(
  fn: EvidenceVerifiedHook
): () => void {
  evidenceVerifiedHooks.push(fn);
  return () => {
    const idx = evidenceVerifiedHooks.indexOf(fn);
    if (idx >= 0) {
      evidenceVerifiedHooks.splice(idx, 1);
    }
  };
}

export interface EvidenceDeletedEvent {
  organizationId: string;
  actorUserId: string;
  controlAssessmentIds: string[];
}

export type EvidenceDeletedHook = (
  event: EvidenceDeletedEvent
) => Promise<void> | void;

const evidenceDeletedHooks: EvidenceDeletedHook[] = [];

export function registerEvidenceDeletedHook(
  fn: EvidenceDeletedHook
): () => void {
  evidenceDeletedHooks.push(fn);
  return () => {
    const idx = evidenceDeletedHooks.indexOf(fn);
    if (idx >= 0) {
      evidenceDeletedHooks.splice(idx, 1);
    }
  };
}

const EVIDENCE_COLUMNS =
  "id, organization_id, title, doc_type, storage_path, original_filename, mime_type, size_bytes, sha256_hash, evidence_date, expires_at, auditor_status, auditor_note, verified_by, verified_at, uploaded_by, created_at";

function addDaysToIsoDate(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeOriginalFilename(rawName: string): string {
  const cleaned = path
    .basename(rawName || "evidence")
    .replace(/[\r\n\0-\x1f\x7f]/g, "")
    .trim();
  return (cleaned.length > 0 ? cleaned : "evidence").slice(0, 255);
}

async function fetchEvidenceInOrg(
  orgId: string,
  evidenceId: string
): Promise<EvidenceRow> {
  const { data, error } = await supabaseAdmin
    .from("evidence_artifacts")
    .select(EVIDENCE_COLUMNS)
    .eq("id", evidenceId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    throw new AppError(404, "EVIDENCE_NOT_FOUND", "Evidence artifact not found");
  }

  return data as EvidenceRow;
}

export async function listEvidence(
  orgId: string
): Promise<EnrichedEvidenceRow[]> {
  const { data, error } = await supabaseAdmin
    .from("evidence_artifacts")
    .select(EVIDENCE_COLUMNS)
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  const artifacts = (data ?? []) as EvidenceRow[];
  if (artifacts.length === 0) {
    return [];
  }

  const evidenceIds = artifacts.map((row) => row.id);
  const { data: linkRows, error: linkError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .select("evidence_id, control_assessment_id")
    .in("evidence_id", evidenceIds);

  if (linkError) {
    throw linkError;
  }

  const countsByEvidenceId = new Map<string, number>();
  for (const row of (linkRows ?? []) as Array<{
    evidence_id: string;
    control_assessment_id: string;
  }>) {
    countsByEvidenceId.set(
      row.evidence_id,
      (countsByEvidenceId.get(row.evidence_id) ?? 0) + 1
    );
  }

  const today = getTodayIsoDate();
  return artifacts.map((artifact) => ({
    ...artifact,
    linked_control_count: countsByEvidenceId.get(artifact.id) ?? 0,
    is_expired: artifact.expires_at < today,
  }));
}

export async function uploadEvidence(
  orgId: string,
  actorUserId: string,
  input: UploadEvidenceInput,
  file: Express.Multer.File,
  ipAddress: string | null
): Promise<EvidenceRow> {
  const detected = detectVerifiedFileType(file.buffer);
  if (!detected) {
    throw new AppError(
      422,
      "INVALID_FILE_SIGNATURE",
      "File content does not match an allowed evidence format"
    );
  }

  const evidenceId = randomUUID();
  const storagePath = `org/${orgId}/evidence/${evidenceId}.${detected.ext}`;
  const sha256Hash = computeSha256(file.buffer);
  const expiresAt =
    input.expires_at ?? addDaysToIsoDate(input.evidence_date, DEFAULT_EXPIRY_DAYS);
  const originalFilename = sanitizeOriginalFilename(file.originalname);

  const { error: uploadError } = await supabaseAdmin.storage
    .from(EVIDENCE_BUCKET)
    .upload(storagePath, file.buffer, {
      contentType: detected.mime,
      upsert: false,
    });

  if (uploadError) {
    throw uploadError;
  }

  const { data, error: insertError } = await supabaseAdmin
    .from("evidence_artifacts")
    .insert({
      id: evidenceId,
      organization_id: orgId,
      title: input.title,
      doc_type: input.doc_type,
      storage_path: storagePath,
      original_filename: originalFilename,
      mime_type: detected.mime,
      size_bytes: file.buffer.length,
      sha256_hash: sha256Hash,
      evidence_date: input.evidence_date,
      expires_at: expiresAt,
      auditor_status: "pending",
      uploaded_by: actorUserId,
    })
    .select(EVIDENCE_COLUMNS)
    .single();

  if (insertError || !data) {
    // Best-effort cleanup so orphaned objects are not left in storage.
    try {
      await supabaseAdmin.storage.from(EVIDENCE_BUCKET).remove([storagePath]);
    } catch {
      // Ignore cleanup failure; surface the original DB error.
    }
    throw insertError ?? new Error("Failed to persist evidence artifact");
  }

  const evidence = data as EvidenceRow;

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "evidence_artifact",
    entityId: evidence.id,
    action: "EVIDENCE_UPLOADED",
    after: {
      title: evidence.title,
      doc_type: evidence.doc_type,
      storage_path: evidence.storage_path,
      original_filename: evidence.original_filename,
      mime_type: evidence.mime_type,
      size_bytes: evidence.size_bytes,
      sha256_hash: evidence.sha256_hash,
      evidence_date: evidence.evidence_date,
      expires_at: evidence.expires_at,
    },
    ipAddress,
  });

  return evidence;
}

export async function createEvidenceDownloadUrl(
  orgId: string,
  evidenceId: string
): Promise<{
  downloadUrl: string;
  expiresInSeconds: number;
  filename: string;
}> {
  const artifact = await fetchEvidenceInOrg(orgId, evidenceId);

  const { data, error } = await supabaseAdmin.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrl(artifact.storage_path, SIGNED_URL_EXPIRES_SECONDS);

  if (error || !data?.signedUrl) {
    throw error ?? new Error("Failed to generate signed download URL");
  }

  return {
    downloadUrl: data.signedUrl,
    expiresInSeconds: SIGNED_URL_EXPIRES_SECONDS,
    filename: artifact.original_filename,
  };
}

export async function verifyEvidence(
  orgId: string,
  evidenceId: string,
  actorUserId: string,
  input: VerifyEvidenceInput,
  ipAddress: string | null
): Promise<EvidenceRow> {
  const existing = await fetchEvidenceInOrg(orgId, evidenceId);
  if (existing.uploaded_by === actorUserId) {
    throw new AppError(
      403,
      "SEPARATION_OF_DUTIES_VIOLATION",
      "You uploaded this evidence, so someone else must verify or reject it"
    );
  }
  const now = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("evidence_artifacts")
    .update({
      auditor_status: input.auditor_status,
      auditor_note: input.auditor_note ?? null,
      verified_by: actorUserId,
      verified_at: now,
    })
    .eq("id", evidenceId)
    .eq("organization_id", orgId)
    .select(EVIDENCE_COLUMNS)
    .single();

  if (error || !data) {
    throw error ?? new Error("Failed to update evidence verification status");
  }

  const updated = data as EvidenceRow;

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "evidence_artifact",
    entityId: updated.id,
    action:
      input.auditor_status === "verified"
        ? "EVIDENCE_VERIFIED"
        : "EVIDENCE_REJECTED",
    before: {
      auditor_status: existing.auditor_status,
      auditor_note: existing.auditor_note,
      verified_by: existing.verified_by,
      verified_at: existing.verified_at,
    },
    after: {
      auditor_status: updated.auditor_status,
      auditor_note: updated.auditor_note,
      verified_by: updated.verified_by,
      verified_at: updated.verified_at,
    },
    ipAddress,
  });

  for (const hook of evidenceVerifiedHooks) {
    await hook({
      organizationId: orgId,
      evidenceId: updated.id,
      auditorStatus: input.auditor_status,
      verifiedBy: actorUserId,
    });
  }

  return updated;
}

export async function deleteEvidence(
  orgId: string,
  evidenceId: string,
  actorUserId: string,
  ipAddress: string | null
): Promise<void> {
  const existing = await fetchEvidenceInOrg(orgId, evidenceId);

  const { data: linkRows, error: linkError } = await supabaseAdmin
    .from("control_assessment_evidence")
    .select("control_assessment_id")
    .eq("evidence_id", evidenceId);

  if (linkError) {
    throw linkError;
  }

  const controlAssessmentIds = Array.from(
    new Set(
      ((linkRows ?? []) as Array<{ control_assessment_id: string }>).map(
        (row) => row.control_assessment_id
      )
    )
  );

  if (controlAssessmentIds.length > 0) {
    const { data: caRows, error: caError } = await supabaseAdmin
      .from("control_assessments")
      .select("id, assessment_id, auditor_review_status")
      .in("id", controlAssessmentIds)
      .eq("organization_id", orgId);

    if (caError) {
      throw caError;
    }

    const assessmentIds = Array.from(
      new Set(
        ((caRows ?? []) as Array<{ id: string; assessment_id: string }>).map(
          (row) => row.assessment_id
        )
      )
    );

    if (assessmentIds.length > 0) {
      const { data: assessmentRows, error: assessmentError } =
        await supabaseAdmin
          .from("assessments")
          .select("id, status")
          .in("id", assessmentIds)
          .eq("organization_id", orgId);

      if (assessmentError) {
        throw assessmentError;
      }

      const assessmentStatusById = new Map(
        (
          (assessmentRows ?? []) as Array<{ id: string; status: string }>
        ).map((row) => [row.id, row.status])
      );

      for (const ca of (caRows ?? []) as Array<{
        id: string;
        assessment_id: string;
        auditor_review_status: string | null;
      }>) {
        const status = assessmentStatusById.get(ca.assessment_id);
        if (status === "finalized") {
          throw new AppError(
            409,
            "EVIDENCE_LOCKED",
            "Cannot delete evidence referenced by a finalized assessment"
          );
        }
        if (
          status === "submitted" ||
          (status === "revision_required" &&
            ca.auditor_review_status !== "revision_required")
        ) {
          throw new AppError(
            409,
            "EVIDENCE_LOCKED",
            "Cannot delete evidence linked to a control that is locked for auditor review"
          );
        }
      }
    }

    // Remove links on non-finalized assessments before deleting evidence (FK is ON DELETE RESTRICT).
    const { error: unlinkError } = await supabaseAdmin
      .from("control_assessment_evidence")
      .delete()
      .eq("evidence_id", evidenceId);

    if (unlinkError) {
      throw unlinkError;
    }
  }

  const { error: deleteError } = await supabaseAdmin
    .from("evidence_artifacts")
    .delete()
    .eq("id", evidenceId)
    .eq("organization_id", orgId);

  if (deleteError) {
    if (
      typeof deleteError.message === "string" &&
      deleteError.message.toLowerCase().includes("finalized assessment")
    ) {
      throw new AppError(
        409,
        "EVIDENCE_LOCKED",
        "Cannot delete evidence referenced by a finalized assessment"
      );
    }
    throw deleteError;
  }

  const { error: storageError } = await supabaseAdmin.storage
    .from(EVIDENCE_BUCKET)
    .remove([existing.storage_path]);

  if (storageError && ENV.NODE_ENV !== "test") {
    console.warn(
      "[Assetra Evidence] Failed to remove storage object after delete:",
      existing.storage_path,
      storageError.message
    );
  }

  await writeAuditLog({
    organizationId: orgId,
    actorUserId,
    entityType: "evidence_artifact",
    entityId: existing.id,
    action: "EVIDENCE_DELETED",
    before: {
      title: existing.title,
      doc_type: existing.doc_type,
      storage_path: existing.storage_path,
      sha256_hash: existing.sha256_hash,
      auditor_status: existing.auditor_status,
    },
    ipAddress,
  });

  if (controlAssessmentIds.length > 0) {
    for (const hook of evidenceDeletedHooks) {
      await hook({
        organizationId: orgId,
        actorUserId,
        controlAssessmentIds,
      });
    }
  }
}
