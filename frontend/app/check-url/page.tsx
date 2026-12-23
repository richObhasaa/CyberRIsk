"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useOrg } from "../context/OrgContext";
import ProtectedRoute from "../components/ProtectedRoute";
import { useRequireAuth } from "../lib/useRequireAuth";
import ContentSection from "../layouts/ContentSection";
import { TextInput } from "../components/formComponents";
import LoggedInAsBar from "../components/LoggedInAsBar";

export default function Home() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { loading: isLoading } = useRequireAuth();
  const { user } = useOrg();

  const [data, setData] = useState({
    url: "",
  });

  const handleSubmit = async () => {
    if (!data.url) {
      setError("URL is required");
      return;
    }
    try {
      setLoading(true);
      setError("");
      const res = await fetch("/api/url/audit", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: data.url }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || errBody?.error || "Scan failed");
      }
      const result = await res.json();
      sessionStorage.setItem("auditResult", JSON.stringify(result));
      router.push("/check-url/result");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backend error. Check console.");
    } finally {
      setLoading(false);
    }
  };

  if (isLoading) return null;

  return (
    <ProtectedRoute>
      <div className="relative w-full min-h-screen flex flex-col items-center justify-center fade-in">

        <ContentSection
          title="URL Checker"
          subtitle="Check your website security"
          children={
            <>
              <TextInput
                label="Enter your URL Here"
                placeholder="https://example.com"
                value={data.url}
                onChange={(value) => setData({ ...data, url: value })}
                className="min-w-[300px] py-2"
              />
              <button onClick={handleSubmit} disabled={loading} className="mt-5 w-full bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm rounded-xl 
              transition-all duration-300 shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)] mt-3 active:scale-95 disabled:opacity-50">
                {loading ? "Scanning..." : "Run Audit"}
              </button>
            </>
          }
        />

        {error && <p className="text-white mt-5">{error}</p>}

        <div className="hidden md:block absolute pointer-events-none inset-x-0 bottom-0 h-100 bg-gradient-to-t from-[#B19EEF]/50 to-transparent" />
        <div className="hidden md:block absolute pointer-events-none inset-y-0 left-0 w-100 bg-gradient-to-r from-black to-transparent" />
        <div className="hidden md:block absolute pointer-events-none inset-y-0 right-0 w-100 bg-gradient-to-l from-black to-transparent" />
      </div>
      <LoggedInAsBar userEmail={user?.email ?? ""} />
    </ProtectedRoute>

  );
}