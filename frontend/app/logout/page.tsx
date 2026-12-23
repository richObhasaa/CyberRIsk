"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { authApi } from "../lib/apiClient";
import { useOrg } from "../context/OrgContext";

export default function LogoutPage() {
  const router = useRouter();
  const { refreshSession } = useOrg();
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    async function performLogout() {
      try {
        await authApi.logout();
      } catch {
        // Proceed to clear local session state and redirect even if logout fails
      } finally {
        await refreshSession();
        router.replace("/auth");
      }
    }

    void performLogout();
  }, [router, refreshSession]);

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-[#020403] text-gray-300">
      <div className="flex flex-col items-center gap-3">
        <div className="h-6 w-6 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
        <p className="text-sm font-medium">Signing out of Assetra...</p>
      </div>
    </div>
  );
}
