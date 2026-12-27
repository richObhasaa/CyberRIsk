"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Shield } from "lucide-react";
import {
  TextInput,
  PasswordInput,
  EmailInput,
} from "../components/formComponents";
import { ApiError, authApi, safeNextPath } from "../lib/apiClient";
import { useOrg } from "../context/OrgContext";

type AuthMode = "login" | "register" | "forgot" | "resend";

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MODE_TITLES: Record<AuthMode, string> = {
  login: "Welcome Back",
  register: "Create Account",
  forgot: "Reset Password",
  resend: "Confirm Email",
};

const SUBMIT_LABELS: Record<AuthMode, string> = {
  login: "Sign In",
  register: "Register",
  forgot: "Send Reset Link",
  resend: "Resend Confirmation Email",
};

function parseHashMode(hash: string): AuthMode {
  if (hash === "#register") return "register";
  if (hash === "#forgot") return "forgot";
  if (hash === "#resend") return "resend";
  return "login";
}

function AuthPageInner() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<AuthMode>("login");
  const [animKey, setAnimKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(
    null
  );
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: orgLoading, refreshSession } = useOrg();

  const nextPath = safeNextPath(searchParams.get("next"), "/dashboard");

  useEffect(() => {
    if (!orgLoading && user) {
      router.replace(nextPath);
    }
  }, [orgLoading, user, nextPath, router]);

  useEffect(() => {
    const handleHashChange = () => {
      setMode(parseHashMode(window.location.hash));
      setAnimKey((k) => k + 1);
      setPassword("");
      setName("");
      setError("");
      setMessage("");
      setPendingConfirmEmail(null);
    };

    handleHashChange();
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  function switchMode(nextMode: AuthMode, keepEmail = false) {
    setMode(nextMode);
    setAnimKey((k) => k + 1);
    setPassword("");
    setName("");
    if (!keepEmail) setEmail("");
    setError("");
    setMessage("");
    setPendingConfirmEmail(null);
    window.history.replaceState(null, "", `#${nextMode}`);
  }

  async function handleResendPendingConfirmation() {
    if (!pendingConfirmEmail) return;
    setError("");
    setResending(true);
    try {
      const res = await authApi.resendConfirmation({
        email: pendingConfirmEmail,
      });
      setMessage(
        res.message ||
          "Confirmation email sent. Please check your inbox and spam folder."
      );
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to resend confirmation email. Please try again.");
      }
    } finally {
      setResending(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    setPendingConfirmEmail(null);
    setLoading(true);

    const trimmedEmail = email.trim();
    if (!emailRegex.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      setLoading(false);
      return;
    }

    try {
      if (mode === "login") {
        await authApi.login({
          email: trimmedEmail,
          password,
        });
        await refreshSession();
        router.replace(nextPath);
      } else if (mode === "register") {
        const res = await authApi.register({
          email: trimmedEmail,
          password,
          full_name: name.trim() || undefined,
        });

        if (res.needsEmailConfirmation) {
          setMessage(
            "Registration successful. Check your email to confirm your account, then sign in."
          );
          setPendingConfirmEmail(trimmedEmail);
          setMode("login");
          setPassword("");
        } else {
          const activeUser = await refreshSession();
          if (activeUser) {
            router.replace(nextPath);
          } else {
            setMessage("Account created. Please sign in to continue.");
            setMode("login");
            setPassword("");
          }
        }
      } else if (mode === "forgot") {
        const res = await authApi.forgotPassword({ email: trimmedEmail });
        setMessage(
          res.message ||
            "If an account exists for that email, a password reset link has been sent."
        );
      } else if (mode === "resend") {
        const res = await authApi.resendConfirmation({ email: trimmedEmail });
        setMessage(
          res.message ||
            "If an unconfirmed account exists for that email, a confirmation link has been sent."
        );
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }

  const showPassword = mode === "login" || mode === "register";

  return (
    <div className="relative min-h-screen w-full flex items-start justify-center pt-28 pb-16 overflow-hidden">
      <div className="flex flex-col items-center justify-center w-full max-w-sm p-7 border border-white/10 bg-[#07090e]/80 backdrop-blur-xl rounded-2xl mx-4 z-10 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
        <div className="flex items-center gap-2 mb-5 text-[#B19EEF]">
          <Shield className="w-5 h-5" />
          <span className="text-sm font-semibold tracking-widest uppercase text-white">
            Assetra
          </span>
        </div>

        <h1
          key={`title-${animKey}`}
          className={`text-2xl font-bold ${
            error || message ? "mb-2" : "mb-6"
          } text-white fade-up`}
        >
          {MODE_TITLES[mode]}
        </h1>

        {error && (
          <p className="w-full rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300 text-xs mb-4 text-center">
            {error}
          </p>
        )}
        {message && (
          <div className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-300 text-xs mb-4 text-center space-y-2">
            <p>{message}</p>
            {pendingConfirmEmail && (
              <button
                type="button"
                onClick={handleResendPendingConfirmation}
                disabled={resending}
                className="text-[#B19EEF] hover:text-white underline underline-offset-2 font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {resending
                  ? "Sending confirmation email..."
                  : "Resend confirmation email"}
              </button>
            )}
          </div>
        )}

        <form method="post" onSubmit={handleSubmit} className="w-full space-y-4">
          <div
            key={`name-${animKey}`}
            className={`overflow-hidden transition-all duration-500 ease-in-out ${
              mode === "register"
                ? "max-h-40 opacity-100"
                : "max-h-0 opacity-0"
            }`}
          >
            <div className="fade-up pb-1">
              <TextInput
                label="Full Name"
                placeholder="Enter your name (optional)"
                value={name}
                onChange={setName}
              />
            </div>
          </div>

          <div
            key={`email-${animKey}`}
            className="fade-up"
            style={{ animationDelay: mode === "register" ? "80ms" : "0ms" }}
          >
            <EmailInput
              label="Email Address"
              placeholder="Enter your email"
              value={email}
              onChange={setEmail}
            />
          </div>

          {showPassword && (
            <div
              key={`password-${animKey}`}
              className="fade-up"
              style={{ animationDelay: mode === "register" ? "140ms" : "40ms" }}
            >
              <PasswordInput
                label="Password"
                placeholder="Enter your password"
                value={password}
                onChange={setPassword}
              />
              {mode === "login" && (
                <div className="flex justify-end mt-1.5">
                  <button
                    type="button"
                    onClick={() => switchMode("forgot", true)}
                    className="text-[11px] text-gray-400 hover:text-[#B19EEF] transition-colors cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </div>
          )}

          <div
            key={`btn-${animKey}`}
            className="fade-up"
            style={{ animationDelay: mode === "register" ? "200ms" : "80ms" }}
          >
            <button
              className="w-full bg-white hover:bg-gray-200 text-black font-bold py-3 text-sm rounded-xl transition-all duration-300 shadow-[0_0_20px_-5px_rgba(255,255,255,0.3)] mt-3 active:scale-95 disabled:opacity-50 cursor-pointer"
              type="submit"
              disabled={loading}
            >
              {loading ? "Please wait..." : SUBMIT_LABELS[mode]}
            </button>
          </div>

          <div
            key={`footer-${animKey}`}
            className="flex flex-col items-center gap-2.5 mt-4 text-xs fade-in"
          >
            {mode === "login" && (
              <>
                <button
                  type="button"
                  onClick={() => switchMode("register")}
                  className="text-gray-400 hover:text-white transition-colors duration-300 cursor-pointer"
                >
                  Don&apos;t have an account? Register here
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("resend", true)}
                  className="text-gray-500 hover:text-gray-300 transition-colors duration-300 cursor-pointer"
                >
                  Resend confirmation email
                </button>
              </>
            )}
            {mode === "register" && (
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="text-gray-400 hover:text-white transition-colors duration-300 cursor-pointer"
              >
                Already have an account? Sign In
              </button>
            )}
            {(mode === "forgot" || mode === "resend") && (
              <button
                type="button"
                onClick={() => switchMode("login", true)}
                className="text-gray-400 hover:text-white transition-colors duration-300 cursor-pointer"
              >
                Back to Sign In
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Background Effects */}
      <div className="hidden md:block absolute pointer-events-none inset-x-0 bottom-0 h-100 bg-gradient-to-t from-[#B19EEF]/40 to-transparent" />
      <div className="hidden md:block absolute pointer-events-none inset-y-0 left-0 w-100 bg-gradient-to-r from-black to-transparent" />
      <div className="hidden md:block absolute pointer-events-none inset-y-0 right-0 w-100 bg-gradient-to-l from-black to-transparent" />
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen w-full flex items-center justify-center bg-[#020403] text-gray-400">
          <div className="h-6 w-6 rounded-full border-2 border-[#B19EEF]/30 border-t-[#B19EEF] animate-spin" />
        </div>
      }
    >
      <AuthPageInner />
    </Suspense>
  );
}
