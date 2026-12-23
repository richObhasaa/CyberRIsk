-- Assetra M1 Migration 004: Reusable Org Evidence Vault

CREATE TABLE IF NOT EXISTS evidence_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('policy', 'screenshot', 'log', 'report', 'config_export')),
  storage_path TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256_hash TEXT NOT NULL,
  evidence_date DATE NOT NULL,
  expires_at DATE NOT NULL,
  auditor_status TEXT NOT NULL DEFAULT 'pending' CHECK (auditor_status IN ('pending', 'verified', 'rejected')),
  auditor_note TEXT,
  verified_by UUID,
  verified_at TIMESTAMPTZ,
  uploaded_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_evidence_artifacts_organization_id
  ON evidence_artifacts(organization_id);
