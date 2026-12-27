-- Assetra M1 Migration 002: Domains, Asset Registry & Passive Scan Results

CREATE TABLE IF NOT EXISTS organization_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  verification_token TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  verified_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, domain)
);

CREATE TABLE IF NOT EXISTS organization_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  asset_type TEXT NOT NULL CHECK (asset_type IN ('web_app', 'api', 'server', 'database', 'network', 'endpoint', 'saas')),
  url TEXT,
  hostname TEXT,
  owner TEXT,
  location TEXT,
  environment TEXT NOT NULL DEFAULT 'prod' CHECK (environment IN ('prod', 'staging', 'dev')),
  confidentiality TEXT NOT NULL CHECK (confidentiality IN ('low', 'medium', 'high')),
  integrity TEXT NOT NULL CHECK (integrity IN ('low', 'medium', 'high')),
  availability TEXT NOT NULL CHECK (availability IN ('low', 'medium', 'high')),
  cia_impact_score NUMERIC(3,2) NOT NULL CHECK (cia_impact_score >= 1.00 AND cia_impact_score <= 5.00),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS asset_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id UUID REFERENCES organization_assets(id) ON DELETE SET NULL,
  scan_profile TEXT NOT NULL CHECK (scan_profile IN ('passive_only', 'passive_plus_ports')),
  target_url TEXT NOT NULL,
  resolved_ip TEXT,
  score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
  summary_counts_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  observations_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  diff_from_scan_id UUID REFERENCES asset_scans(id) ON DELETE SET NULL,
  diff_json JSONB,
  triggered_by UUID NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS asset_scan_findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id UUID NOT NULL REFERENCES asset_scans(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_id UUID REFERENCES organization_assets(id) ON DELETE SET NULL,
  control_code TEXT NOT NULL,
  finding_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  remediation_hint TEXT NOT NULL,
  evidence_detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved'))
);

CREATE INDEX IF NOT EXISTS idx_organization_domains_organization_id
  ON organization_domains(organization_id);

CREATE INDEX IF NOT EXISTS idx_organization_assets_organization_id
  ON organization_assets(organization_id);

CREATE INDEX IF NOT EXISTS idx_asset_scans_organization_id
  ON asset_scans(organization_id);

CREATE INDEX IF NOT EXISTS idx_asset_scans_asset_id
  ON asset_scans(asset_id);

CREATE INDEX IF NOT EXISTS idx_asset_scan_findings_scan_id
  ON asset_scan_findings(scan_id);

CREATE INDEX IF NOT EXISTS idx_asset_scan_findings_organization_id
  ON asset_scan_findings(organization_id);

CREATE INDEX IF NOT EXISTS idx_asset_scan_findings_asset_id
  ON asset_scan_findings(asset_id);

CREATE INDEX IF NOT EXISTS idx_asset_scan_findings_control_code
  ON asset_scan_findings(control_code);
