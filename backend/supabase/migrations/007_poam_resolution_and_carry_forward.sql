-- Assetra M4 Migration 007: POA&M resolution sign-off and carried-over control flag (idempotent)

ALTER TABLE poam_items
  ADD COLUMN IF NOT EXISTS resolution_note TEXT;

ALTER TABLE poam_items
  ADD COLUMN IF NOT EXISTS resolved_by UUID;

ALTER TABLE poam_items
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;

ALTER TABLE control_assessments
  ADD COLUMN IF NOT EXISTS carried_over_unconfirmed BOOLEAN NOT NULL DEFAULT false;

-- One POA&M item per control or scan finding within an assessment (no rows exist before M4).
CREATE UNIQUE INDEX IF NOT EXISTS uq_poam_items_assessment_control
  ON poam_items (assessment_id, control_assessment_id)
  WHERE control_assessment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_poam_items_assessment_finding
  ON poam_items (assessment_id, scan_finding_id)
  WHERE scan_finding_id IS NOT NULL;
