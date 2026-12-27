-- Assetra M1 Migration 006: Append-Only Audit Logs & Tenant Row-Level Security (RLS)

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  actor_user_id UUID NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_organization_id
  ON audit_logs(organization_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON audit_logs(entity_type, entity_id);

-- Enforce append-only semantics on audit_logs
CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_logs_mutation ON audit_logs;
CREATE TRIGGER trg_prevent_audit_logs_mutation
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_logs_mutation();

-- Tenant membership helper (SECURITY DEFINER avoids recursive RLS evaluation on organization_members)
CREATE OR REPLACE FUNCTION is_org_member(org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM organization_members
    WHERE organization_id = org_id
      AND user_id = auth.uid()
  );
$$;

-- Enable Row-Level Security on all org-scoped tables
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_scan_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE evidence_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_editors ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_asset_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_assessment_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_domain_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE poam_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Enable Row-Level Security on CCF reference tables (read-only public catalog)
ALTER TABLE frameworks ENABLE ROW LEVEL SECURITY;
ALTER TABLE framework_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE framework_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_framework_mappings ENABLE ROW LEVEL SECURITY;

-- Tenant membership SELECT policies
DROP POLICY IF EXISTS organizations_select_member ON organizations;
CREATE POLICY organizations_select_member ON organizations
  FOR SELECT USING (is_org_member(id));

DROP POLICY IF EXISTS organization_members_select_member ON organization_members;
CREATE POLICY organization_members_select_member ON organization_members
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS organization_invites_select_member ON organization_invites;
CREATE POLICY organization_invites_select_member ON organization_invites
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS organization_domains_select_member ON organization_domains;
CREATE POLICY organization_domains_select_member ON organization_domains
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS organization_assets_select_member ON organization_assets;
CREATE POLICY organization_assets_select_member ON organization_assets
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS asset_scans_select_member ON asset_scans;
CREATE POLICY asset_scans_select_member ON asset_scans
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS asset_scan_findings_select_member ON asset_scan_findings;
CREATE POLICY asset_scan_findings_select_member ON asset_scan_findings
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS evidence_artifacts_select_member ON evidence_artifacts;
CREATE POLICY evidence_artifacts_select_member ON evidence_artifacts
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS assessments_select_member ON assessments;
CREATE POLICY assessments_select_member ON assessments
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS assessment_editors_select_member ON assessment_editors;
CREATE POLICY assessment_editors_select_member ON assessment_editors
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM assessments a
      WHERE a.id = assessment_editors.assessment_id
        AND is_org_member(a.organization_id)
    )
  );

DROP POLICY IF EXISTS assessment_asset_snapshots_select_member ON assessment_asset_snapshots;
CREATE POLICY assessment_asset_snapshots_select_member ON assessment_asset_snapshots
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS control_assessments_select_member ON control_assessments;
CREATE POLICY control_assessments_select_member ON control_assessments
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS control_assessment_evidence_select_member ON control_assessment_evidence;
CREATE POLICY control_assessment_evidence_select_member ON control_assessment_evidence
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM control_assessments ca
      WHERE ca.id = control_assessment_evidence.control_assessment_id
        AND is_org_member(ca.organization_id)
    )
  );

DROP POLICY IF EXISTS assessment_domain_results_select_member ON assessment_domain_results;
CREATE POLICY assessment_domain_results_select_member ON assessment_domain_results
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM assessments a
      WHERE a.id = assessment_domain_results.assessment_id
        AND is_org_member(a.organization_id)
    )
  );

DROP POLICY IF EXISTS poam_items_select_member ON poam_items;
CREATE POLICY poam_items_select_member ON poam_items
  FOR SELECT USING (is_org_member(organization_id));

DROP POLICY IF EXISTS audit_logs_select_member ON audit_logs;
CREATE POLICY audit_logs_select_member ON audit_logs
  FOR SELECT USING (organization_id IS NOT NULL AND is_org_member(organization_id));

-- Read-only SELECT policies for CCF reference catalog
DROP POLICY IF EXISTS frameworks_select_all ON frameworks;
CREATE POLICY frameworks_select_all ON frameworks
  FOR SELECT USING (true);

DROP POLICY IF EXISTS framework_domains_select_all ON framework_domains;
CREATE POLICY framework_domains_select_all ON framework_domains
  FOR SELECT USING (true);

DROP POLICY IF EXISTS framework_requirements_select_all ON framework_requirements;
CREATE POLICY framework_requirements_select_all ON framework_requirements
  FOR SELECT USING (true);

DROP POLICY IF EXISTS controls_select_all ON controls;
CREATE POLICY controls_select_all ON controls
  FOR SELECT USING (true);

DROP POLICY IF EXISTS control_framework_mappings_select_all ON control_framework_mappings;
CREATE POLICY control_framework_mappings_select_all ON control_framework_mappings
  FOR SELECT USING (true);
