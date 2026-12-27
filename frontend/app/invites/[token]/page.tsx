"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, MailOpen, Shield } from "lucide-react";
import { useOrg } from "../../context/OrgContext";
import { ApiError, orgApi } from "../../lib/apiClient";

const INVITE_ERROR_MESSAGES: Record<string, string> = {
  INVITE_EMAIL_MISMATCH:
    "This invite was issued to a different email address. Please sign out and sign in with the invited account.",
  INVITE_EXPIRED:
    "This invite link has expired. Ask your organization admin to send a new invitation.",
  INVITE_ALREADY_USED:
    "This invite link has already been accepted and can no longer be used.",
  ALREADY_MEMBER:
    "Your account is already a member of this organization. Head to the dashboard to open it.",
};

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === "string" ? params.token : "";
  const router = useRouter();
  const { user, loading, refreshOrgs, setActiveOrgId } = useOrg();

  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<{ code?: string; message: string } | null>(
    null
  );

  const authNextQuery = encodeURIComponent(`/invites/${token}`);

  async function handleAccept() {
    if (!token) {
      setError({ message: "Missing invitation token." });
      return;
    }

    setError(null);
    setAccepting(true);
    try {
      const res = await orgApi.acceptInvite(token);
      await refreshOrgs();
      if (res.membership?.organization_id) {
        setActiveOrgId(res.membership.organization_id);
      }
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError) {
        setError({
          code: err.code,
          message: INVITE_ERROR_MESSAGES[err.code] ?? err.message,
        });
      } else if (err instanceof Error) {
        setError({ message: err.message });
      } else {
        setError({ message: "Could not accept invitation. Please try again." });
      }
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-[#020403] text-white px-4 pt-20 pb-16 overflow-hidden">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0a0d14]/85 backdrop-blur-xl p-8 text-center relative z-10 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
        <div className="flex items-center justify-center gap-2 mb-6 text-[#B19EEF]">
          <Shield className="w-5 h-5" />
          <span className="text-sm font-semibold tracking-widest uppercase text-white">
            Assetra
          </span>
        </div>

        <div className="w-12 h-12 rounded-2xl bg-[#B19EEF]/15 border border-[#B19EEF]/30 text-[#B19EEF] flex items-center justify-center mx-auto mb-5">
          <MailOpen className="w-6 h-6" />
        </div>

        <h1 className="text-2xl font-bold text-white mb-2">
          Organization Invitation
        </h1>

        {loading ? (
          <div className="flex flex-col items-center gap-3 py-6 text-gray-400">
            <div className="h-5 w-5 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
            <p className="text-xs">Checking session...</p>
          </div>
        ) : !user ? (
          <div className="space-y-5 mt-3">
            <p className="text-sm text-gray-400 leading-relaxed">
              Sign in or create an Assetra account to accept this organization
              invitation. You&apos;ll be brought right back here after signing in.
            </p>
            <div className="flex flex-col gap-3">
              <Link
                href={`/auth?next=${authNextQuery}#login`}
                className="w-full rounded-xl bg-white text-black font-semibold text-sm py-3 hover:bg-gray-200 transition-colors"
              >
                Sign In to Accept
              </Link>
              <Link
                href={`/auth?next=${authNextQuery}#register`}
                className="w-full rounded-xl border border-white/15 bg-white/[0.03] text-white font-semibold text-sm py-3 hover:border-white/35 transition-colors"
              >
                Create New Account
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5 mt-3">
            <p className="text-sm text-gray-400 leading-relaxed">
              Signed in as{" "}
              <span className="text-white font-medium">{user.email}</span>.
              Click below to join this organization on Assetra.
            </p>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 text-left rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200"
              >
                <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
                <div>
                  {error.code && (
                    <span className="font-mono text-red-300 mr-1.5">
                      [{error.code}]
                    </span>
                  )}
                  <span>{error.message}</span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleAccept()}
              disabled={accepting}
              className="w-full rounded-xl bg-white text-black font-semibold text-sm py-3 hover:bg-gray-200 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {accepting ? "Accepting Invite..." : "Accept Organization Invite"}
            </button>

            <div className="flex items-center justify-center gap-4 text-xs text-gray-400 pt-1">
              <Link
                href="/dashboard"
                className="hover:text-white transition-colors"
              >
                Go to Dashboard
              </Link>
              <span className="text-white/15">•</span>
              <Link
                href="/logout"
                className="hover:text-white transition-colors"
              >
                Switch Account
              </Link>
            </div>
          </div>
        )}
      </div>

      <div className="hidden md:block pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-[#B19EEF]/25 to-transparent" />
    </div>
  );
}
