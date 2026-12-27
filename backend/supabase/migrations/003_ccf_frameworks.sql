-- Assetra M1 Migration 003: Common Control Framework (CCF) & Pluggable Standards

CREATE TABLE IF NOT EXISTS frameworks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS framework_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  framework_id UUID NOT NULL REFERENCES frameworks(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (framework_id, code)
);

CREATE TABLE IF NOT EXISTS framework_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id UUID NOT NULL REFERENCES framework_domains(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  UNIQUE (domain_id, code)
);

CREATE TABLE IF NOT EXISTS controls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  plain_question TEXT NOT NULL,
  audience_tag TEXT NOT NULL CHECK (audience_tag IN ('technical', 'governance', 'business')),
  applicable_asset_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  scoping_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  rubric_json JSONB NOT NULL,
  weight NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  default_target_maturity NUMERIC(3,2) NOT NULL DEFAULT 3.00
);

CREATE TABLE IF NOT EXISTS control_framework_mappings (
  control_id UUID NOT NULL REFERENCES controls(id) ON DELETE CASCADE,
  requirement_id UUID NOT NULL REFERENCES framework_requirements(id) ON DELETE CASCADE,
  PRIMARY KEY (control_id, requirement_id)
);

CREATE INDEX IF NOT EXISTS idx_framework_domains_framework_id
  ON framework_domains(framework_id);

CREATE INDEX IF NOT EXISTS idx_framework_requirements_domain_id
  ON framework_requirements(domain_id);

CREATE INDEX IF NOT EXISTS idx_control_framework_mappings_requirement_id
  ON control_framework_mappings(requirement_id);
