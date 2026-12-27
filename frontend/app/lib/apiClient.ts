"use client";

export type OrgRole = "org_admin" | "security_lead" | "contributor" | "auditor";
export type AudienceTag = "technical" | "governance" | "business";

export interface AuthUser {
  id: string;
  email: string;
  full_name?: string | null;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  business_sector: string | null;
  employee_range: string | null;
  role: OrgRole;
  audience_tag?: AudienceTag | null;
  created_at: string;
}

export interface OrgMember {
  id: string;
  user_id: string;
  role: OrgRole;
  audience_tag: AudienceTag | null;
  created_at: string;
  full_name?: string | null;
  email?: string | null;
}

export interface OrgInvite {
  id: string;
  email: string;
  role: OrgRole;
  audience_tag: AudienceTag | null;
  expires_at: string;
  created_at?: string;
  inviteUrl?: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type ApiFetchInit = RequestInit & {
  skipAuthRefresh?: boolean;
};

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Deduplicated silent cookie refresh.
 * Multiple concurrent 401s share a single POST /api/v1/auth/refresh request.
 */
export async function refreshAuthCookies(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch("/api/v1/auth/refresh", {
          method: "POST",
          credentials: "include",
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

function redirectToAuthPreservingNext() {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current.startsWith("/auth")) return;
  window.location.href = `/auth?next=${encodeURIComponent(current)}`;
}

export function safeNextPath(
  raw: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  if (raw.includes("\\") || /[\x00-\x1f\x7f]/.test(raw)) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw, "https://assetra.invalid");
  } catch {
    return fallback;
  }
  if (parsed.origin !== "https://assetra.invalid") return fallback;
  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (!normalized.startsWith("/") || normalized.startsWith("//")) {
    return fallback;
  }
  if (normalized.startsWith("/auth") || normalized.startsWith("/logout")) {
    return fallback;
  }
  return normalized;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  const errField = payload?.error;
  const errObj =
    errField && typeof errField === "object"
      ? (errField as Record<string, unknown>)
      : null;

  const code =
    (typeof errObj?.code === "string" && errObj.code) ||
    (typeof payload?.code === "string" && payload.code) ||
    `HTTP_${res.status}`;

  const message =
    (typeof errField === "string" && errField) ||
    (typeof errObj?.message === "string" && errObj.message) ||
    (typeof payload?.message === "string" && payload.message) ||
    res.statusText ||
    "Request failed";

  const details = errObj ? errObj.details : payload?.details;

  return new ApiError(res.status, code, message, details);
}

function buildHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (
    !isFormData &&
    typeof init?.body === "string" &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

export async function apiFetch<T>(
  path: string,
  init?: ApiFetchInit
): Promise<T> {
  const { skipAuthRefresh, ...fetchInit } = init ?? {};
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `/api/v1${normalizedPath}`;
  const isAuthEndpoint = normalizedPath.startsWith("/auth/");

  const requestInit: RequestInit = {
    ...fetchInit,
    credentials: "include",
    headers: buildHeaders(fetchInit),
  };

  let res = await fetch(url, requestInit);

  if (res.status === 401 && !skipAuthRefresh && !isAuthEndpoint) {
    const refreshed = await refreshAuthCookies();
    if (refreshed) {
      res = await fetch(url, requestInit);
    } else {
      const apiErr = await parseErrorResponse(res);
      redirectToAuthPreservingNext();
      throw apiErr;
    }
  }

  if (!res.ok) {
    const apiErr = await parseErrorResponse(res);
    if (res.status === 401 && !skipAuthRefresh && !isAuthEndpoint) {
      redirectToAuthPreservingNext();
    }
    throw apiErr;
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export const authApi = {
  register: (payload: {
    email: string;
    password: string;
    full_name?: string;
  }) =>
    apiFetch<{
      success: boolean;
      user: AuthUser;
      needsEmailConfirmation: boolean;
    }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
    }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ success: boolean; user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
    }),

  refresh: () =>
    apiFetch<{ success: boolean; user: AuthUser }>("/auth/refresh", {
      method: "POST",
      skipAuthRefresh: true,
    }),

  logout: () =>
    apiFetch<{ success: boolean }>("/auth/logout", {
      method: "POST",
      skipAuthRefresh: true,
    }),

  me: () =>
    apiFetch<{ success: boolean; user: AuthUser }>("/auth/me", {
      method: "GET",
      skipAuthRefresh: true,
    }),

  forgotPassword: (payload: { email: string }) =>
    apiFetch<{ success: boolean; message?: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
    }),

