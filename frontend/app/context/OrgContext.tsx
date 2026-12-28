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

  const applyOrgsList = useCallback((list: Organization[]) => {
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
  }, []);

  const refreshOrgs = useCallback(async (): Promise<Organization[]> => {
    const res = await orgApi.list();
    const list = Array.isArray(res.organizations) ? res.organizations : [];
    applyOrgsList(list);
    return list;
  }, [applyOrgsList]);

  const fetchSession = useCallback(async (): Promise<{
    user: AuthUser | null;
    orgs: Organization[];
  }> => {
    let meRes: { success: boolean; user: AuthUser };
    try {
      meRes = await authApi.me();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const refreshed = await refreshAuthCookies();
        if (!refreshed) return { user: null, orgs: [] };
        meRes = await authApi.me();
      } else {
        throw err;
      }
    }

    const currentUser = meRes.user ?? null;
    if (!currentUser) return { user: null, orgs: [] };

    try {
      const res = await orgApi.list();
      return {
        user: currentUser,
        orgs: Array.isArray(res.organizations) ? res.organizations : [],
      };
    } catch {
      return { user: currentUser, orgs: [] };
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const { user: currentUser, orgs: list } = await fetchSession();
      setUser(currentUser);
      if (currentUser && list.length > 0) {
        applyOrgsList(list);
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
  }, [fetchSession, applyOrgsList]);

  useEffect(() => {
    let cancelled = false;
    fetchSession()
      .then(({ user: currentUser, orgs: list }) => {
        if (cancelled) return;
        setUser(currentUser);
        if (currentUser && list.length > 0) {
          applyOrgsList(list);
        } else {
          setOrgs([]);
          setActiveOrgIdState(null);
          writeStoredOrgId(null);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
        setOrgs([]);
        setActiveOrgIdState(null);
        writeStoredOrgId(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchSession, applyOrgsList]);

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
