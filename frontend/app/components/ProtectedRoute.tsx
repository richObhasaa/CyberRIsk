"use client";

import { useRequireAuth } from "../lib/useRequireAuth";

export default function ProtectedRoute({
  children,
}: {
  children: React.ReactNode;
}) {
  const { loading } = useRequireAuth();

  if (loading) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-[#020403] text-gray-400">
        <div className="flex flex-col items-center gap-3">
          <div className="h-6 w-6 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
          <p className="text-xs tracking-wide">Verifying session...</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export function ProtectedRouteFunction() {
  const { loading } = useRequireAuth();

  if (loading) return null;

  return true;
}
