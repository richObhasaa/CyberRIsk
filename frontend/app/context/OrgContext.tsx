"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ApiError,
  authApi,
  orgApi,
  refreshAuthCookies,
  type AuthUser,
  type OrgRole,
  type Organization,
} from "../lib/apiClient";

const ACTIVE_ORG_STORAGE_KEY = "assetra_active_org_id";

interface OrgContextValue {
  user: AuthUser | null;
  orgs: Organization[];
  activeOrg: Organization | null;
  role: OrgRole | null;
  loading: boolean;
  setActiveOrgId: (orgId: string) => void;
  refreshSession: () => Promise<AuthUser | null>;
  refreshOrgs: () => Promise<Organization[]>;
}

const OrgContext = createContext<OrgContextValue>({
  user: null,
  orgs: [],
  activeOrg: null,
  role: null,
  loading: true,
  setActiveOrgId: () => {},
  refreshSession: async () => null,
  refreshOrgs: async () => [],
});

function readStoredOrgId(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredOrgId(orgId: string | null) {
  try {
    if (orgId) {
      window.sessionStorage.setItem(ACTIVE_ORG_STORAGE_KEY, orgId);
    } else {
      window.sessionStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (e.g. restricted browsing contexts)
  }
}

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const setActiveOrgId = useCallback((orgId: string) => {
    setActiveOrgIdState(orgId);
    writeStoredOrgId(orgId);
  }, []);

  const refreshOrgs = useCallback(async (): Promise<Organization[]> => {
    const res = await orgApi.list();
    const list = Array.isArray(res.organizations) ? res.organizations : [];
    setOrgs(list);

    setActiveOrgIdState((current) => {
      const candidate = current || readStoredOrgId();
      const matched = candidate
        ? list.find((o) => o.id === candidate)
        : undefined;
      const nextId = matched?.id ?? list[0]?.id ?? null;
      writeStoredOrgId(nextId);
      return nextId;
    });

    return list;
  }, []);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    try {
      let meRes: { success: boolean; user: AuthUser };
      try {
        meRes = await authApi.me();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const refreshed = await refreshAuthCookies();
          if (!refreshed) {
            setUser(null);
            setOrgs([]);
            setActiveOrgIdState(null);
            writeStoredOrgId(null);
            return null;
          }
          meRes = await authApi.me();
        } else {
          throw err;
        }
      }

      const currentUser = meRes.user ?? null;
      setUser(currentUser);

      if (currentUser) {
        try {
          await refreshOrgs();
        } catch {
          setOrgs([]);
          setActiveOrgIdState(null);
          writeStoredOrgId(null);
        }
      } else {
        setOrgs([]);
        setActiveOrgIdState(null);
        writeStoredOrgId(null);
      }

      return currentUser;
    } catch {
      setUser(null);
      setOrgs([]);
      setActiveOrgIdState(null);
      writeStoredOrgId(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [refreshOrgs]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const activeOrg = useMemo(() => {
    if (orgs.length === 0) return null;
    return orgs.find((o) => o.id === activeOrgId) ?? orgs[0] ?? null;
  }, [orgs, activeOrgId]);

  const role = activeOrg?.role ?? null;

  const value = useMemo<OrgContextValue>(
    () => ({
      user,
      orgs,
      activeOrg,
      role,
      loading,
      setActiveOrgId,
      refreshSession,
      refreshOrgs,
    }),
    [user, orgs, activeOrg, role, loading, setActiveOrgId, refreshSession, refreshOrgs]
  );

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrg() {
  return useContext(OrgContext);
}
