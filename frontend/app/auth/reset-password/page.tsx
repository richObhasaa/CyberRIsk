"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Shield } from "lucide-react";
import { PasswordInput } from "../../components/formComponents";
import { ApiError, authApi } from "../../lib/apiClient";

function ResetPasswordInner() {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [tokenHash, setTokenHash] = useState<string | null>(null);
  const [checkedUrl, setCheckedUrl] = useState(false);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const hasReadRef = useRef(false);

  useEffect(() => {
    if (hasReadRef.current) return;
    hasReadRef.current = true;

    const hashStr = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;
    const hashParams = new URLSearchParams(hashStr);
    const searchParams = new URLSearchParams(window.location.search);

    const hashAccessToken = hashParams.get("access_token");
    const queryTokenHash = searchParams.get("token_hash");

    const foundAccessToken = hashAccessToken || null;
    const foundTokenHash = queryTokenHash || null;

    if (foundAccessToken) {
      setAccessToken(foundAccessToken);
    } else if (foundTokenHash) {
      setTokenHash(foundTokenHash);
    }

    if (window.location.hash || window.location.search) {
      window.history.replaceState(null, "", window.location.pathname);
    }

    setCheckedUrl(true);
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await authApi.resetPassword({
        access_token: accessToken ?? undefined,
        token_hash: tokenHash ?? undefined,
        password,
      });
      setPassword("");
      setConfirmPassword("");
      setSuccess(
        res.message || "Password reset successfully. You can now sign in."
      );
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to reset password. Please request a new link.");
      }
    } finally {
      setLoading(false);
    }
  }

  const hasToken = Boolean(accessToken || tokenHash);

  return (
    <div className="relative min-h-screen w-full flex items-start justify-center pt-28 pb-16 overflow-hidden">
      <div className="flex flex-col items-center justify-center w-full max-w-sm p-7 border border-white/10 bg-[#07090e]/80 backdrop-blur-xl rounded-2xl mx-4 z-10 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
        <div className="flex items-center gap-2 mb-5 text-[#B19EEF]">
          <Shield className="w-5 h-5" />
          <span className="text-sm font-semibold tracking-widest uppercase text-white">
            Assetra
          </span>
        </div>

        <h1 className="text-2xl font-bold mb-2 text-white fade-up">
          Reset Password
        </h1>

        {!checkedUrl ? (
          <div className="py-6 flex justify-center">
            <div className="h-5 w-5 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
          </div>
        ) : !hasToken ? (
          <div className="w-full space-y-4 mt-2 text-center">
            <p className="w-full rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-amber-200 text-xs">
              This password reset link is missing or invalid. Please request a
              new reset link to continue.
            </p>
            <Link
              href="/auth#forgot"
              className="block w-full bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm rounded-xl transition-all duration-300 shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)]"
            >
              Request New Reset Link
            </Link>
            <Link
              href="/auth#login"
              className="block text-xs text-gray-400 hover:text-white transition-colors"
            >
              Back to Sign In
            </Link>
          </div>
        ) : success ? (
          <div className="w-full space-y-4 mt-2 text-center">
            <p className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-emerald-300 text-xs">
              {success}
            </p>
            <Link
              href="/auth#login"
              className="block w-full bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm rounded-xl transition-all duration-300 shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)]"
            >
              Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="w-full space-y-4 mt-4">
            {error && (
              <p className="w-full rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300 text-xs text-center">
                {error}
              </p>
            )}

            <PasswordInput
              label="New Password"
              placeholder="At least 8 characters"
              value={password}
              onChange={setPassword}
            />

            <PasswordInput
              label="Confirm Password"
              placeholder="Re-enter your new password"
              value={confirmPassword}
              onChange={setConfirmPassword}
            />

            <button
              className="w-full bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm rounded-xl transition-all duration-300 shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)] mt-3 active:scale-95 disabled:opacity-50 cursor-pointer"
              type="submit"
              disabled={loading}
            >
              {loading ? "Resetting..." : "Set New Password"}
            </button>

            <div className="flex justify-center mt-2 text-xs">
              <Link
                href="/auth#login"
                className="text-gray-400 hover:text-white transition-colors"
              >
                Back to Sign In
              </Link>
            </div>
          </form>
        )}
      </div>

      {/* Background Effects */}
      <div className="hidden md:block absolute pointer-events-none inset-x-0 bottom-0 h-100 bg-gradient-to-t from-[#B19EEF]/40 to-transparent" />
      <div className="hidden md:block absolute pointer-events-none inset-y-0 left-0 w-100 bg-gradient-to-r from-black to-transparent" />
      <div className="hidden md:block absolute pointer-events-none inset-y-0 right-0 w-100 bg-gradient-to-l from-black to-transparent" />
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full flex items-center justify-center bg-[#020403] text-gray-400">
          <div className="h-6 w-6 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
        </div>
      }
    >
      <ResetPasswordInner />
    </Suspense>
  );
}
