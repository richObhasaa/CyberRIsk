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
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("://")) {
    return fallback;
  }
  if (raw.startsWith("/auth") || raw.startsWith("/logout")) {
    return fallback;
  }
  return raw;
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
};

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
};
