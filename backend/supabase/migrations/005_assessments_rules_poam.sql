-- Assetra M1 Migration 005: Assessments, Rules Engine Results, POA&M & Evidence Lock Trigger

CREATE TABLE IF NOT EXISTS assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  framework_id UUID NOT NULL REFERENCES frameworks(id),
  title TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  CHECK (period_start <= period_end),
  scoping_answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  target_maturity_default NUMERIC(3,2) NOT NULL DEFAULT 3.00,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'revision_required', 'finalized')),
  created_by UUID NOT NULL,
  submitted_by UUID,
  submitted_at TIMESTAMPTZ,
  finalized_by UUID,
  finalized_at TIMESTAMPTZ,
  overall_maturity NUMERIC(4,2),
  overall_residual_risk NUMERIC(5,2),
  overall_risk_tier TEXT CHECK (overall_risk_tier IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  executive_summary TEXT,
  auditor_summary TEXT,
  carried_from_assessment_id UUID REFERENCES assessments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assessment_editors (
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  first_action TEXT NOT NULL CHECK (first_action IN ('create', 'scoping', 'asset_scope', 'control_edit', 'submit')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (assessment_id, user_id)
);

CREATE TABLE IF NOT EXISTS assessment_asset_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_asset_id UUID NOT NULL REFERENCES organization_assets(id) ON DELETE RESTRICT,
  snapshot_json JSONB NOT NULL,
  latest_scan_id UUID REFERENCES asset_scans(id) ON DELETE SET NULL,
  snapshotted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, source_asset_id)
);

CREATE TABLE IF NOT EXISTS control_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  control_id UUID NOT NULL REFERENCES controls(id),
  assigned_to UUID,
  is_applicable BOOLEAN NOT NULL DEFAULT true,
  na_justification TEXT,
  target_maturity NUMERIC(3,2) NOT NULL DEFAULT 3.00,
  claimed_maturity INTEGER CHECK (claimed_maturity BETWEEN 1 AND 5),
  effective_maturity NUMERIC(3,2),
  inherent_likelihood NUMERIC(3,2),
  inherent_impact NUMERIC(3,2),
  inherent_score NUMERIC(5,2),
  residual_score NUMERIC(5,2),
  flags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_snapshot_json JSONB,
  contributor_note TEXT,
  auditor_override_maturity NUMERIC(3,2) CHECK (auditor_override_maturity >= 1 AND auditor_override_maturity <= 5),
  auditor_override_reason TEXT,
  auditor_review_status TEXT NOT NULL DEFAULT 'pending' CHECK (auditor_review_status IN ('pending', 'approved', 'revision_required')),
  auditor_comment TEXT,
  last_edited_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (assessment_id, control_id)
);

CREATE TABLE IF NOT EXISTS control_assessment_evidence (
  control_assessment_id UUID NOT NULL REFERENCES control_assessments(id) ON DELETE CASCADE,
  evidence_id UUID NOT NULL REFERENCES evidence_artifacts(id) ON DELETE RESTRICT,
  linked_by UUID NOT NULL,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (control_assessment_id, evidence_id)
);

CREATE TABLE IF NOT EXISTS assessment_domain_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  domain_id UUID NOT NULL REFERENCES framework_domains(id),
  avg_claimed_maturity NUMERIC(4,2),
  avg_effective_maturity NUMERIC(4,2),
  avg_target_maturity NUMERIC(4,2),
  maturity_gap NUMERIC(4,2),
  avg_residual_risk NUMERIC(5,2),
  open_conflicts_count INTEGER NOT NULL DEFAULT 0,
  unverified_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (assessment_id, domain_id)
);

CREATE TABLE IF NOT EXISTS poam_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  control_assessment_id UUID REFERENCES control_assessments(id) ON DELETE SET NULL,
  scan_finding_id UUID REFERENCES asset_scan_findings(id) ON DELETE SET NULL,
  asset_id UUID REFERENCES organization_assets(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  owner_user_id UUID,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'pending_reverify', 'remediated', 'accepted_risk')),
  acceptance_reason TEXT,
  accepted_by UUID,
  reverified_scan_id UUID REFERENCES asset_scans(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assessments_organization_id
  ON assessments(organization_id);

CREATE INDEX IF NOT EXISTS idx_assessment_asset_snapshots_organization_id
  ON assessment_asset_snapshots(organization_id);

CREATE INDEX IF NOT EXISTS idx_assessment_asset_snapshots_assessment_id
  ON assessment_asset_snapshots(assessment_id);

CREATE INDEX IF NOT EXISTS idx_control_assessments_organization_id
  ON control_assessments(organization_id);

CREATE INDEX IF NOT EXISTS idx_control_assessments_assessment_id
  ON control_assessments(assessment_id);

CREATE INDEX IF NOT EXISTS idx_control_assessments_control_id
  ON control_assessments(control_id);

CREATE INDEX IF NOT EXISTS idx_control_assessment_evidence_evidence_id
  ON control_assessment_evidence(evidence_id);

CREATE INDEX IF NOT EXISTS idx_assessment_domain_results_assessment_id
  ON assessment_domain_results(assessment_id);

CREATE INDEX IF NOT EXISTS idx_poam_items_organization_id
  ON poam_items(organization_id);

CREATE INDEX IF NOT EXISTS idx_poam_items_assessment_id
  ON poam_items(assessment_id);

-- Prevent DELETE or file-metadata UPDATE (storage_path / sha256_hash) on evidence_artifacts
-- while linked to any finalized assessment.
CREATE OR REPLACE FUNCTION prevent_finalized_evidence_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (
      SELECT 1
      FROM control_assessment_evidence cae
      JOIN control_assessments ca ON ca.id = cae.control_assessment_id
      JOIN assessments a ON a.id = ca.assessment_id
      WHERE cae.evidence_id = OLD.id
        AND a.status = 'finalized'
    ) THEN
      RAISE EXCEPTION 'evidence_artifacts referenced by a finalized assessment cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.storage_path IS DISTINCT FROM OLD.storage_path
    OR NEW.sha256_hash IS DISTINCT FROM OLD.sha256_hash
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM control_assessment_evidence cae
      JOIN control_assessments ca ON ca.id = cae.control_assessment_id
      JOIN assessments a ON a.id = ca.assessment_id
      WHERE cae.evidence_id = OLD.id
        AND a.status = 'finalized'
    ) THEN
      RAISE EXCEPTION 'evidence_artifacts referenced by a finalized assessment cannot modify storage_path or sha256_hash';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_finalized_evidence_mutation ON evidence_artifacts;
CREATE TRIGGER trg_prevent_finalized_evidence_mutation
  BEFORE DELETE OR UPDATE ON evidence_artifacts
  FOR EACH ROW
  EXECUTE FUNCTION prevent_finalized_evidence_mutation();