  resetPassword: (payload: {
    access_token?: string;
    token_hash?: string;
    password: string;
  }) =>
    apiFetch<{ success: boolean; message?: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
    }),

  changePassword: (payload: {
    current_password: string;
    new_password: string;
  }) =>
    apiFetch<{ success: boolean; message?: string }>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resendConfirmation: (payload: { email: string }) =>
    apiFetch<{ success: boolean; message?: string }>(
      "/auth/resend-confirmation",
      {
        method: "POST",
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      }
    ),
};

export type AssetType =
  | "web_app"
  | "api"
  | "server"
  | "database"
  | "network"
  | "endpoint"
  | "saas";

export type AssetEnvironment = "prod" | "staging" | "dev";
export type AssetStatus = "active" | "retired";
export type CiaLevel = "low" | "medium" | "high";
export type ScanProfile = "passive_only" | "passive_plus_ports";
export type FindingSeverity = "low" | "medium" | "high" | "critical";

export interface OrgDomain {
  id: string;
  organization_id?: string;
  domain: string;
  verification_token: string;
  verified_at: string | null;
  verified_by: string | null;
  created_at: string;
}

export interface DiffableFinding {
  findingType: string;
  controlCode: string;
  severity: FindingSeverity;
  title: string;
}

export interface ScanDiffResult {
  diffFromScanId: string | null;
  scoreDelta: number;
  newFindings: DiffableFinding[];
  resolvedFindings: DiffableFinding[];
  unchangedCount: number;
}

export interface AssetScanSummary {
  id: string;
  score: number;
  scan_profile: ScanProfile;
  scanned_at: string;
  summary_counts_json: Partial<Record<FindingSeverity, number>> | null;
  diff_json: ScanDiffResult | null;
}

export interface AssetScan {
  id: string;
  organization_id: string;
  asset_id: string | null;
  scan_profile: ScanProfile;
  target_url: string;
  resolved_ip: string | null;
  score: number;
  summary_counts_json: Partial<Record<FindingSeverity, number>> | null;
  observations_json?: Record<string, unknown> | null;
  diff_from_scan_id?: string | null;
  diff_json?: ScanDiffResult | null;
  triggered_by?: string;
  scanned_at: string;
}

export interface ScanFinding {
  id: string;
  scan_id: string;
  organization_id: string;
  asset_id: string | null;
  control_code: string;
  finding_type: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  remediation_hint: string;
  evidence_detail_json?: Record<string, unknown> | null;
  status: "open" | "resolved";
}

export interface OrgAsset {
  id: string;
  organization_id: string;
  name: string;
  asset_type: AssetType;
  url: string | null;
  hostname: string | null;
  owner: string | null;
  location: string | null;
  environment: AssetEnvironment;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
  cia_impact_score: number;
  status: AssetStatus;
  created_at: string;
  updated_at: string;
  domain_verified?: boolean;
  latest_scan?: AssetScanSummary | null;
}

export interface CreateAssetPayload {
  name: string;
  asset_type: AssetType;
  url?: string;
  hostname?: string;
  owner?: string;
  location?: string;
  environment?: AssetEnvironment;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
}

export interface UpdateAssetPayload {
  name?: string;
  asset_type?: AssetType;
  url?: string | null;
  hostname?: string | null;
  owner?: string | null;
  location?: string | null;
  environment?: AssetEnvironment;
  confidentiality?: CiaLevel;
  integrity?: CiaLevel;
  availability?: CiaLevel;
}

export interface AttachAssetPayload {
  name: string;
  asset_type?: AssetType;
  owner?: string;
  location?: string;
  environment?: AssetEnvironment;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
}

