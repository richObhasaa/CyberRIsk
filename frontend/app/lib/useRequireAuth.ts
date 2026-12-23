"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useOrg } from "../context/OrgContext";

export function useRequireAuth() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading } = useOrg();

  useEffect(() => {
    if (loading) return;

    const isAuthPage = pathname.startsWith("/auth");

    if (!user && !isAuthPage) {
      const search = typeof window !== "undefined" ? window.location.search : "";
      const next = encodeURIComponent(`${pathname}${search}`);
      router.replace(`/auth?next=${next}`);
      return;
    }

    if (user && isAuthPage) {
      router.replace("/dashboard");
    }
  }, [loading, user, pathname, router]);

  return { loading: loading || (!user && !pathname.startsWith("/auth")), user };
}
