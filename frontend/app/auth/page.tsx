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

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AuthPageInner() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "register">("login");
  const [animKey, setAnimKey] = useState(0);
  const [loading, setLoading] = useState(false);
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
      const hash = window.location.hash;
      setMode(hash === "#register" ? "register" : "login");
      setAnimKey((k) => k + 1);
      setPassword("");
      setEmail("");
      setName("");
      setError("");
      setMessage("");
    };

    handleHashChange();
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);

    if (!emailRegex.test(email.trim())) {
      setError("Please enter a valid email address.");
      setLoading(false);
      return;
    }

    try {
      if (mode === "login") {
        await authApi.login({
          email: email.trim(),
          password,
        });
        await refreshSession();
        router.replace(nextPath);
      } else {
        const res = await authApi.register({
          email: email.trim(),
          password,
          full_name: name.trim() || undefined,
        });

        if (res.needsEmailConfirmation) {
          setMessage(
            "Registration successful. Check your email to confirm your account, then sign in."
          );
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

  const toggleMode = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const newMode = mode === "login" ? "register" : "login";
    window.location.hash = newMode;
  };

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
          {mode === "login" ? "Welcome Back" : "Create Account"}
        </h1>

        {error && (
          <p className="w-full rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300 text-xs mb-4 text-center">
            {error}
          </p>
        )}
        {message && (
          <p className="w-full rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-300 text-xs mb-4 text-center">
            {message}
          </p>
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
          </div>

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
              {loading
                ? "Please wait..."
                : mode === "register"
                ? "Register"
                : "Sign In"}
            </button>
          </div>

          <div
            key={`footer-${animKey}`}
            className="flex flex-col items-center gap-3 mt-4 text-xs fade-in"
          >
            <button
              type="button"
              onClick={toggleMode}
              className="text-gray-400 hover:text-white transition-colors duration-300 cursor-pointer"
            >
              {mode === "register"
                ? "Already have an account? Sign In"
                : "Don't have an account? Register here"}
            </button>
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
