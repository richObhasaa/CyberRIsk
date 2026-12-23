"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useOrg } from "../../context/OrgContext";
import { authApi } from "../../lib/apiClient";
import ResultUI from "./resultUi";
import ProtectedRoute from "@/app/components/ProtectedRoute";

export default function ResultPage() {
  const router = useRouter();
  const { user, refreshSession } = useOrg();
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    const stored = sessionStorage.getItem("auditResult");
    if (stored) {
      setData(JSON.parse(stored));
    }
  }, []);

  if (!data) {
    return (
      <ProtectedRoute>
        <div className="min-h-screen flex items-center justify-center bg-[#020403] text-gray-400 p-10">
          No audit data found.
        </div>
      </ProtectedRoute>
    );
  }

  return (
    <ProtectedRoute>
      <ResultUI
        data={data}
        email={user?.email ?? ""}
        onBack={() => router.push("/check-url")}
        onLogout={async () => {
          await authApi.logout().catch(() => {});
          await refreshSession();
          router.replace("/auth");
        }}
      />
    </ProtectedRoute>
  );
}