export const domainApi = {
  list: (orgId: string) =>
    apiFetch<{ success: boolean; domains: OrgDomain[] }>(
      `/orgs/${encodeURIComponent(orgId)}/domains`,
      { method: "GET" }
    ),

  register: (orgId: string, payload: { domain: string }) =>
    apiFetch<{ success: boolean; domain: OrgDomain }>(
      `/orgs/${encodeURIComponent(orgId)}/domains`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  verify: (orgId: string, domainId: string) =>
    apiFetch<{
      success: boolean;
      verified: boolean;
      domain?: OrgDomain;
      expectedRecord?: string;
      message?: string;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/domains/${encodeURIComponent(domainId)}/verify`,
      { method: "POST" }
    ),
};

export const assetApi = {
  list: (orgId: string, status?: AssetStatus) => {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return apiFetch<{ success: boolean; assets: OrgAsset[] }>(
      `/orgs/${encodeURIComponent(orgId)}/assets${query}`,
      { method: "GET" }
    );
  },

  create: (orgId: string, payload: CreateAssetPayload) =>
    apiFetch<{ success: boolean; asset: OrgAsset }>(
      `/orgs/${encodeURIComponent(orgId)}/assets`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  update: (orgId: string, assetId: string, payload: UpdateAssetPayload) =>
    apiFetch<{ success: boolean; asset: OrgAsset }>(
      `/orgs/${encodeURIComponent(orgId)}/assets/${encodeURIComponent(assetId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  retire: (orgId: string, assetId: string) =>
    apiFetch<{ success: boolean; asset: OrgAsset }>(
      `/orgs/${encodeURIComponent(orgId)}/assets/${encodeURIComponent(assetId)}/retire`,
      { method: "POST" }
    ),

  listScans: (orgId: string, assetId: string) =>
    apiFetch<{ success: boolean; scans: AssetScan[] }>(
      `/orgs/${encodeURIComponent(orgId)}/assets/${encodeURIComponent(assetId)}/scans`,
      { method: "GET" }
    ),

  runScan: (orgId: string, assetId: string) =>
    apiFetch<{
      success: boolean;
      domainVerified: boolean;
      scan: AssetScan;
      findings: ScanFinding[];
      diff: ScanDiffResult;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assets/${encodeURIComponent(assetId)}/scan`,
      { method: "POST" }
    ),
};

export const scannerApi = {
  quickScan: (payload: { url: string; organization_id: string }) =>
    apiFetch<{
      success: boolean;
      scan: AssetScan;
      findings: ScanFinding[];
    }>("/scanner/quick-scan", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getScan: (scanId: string) =>
    apiFetch<{
      success: boolean;
      scan: AssetScan;
      findings: ScanFinding[];
    }>(`/scanner/scans/${encodeURIComponent(scanId)}`, {
      method: "GET",
    }),

  attachAsset: (scanId: string, payload: AttachAssetPayload) =>
    apiFetch<{
      success: boolean;
      asset: OrgAsset;
      scan: AssetScan;
    }>(`/scanner/scans/${encodeURIComponent(scanId)}/attach-asset`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export interface AuditLogEntry {
  id: string;
  organization_id: string | null;
  actor_user_id: string;
  actor_name: string | null;
  actor_email: string | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before_json: unknown;
  after_json: unknown;
  ip_address: string | null;
  created_at: string;
}

export const orgApi = {
  list: () =>
    apiFetch<{ success: boolean; organizations: Organization[] }>("/orgs", {
      method: "GET",
    }),

  create: (payload: {
    name: string;
    business_sector?: string;
    employee_range?: string;
  }) =>
    apiFetch<{ success: boolean; organization: Organization }>("/orgs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listMembers: (orgId: string) =>
    apiFetch<{
      success: boolean;
      members: OrgMember[];
      pendingInvites?: OrgInvite[];
    }>(`/orgs/${encodeURIComponent(orgId)}/members`, {
      method: "GET",
    }),

  createInvite: (
    orgId: string,
    payload: { email: string; role: OrgRole; audience_tag?: AudienceTag | null }
  ) =>
    apiFetch<{ success: boolean; invite: OrgInvite }>(
      `/orgs/${encodeURIComponent(orgId)}/invites`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  acceptInvite: (token: string) =>
    apiFetch<{
      success: boolean;
      membership: {
        organization_id: string;
        role: OrgRole;
        audience_tag: AudienceTag | null;
      };
    }>(`/invites/${encodeURIComponent(token)}/accept`, {
      method: "POST",
    }),

  updateMember: (
    orgId: string,
    memberId: string,
    payload: { role?: OrgRole; audience_tag?: AudienceTag | null }
  ) =>
    apiFetch<{ success: boolean; member: OrgMember }>(
      `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(memberId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  removeMember: (orgId: string, memberId: string) =>
    apiFetch<{ success: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(memberId)}`,
      {
        method: "DELETE",
      }
    ),

  cancelInvite: (orgId: string, inviteId: string) =>
    apiFetch<{ success: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(inviteId)}`,
      {
        method: "DELETE",
      }
    ),

  listAuditLogs: (
    orgId: string,
    params?: {
      limit?: number;
      offset?: number;
      action?: string;
      entity_type?: string;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set("limit", String(params.limit));
    if (params?.offset !== undefined)
      query.set("offset", String(params.offset));
    if (params?.action) query.set("action", params.action);
    if (params?.entity_type) query.set("entity_type", params.entity_type);
    const qs = query.toString();
    return apiFetch<{
      success: boolean;
      logs: AuditLogEntry[];
      total: number;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/audit-logs${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },
};

/* =====================================================
   M3 — Evidence Vault, Frameworks, Assessments, Auditor
===================================================== */

export type EvidenceDocType =
  | "policy"
  | "screenshot"
  | "log"
  | "report"
  | "config_export";

export type AuditorStatus = "pending" | "verified" | "rejected";

export interface EvidenceArtifact {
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
  linked_control_count?: number;
  is_expired?: boolean;
}

export interface EvidenceDownloadResponse {
  success: boolean;
  downloadUrl: string;
  expiresInSeconds: number;
  filename: string;
}

export interface VerifyEvidencePayload {
  auditor_status: "verified" | "rejected";
  auditor_note?: string;
}

export const evidenceApi = {
  list: (orgId: string) =>
    apiFetch<{ success: boolean; evidence: EvidenceArtifact[] }>(
      `/orgs/${encodeURIComponent(orgId)}/evidence`,
      { method: "GET" }
    ),

  upload: (orgId: string, formData: FormData) =>
    apiFetch<{ success: boolean; evidence: EvidenceArtifact }>(
      `/orgs/${encodeURIComponent(orgId)}/evidence`,
      {
        method: "POST",
        body: formData,
      }
    ),

  download: (orgId: string, evidenceId: string) =>
    apiFetch<EvidenceDownloadResponse>(
      `/orgs/${encodeURIComponent(orgId)}/evidence/${encodeURIComponent(evidenceId)}/download`,
      { method: "GET" }
    ),

  verify: (
    orgId: string,
    evidenceId: string,
    payload: VerifyEvidencePayload
  ) =>
    apiFetch<{ success: boolean; evidence: EvidenceArtifact }>(
      `/orgs/${encodeURIComponent(orgId)}/evidence/${encodeURIComponent(evidenceId)}/verify`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  remove: (orgId: string, evidenceId: string) =>
    apiFetch<{ success: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/evidence/${encodeURIComponent(evidenceId)}`,
      { method: "DELETE" }
    ),
};

export interface Framework {
  id: string;
  code: string;
  name: string;
  version: string;
  is_active: boolean;
}

export interface FrameworkDomain {
  id: string;
  framework_id: string;
  code: string;
  name: string;
  sort_order: number;
}

export interface FrameworkRequirement {
  id: string;
  code: string;
  title: string;
  description: string | null;
  domain_id: string;
  domain_code: string;
}

export const frameworkApi = {
  list: () =>
    apiFetch<{ success: boolean; frameworks: Framework[] }>("/frameworks", {
      method: "GET",
    }),
};

export type AssessmentStatus =
  | "draft"
  | "submitted"
  | "revision_required"
  | "finalized";

export type VerificationFlag =
  | "UNVERIFIED_CLAIM"
  | "EVIDENCE_CONFLICT"
  | "STALE_EVIDENCE";

export type RiskTier = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type AuditorReviewStatus =
  | "pending"
  | "approved"
  | "revision_required";

export interface AssessmentSummary {
  id: string;
  organization_id: string;
  framework_id?: string;
  framework_code?: string | null;
  title: string;
  status: AssessmentStatus;
  period_start: string;
  period_end: string;
  target_maturity_default: number;
  scoping_answers_json?: Record<string, boolean> | null;
  overall_maturity: number | null;
  overall_residual_risk: number | null;
  overall_risk_tier: RiskTier | null;
  auditor_summary?: string | null;
  executive_summary?: string | null;
  carried_from_assessment_id?: string | null;
  submitted_at?: string | null;
  submitted_by?: string | null;
  finalized_at?: string | null;
  finalized_by?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface AssessmentDomainResult {
  id?: string;
  assessment_id?: string;
  domain_id: string;
  domain_code: string;
  domain_name?: string;
  sort_order?: number;
  avg_claimed_maturity: number | null;
  avg_effective_maturity: number | null;
  avg_target_maturity: number | null;
  maturity_gap: number | null;
  avg_residual_risk: number | null;
  open_conflicts_count: number;
  unverified_count: number;
}

export interface AssessmentAssetSnapshot {
  id?: string;
  assessment_id?: string;
  asset_id: string;
  asset_name?: string;
  name?: string;
  asset_type: AssetType;
  url?: string | null;
  environment?: AssetEnvironment | null;
  confidentiality?: CiaLevel | null;
  integrity?: CiaLevel | null;
  availability?: CiaLevel | null;
  cia_impact_score: number;
  is_high_cia?: boolean;
  latest_scan_id?: string | null;
  latest_scan_score?: number | null;
  latest_scan_at?: string | null;
  open_findings_count?: number;
}

export interface LinkedControlEvidence {
  id: string;
  title: string;
  doc_type: EvidenceDocType;
  original_filename: string;
  sha256_hash: string;
  evidence_date: string;
  expires_at: string;
  auditor_status: AuditorStatus;
  auditor_note: string | null;
  uploaded_by?: string;
  is_expired?: boolean;
}

export interface ControlAssessmentRecord {
  id: string;
  assessment_id: string;
  organization_id: string;
  control_id: string;
  is_applicable: boolean;
  na_justification: string | null;
  target_maturity: number;
  claimed_maturity: number | null;
  effective_maturity: number | null;
  inherent_impact: number | null;
  inherent_likelihood: number | null;
  inherent_score: number | null;
  residual_score: number | null;
  risk_tier?: RiskTier | null;
  flags_json: VerificationFlag[];
  contributor_note: string | null;
  assigned_to: string | null;
  last_edited_by?: string | null;
  auditor_review_status: AuditorReviewStatus;
  auditor_comment: string | null;
  auditor_override_maturity: number | null;
  auditor_override_reason: string | null;
  carried_over_unconfirmed: boolean;
  evidence_snapshot_json?: unknown;
  updated_at?: string;
}

export interface AssessmentControlItem {
  id: string;
  control_id?: string;
  code: string;
  title: string;
  plain_question: string;
  audience_tag: AudienceTag;
  applicable_asset_types: string[];
  scoping_tags: string[];
  rubric_json: Record<string, string>;
  weight: number;
  default_target_maturity?: number;
  domain_id?: string | null;
  domain_code: string;
  requirements: FrameworkRequirement[];
  controlAssessment: ControlAssessmentRecord;
  linkedEvidence: LinkedControlEvidence[];
  openScanFindings: ScanFinding[];
  // Optional flattened aliases if backend returns them inline
  is_applicable?: boolean;
  na_justification?: string | null;
  target_maturity?: number;
  claimed_maturity?: number | null;
  effective_maturity?: number | null;
  inherent_impact?: number | null;
  inherent_likelihood?: number | null;
  inherent_score?: number | null;
  residual_score?: number | null;
  flags_json?: VerificationFlag[];
  contributor_note?: string | null;
  assigned_to?: string | null;
  auditor_review_status?: AuditorReviewStatus;
  auditor_comment?: string | null;
  auditor_override_maturity?: number | null;
  auditor_override_reason?: string | null;
}

export interface CreateAssessmentPayload {
  title: string;
  framework_code?: string;
  period_start: string;
  period_end: string;
  target_maturity_default?: number;
  asset_ids?: string[];
  carry_from_assessment_id?: string;
}

export interface ScopingPayload {
  scoping_answers?: Record<string, boolean>;
  asset_ids?: string[];
}

export interface SaveControlPayload {
  is_applicable?: boolean;
  na_justification?: string | null;
  target_maturity?: number;
  claimed_maturity?: number | null;
  inherent_likelihood?: number;
  contributor_note?: string | null;
  assigned_to?: string | null;
  confirm_carried_over?: boolean;
}

export interface ControlReviewInput {
  control_id: string;
  auditor_review_status: "approved" | "revision_required";
  auditor_comment?: string | null;
  auditor_override_maturity?: number | null;
  auditor_override_reason?: string | null;
}

export interface AuditorQueueItem {
  id: string;
  assessment_id?: string;
  organization_id: string;
  organization_name: string;
  title: string;
  status: AssessmentStatus;
  period_start: string;
  period_end: string;
  submitted_at: string | null;
  overall_maturity: number | null;
  overall_risk_tier: RiskTier | null;
  conflicts_count: number;
  unverified_count: number;
  stale_count: number;
}

export interface ExcludedProdAsset {
  id: string;
  name: string;
  asset_type: AssetType;
  url: string | null;
  environment: AssetEnvironment;
  confidentiality: CiaLevel;
  integrity: CiaLevel;
  availability: CiaLevel;
  cia_impact_score: number;
  open_findings_count: number;
  high_or_critical_findings_count: number;
}

export const assessmentApi = {
  list: (orgId: string) =>
    apiFetch<{ success: boolean; assessments: AssessmentSummary[] }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments`,
      { method: "GET" }
    ),

  create: (orgId: string, payload: CreateAssessmentPayload) =>
    apiFetch<{
      success: boolean;
      assessment: AssessmentSummary;
      carryForwardSummary?: CarryForwardSummary;
    }>(`/orgs/${encodeURIComponent(orgId)}/assessments`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  get: (orgId: string, assessmentId: string) =>
    apiFetch<{
      success: boolean;
      assessment: AssessmentSummary;
      domains: AssessmentDomainResult[];
      controls: AssessmentControlItem[];
      assetSnapshots: AssessmentAssetSnapshot[];
      excludedProdAssets?: ExcludedProdAsset[];
      needsFreshEvidence: NeedsFreshEvidenceEntry[];
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}`,
      { method: "GET" }
    ),

  remove: (orgId: string, assessmentId: string) =>
    apiFetch<{ success: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}`,
      { method: "DELETE" }
    ),

  withdraw: (orgId: string, assessmentId: string) =>
    apiFetch<{ success: boolean; assessment: AssessmentSummary }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/withdraw`,
      { method: "POST" }
    ),

  report: (orgId: string, assessmentId: string) =>
    apiFetch<AssessmentReport>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/report`,
      { method: "GET" }
    ),

  updateScoping: (
    orgId: string,
    assessmentId: string,
    payload: ScopingPayload
  ) =>
    apiFetch<{ success: boolean; assessment: AssessmentSummary }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/scoping`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  saveControl: (
    orgId: string,
    assessmentId: string,
    controlId: string,
    payload: SaveControlPayload
  ) =>
    apiFetch<{
      success: boolean;
      controlAssessment: ControlAssessmentRecord;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/controls/${encodeURIComponent(controlId)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      }
    ),

  linkEvidence: (
    orgId: string,
    assessmentId: string,
    controlId: string,
    evidenceId: string
  ) =>
    apiFetch<{
      success: boolean;
      controlAssessment: ControlAssessmentRecord;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/controls/${encodeURIComponent(controlId)}/evidence`,
      {
        method: "POST",
        body: JSON.stringify({ evidence_id: evidenceId }),
      }
    ),

  unlinkEvidence: (
    orgId: string,
    assessmentId: string,
    controlId: string,
    evidenceId: string
  ) =>
    apiFetch<{
      success: boolean;
      controlAssessment: ControlAssessmentRecord;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/controls/${encodeURIComponent(controlId)}/evidence/${encodeURIComponent(evidenceId)}`,
      { method: "DELETE" }
    ),

  submit: (orgId: string, assessmentId: string) =>
    apiFetch<{
      success: boolean;
      assessment: AssessmentSummary;
      dropped_assets: Array<{ id: string; name: string }>;
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/submit`,
      { method: "POST" }
    ),

  review: (
    orgId: string,
    assessmentId: string,
    payload: {
      control_reviews: ControlReviewInput[];
      request_revision?: boolean;
    }
  ) =>
    apiFetch<{ success: boolean; assessment: AssessmentSummary }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/review`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  finalize: (
    orgId: string,
    assessmentId: string,
    payload: { auditor_summary: string }
  ) =>
    apiFetch<{
      success: boolean;
      assessment: AssessmentSummary;
      domains: AssessmentDomainResult[];
    }>(
      `/orgs/${encodeURIComponent(orgId)}/assessments/${encodeURIComponent(assessmentId)}/finalize`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
};

export const auditorApi = {
  queue: () =>
    apiFetch<{ success: boolean; queue: AuditorQueueItem[] }>(
      "/auditor/queue",
      { method: "GET" }
    ),
};

/* =====================================================
   M4 - Carry-forward, Gap Report, POA&M, Dashboard
===================================================== */

export interface RenewalControlRef {
  id: string;
  code: string;
  title: string;
}

export interface RenewalEntry {
  evidence_id: string;
  title: string;
  expires_at: string;
  controls: RenewalControlRef[];
}

export interface NeedsFreshEvidenceEntry extends RenewalEntry {
  reason: "expired" | "rejected";
}

export interface CarryForwardSummary {
  clonedControls: number;
  skippedRetiredAssets: number;
  unconfirmedControls: number;
  expiredEvidenceSkipped: RenewalEntry[];
  rejectedEvidenceSkipped: RenewalEntry[];
}

export type PoamStatus =
  | "open"
  | "in_progress"
  | "pending_reverify"
  | "remediated"
  | "accepted_risk";

export type PoamPriority = "critical" | "high" | "medium" | "low";

export interface PoamItem {
  id: string;
  organization_id: string;
  assessment_id: string;
  control_assessment_id: string | null;
  scan_finding_id: string | null;
  asset_id: string | null;
  title: string;
  description: string;
  priority: PoamPriority;
  owner_user_id: string | null;
  due_date: string | null;
  status: PoamStatus;
  acceptance_reason: string | null;
  accepted_by: string | null;
  reverified_scan_id: string | null;
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  scan_backed: boolean;
  control: { id: string; code: string; title: string } | null;
  asset: { id: string; name: string } | null;
  finding: {
    id: string;
    finding_type: string;
    severity: FindingSeverity;
  } | null;
}

export interface PoamListFilters {
  status?: PoamStatus;
  priority?: PoamPriority;
  owner_user_id?: string;
  assessment_id?: string;
}

export interface UpdatePoamPayload {
  owner_user_id?: string | null;
  due_date?: string | null;
  status?: PoamStatus;
  acceptance_reason?: string;
  resolution_note?: string;
}

export interface PoamReverifyResult {
  success: boolean;
  verified: boolean;
  inconclusive: boolean;
  message: string;
  remainingFinding: {
    id: string;
    finding_type: string;
    severity: FindingSeverity;
    title: string;
  } | null;
  scan: {
    id: string;
    scanned_at: string;
    scan_profile: ScanProfile;
    score: number;
  } | null;
  item: PoamItem;
}

export const poamApi = {
  list: (orgId: string, filters?: PoamListFilters) => {
    const params = new URLSearchParams();
    if (filters) {
      for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, value);
      }
    }
    const query = params.toString();
    return apiFetch<{ success: boolean; items: PoamItem[] }>(
      `/orgs/${encodeURIComponent(orgId)}/poam${query ? `?${query}` : ""}`,
      { method: "GET" }
    );
  },

  update: (orgId: string, poamId: string, payload: UpdatePoamPayload) =>
    apiFetch<{ success: boolean; item: PoamItem }>(
      `/orgs/${encodeURIComponent(orgId)}/poam/${encodeURIComponent(poamId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),

  reverify: (orgId: string, poamId: string) =>
    apiFetch<PoamReverifyResult>(
      `/orgs/${encodeURIComponent(orgId)}/poam/${encodeURIComponent(poamId)}/reverify`,
      { method: "POST" }
    ),

  generate: (orgId: string, assessmentId: string) =>
    apiFetch<{
      success: boolean;
      createdCount: number;
      skippedDuplicates: number;
      alreadyGenerated: boolean;
    }>(`/orgs/${encodeURIComponent(orgId)}/poam/generate`, {
      method: "POST",
      body: JSON.stringify({ assessment_id: assessmentId }),
    }),
};

export interface ReportAssetSnapshot {
  id: string;
  source_asset_id: string | null;
  name: string;
  asset_type: AssetType;
  url: string | null;
  environment: AssetEnvironment | null;
  confidentiality: CiaLevel | null;
  integrity: CiaLevel | null;
  availability: CiaLevel | null;
  cia_impact_score: number;
  is_high_cia: boolean;
  latest_scan_id: string | null;
  latest_scan_score: number | null;
  latest_scan_at: string | null;
  snapshotted_at: string;
  open_findings_count: number;
}

export interface ReportFinding {
  id: string;
  scan_id: string;
  asset_id: string | null;
  control_code: string;
  finding_type: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  remediation_hint: string;
  evidence_detail_json?: Record<string, unknown> | null;
  status: "open" | "resolved";
  asset_name: string | null;
}

export interface ReportConflictRow {
  control_id: string;
  control_code: string;
  control_title: string;
  domain_code: string;
  has_conflict: boolean;
  has_override: boolean;
  flags: VerificationFlag[];
  claimed_maturity: number | null;
  effective_maturity: number | null;
  auditor_override_maturity: number | null;
  auditor_override_reason: string | null;
  auditor_review_status: AuditorReviewStatus;
  auditor_comment: string | null;
}

export interface ReportReviewSummary {
  totalControls: number;
  reviewedControls: number;
  approvedControls: number;
  overriddenControls: number;
  notApplicableControls: number;
}

export interface AssessmentReport {
  success: boolean;
  assessment: AssessmentSummary;
  domains: AssessmentDomainResult[];
  assetSnapshots: ReportAssetSnapshot[];
  openFindings: ReportFinding[];
  conflictsAndOverrides: ReportConflictRow[];
  reviewSummary?: ReportReviewSummary;
  executiveSummary: string;
  frozen: { findings: boolean; executiveSummary: boolean };
  poamItems: PoamItem[];
  trackedInEarlierAudits: PoamItem[];
  poamItemsLive: boolean;
  poamGenerationMissing: boolean;
}

export interface DashboardRecentScan {
  id: string;
  asset_id: string | null;
  score: number;
  scan_profile: ScanProfile;
  scanned_at: string;
  asset_name: string | null;
}

export interface OrgDashboard {
  success: boolean;
  assets: { active: number };
  scans: {
    assetsWithScan: number;
    latestAverageScore: number | null;
    recent: DashboardRecentScan[];
  };
  assessments: { active: number; finalized: number };
  pendingAuditorReviews: number;
  poam: {
    openByPriority: Record<PoamPriority, number>;
    overdue: number;
  };
}

export const dashboardApi = {
  get: (orgId: string) =>
    apiFetch<OrgDashboard>(`/orgs/${encodeURIComponent(orgId)}/dashboard`, {
      method: "GET",
    }),
};
