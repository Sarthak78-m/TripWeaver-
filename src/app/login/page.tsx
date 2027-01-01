"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import {
  clearClientSession,
  persistClientSession,
  readClientSession,
  sanitizeNextPath,
  type UserSession,
} from "@/lib/auth/session";

function GoogleMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09A6.97 6.97 0 0 1 5.47 12c0-.72.13-1.43.37-2.09V7.07H2.18A10.98 10.98 0 0 0 1 12c0 1.77.43 3.45 1.18 4.93l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      />
    </svg>
  );
}

function EyeIcon({ open }: { open: boolean }) {
  if (open) {
    return (
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    );
  }
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 3l18 18" />
      <path d="M10.58 10.58a2 2 0 0 0 2.84 2.84" />
      <path d="M9.88 5.09A10.94 10.94 0 0 1 12 4.9c6.5 0 10 7.1 10 7.1a18.5 18.5 0 0 1-2.16 3.19" />
      <path d="M6.61 6.61A18.3 18.3 0 0 0 2 12s3.5 7.1 10 7.1a10.8 10.8 0 0 0 4.39-.91" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

function LoginBrandMark() {
  return (
    <svg
      width="30"
      height="30"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1.5"
        y="1.5"
        width="33"
        height="33"
        rx="10"
        fill="#F1EBE0"
        stroke="#E4DACB"
        strokeWidth="1"
      />
      <path
        d="M11 9.5L26.5 25M9.5 14L22 26.5M14 9.5L26.5 22"
        stroke="#3A2E26"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M25 9.5L9.5 25M26.5 14L14 26.5M22 9.5L9.5 22"
        stroke="#9E5128"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle
        cx="18"
        cy="18"
        r="2.2"
        fill="#F9F6F0"
        stroke="#2E221A"
        strokeWidth="1.4"
      />
    </svg>
  );
}

type AuthMode = "login" | "signup";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const modeParam: AuthMode =
    searchParams.get("mode") === "signup" ? "signup" : "login";

  const [mode, setMode] = useState<AuthMode>(modeParam);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<UserSession | null>(null);

  useEffect(() => {
    setMode(modeParam);
  }, [modeParam]);

  useEffect(() => {
    setSession(readClientSession());
  }, []);

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set("mode", nextMode);
    router.replace(`/login?${params.toString()}`, { scroll: false });
  }

  function completeSignIn(newSession: UserSession) {
    persistClientSession(newSession);
    setSession(newSession);
    const sanitized = sanitizeNextPath(nextPath);
    const destination =
      sanitized === "/planner" ||
      sanitized.startsWith("/planner?") ||
      sanitized.startsWith("/#")
        ? "/"
        : sanitized;
    window.location.assign(destination);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();

    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Enter a valid email address to continue.");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setError(null);
    setPassword("");
    completeSignIn({
      email: trimmedEmail,
      method: "email",
      rememberMe,
      signedInAt: new Date().toISOString(),
    });
  }

  function handleGoogleSignIn() {
    setError(null);
    setPassword("");
    completeSignIn({
      email: "traveler@gmail.com",
      method: "google",
      rememberMe,
      signedInAt: new Date().toISOString(),
    });
  }

  function handleGuestContinue() {
    setError(null);
    setPassword("");
    completeSignIn({
      email: "guest@tripweaver.local",
      method: "guest",
      rememberMe: false,
      signedInAt: new Date().toISOString(),
    });
  }

  function handleSignOut() {
    clearClientSession();
    setSession(null);
    setPassword("");
    setError(null);
    router.refresh();
  }

  const isSignUp = mode === "signup";

  return (
    <div className="flex min-h-screen flex-col bg-ivory">
      {!session && (
        <header className="border-b border-border-warm bg-ivory">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
            <Link
              href="/"
              prefetch={false}
              className="flex items-center gap-2.5 rounded-lg focus-visible:outline-offset-4"
            >
              <LoginBrandMark />
              <span className="font-serif text-[20px] font-semibold tracking-tight text-ink">
                TripWeaver
              </span>
            </Link>
          </div>
        </header>
      )}
      <main className="flex flex-1 items-center justify-center bg-ivory px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md">
        <div className="tw-surface-card rounded-2xl p-6 sm:p-8">
          <div className="text-center">
            <h1 className="font-serif text-3xl font-semibold tracking-tight text-ink">
              {session
                ? "Welcome back"
                : isSignUp
                  ? "Create your account"
                  : "Log in to TripWeaver"}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              {session
                ? "You are signed in and ready to explore TripWeaver."
                : isSignUp
                  ? "Create your account to save trips, preferences, and itineraries."
                  : "Access your saved plans, travel preferences, and upcoming trips."}
            </p>
          </div>

          {!session && (
            <div
              role="tablist"
              aria-label="Account access mode"
              className="mt-6 grid grid-cols-2 rounded-xl border border-border-warm bg-linen p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isSignUp}
                onClick={() => switchMode("login")}
                className={
                  !isSignUp
                    ? "cursor-pointer rounded-lg border border-border-warm bg-surface py-2 text-sm font-semibold text-ink transition-colors"
                    : "cursor-pointer rounded-lg py-2 text-sm font-medium text-ink-secondary transition-colors hover:text-ink"
                }
              >
                Log In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isSignUp}
                onClick={() => switchMode("signup")}
                className={
                  isSignUp
                    ? "cursor-pointer rounded-lg border border-border-warm bg-surface py-2 text-sm font-semibold text-ink transition-colors"
                    : "cursor-pointer rounded-lg py-2 text-sm font-medium text-ink-secondary transition-colors hover:text-ink"
                }
              >
                Sign Up
              </button>
            </div>
          )}

          {session ? (
            <div className="mt-6 space-y-5">
              <div className="rounded-xl border border-border-warm bg-linen/60 p-4">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-ink">
                    <CheckIcon />
                  </span>
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-ink">
                      {session.method === "google"
                        ? "Signed in with Google"
                        : "Signed in to TripWeaver"}
                    </p>
                    <p className="mt-0.5 truncate text-ink-secondary">
                      {session.email}
                    </p>
                    <p className="mt-1.5 text-xs text-ink-muted">
                      Remember me: {session.rememberMe ? "On" : "Off"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                {nextPath !== "/" && (
                  <Link
                    href={nextPath}
                    prefetch={false}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-espresso px-4 py-2.5 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
                  >
                    <span>Continue to {nextPath}</span>
                    <ArrowRightIcon />
                  </Link>
                )}
                <Link
                  href="/"
                  prefetch={false}
                  className={
                    nextPath !== "/"
                      ? "inline-flex w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-linen"
                      : "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-espresso px-4 py-2.5 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
                  }
                >
                  <span>Go to Home Page</span>
                  {nextPath === "/" && <ArrowRightIcon />}
                </Link>
                <Link
                  href="/account"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-linen"
                >
                  Open Account
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="mt-1 inline-flex w-full cursor-pointer items-center justify-center rounded-xl px-4 py-2 text-xs font-semibold text-ink-muted transition-colors hover:bg-linen hover:text-ink"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              noValidate
              className="mt-6 space-y-4"
              aria-label={isSignUp ? "TripWeaver sign up" : "TripWeaver log in"}
            >
              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
                >
                  {error}
                </div>
              ) : null}

              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                >
                  Email
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="you@example.com"
                  className="mt-1.5 block w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/75 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                >
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      isSignUp ? "new-password" : "current-password"
                    }
                    required
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={
                      isSignUp
                        ? "Create a password (6+ characters)"
                        : "Enter your password"
                    }
                    className="block w-full rounded-xl border border-border-strong bg-surface py-2.5 pl-3.5 pr-11 text-sm text-ink placeholder:text-ink-muted/75 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center rounded-r-xl text-ink-muted transition-colors hover:text-ink"
                  >
                    <EyeIcon open={showPassword} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label
                  htmlFor="login-remember"
                  className="flex cursor-pointer items-center gap-2 text-sm text-ink-secondary select-none"
                >
                  <input
                    id="login-remember"
                    name="rememberMe"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(event) => setRememberMe(event.target.checked)}
                    className="h-4 w-4 cursor-pointer rounded border-border-strong accent-accent"
                  />
                  <span>Remember me</span>
                </label>
              </div>

              <button
                type="submit"
                className="inline-flex w-full cursor-pointer items-center justify-center rounded-xl bg-espresso px-4 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
              >
                {isSignUp ? "Create Account" : "Log In to TripWeaver"}
              </button>

              <div className="relative py-1">
                <div
                  className="absolute inset-0 flex items-center"
                  aria-hidden="true"
                >
                  <div className="w-full border-t border-border-warm" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-surface px-3 text-xs font-medium text-ink-muted">
                    or
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-ink-muted/50 hover:bg-linen"
              >
                <GoogleMark />
                <span>Continue with Google</span>
              </button>
            </form>
          )}

          {!session && (
            <div className="mt-6 border-t border-border-warm pt-5 text-center">
              <button
                type="button"
                onClick={handleGuestContinue}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border-warm bg-linen/55 px-4 py-2 text-sm font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-linen hover:text-ink"
              >
                <span>Continue as Guest</span>
                <ArrowRightIcon />
              </button>
            </div>
          )}
        </div>

        <div className="mt-4 rounded-xl border border-border-warm bg-linen/70 px-3.5 py-2.5 text-center text-xs leading-relaxed text-ink-secondary">
          <span className="font-semibold text-ink">Demo preview:</span>{" "}
          Instant access with no setup required.
        </div>
      </div>
    </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-[calc(100vh-11rem)] items-center justify-center bg-ivory px-4 py-12">
          <div className="tw-surface-card w-full max-w-md rounded-2xl p-8 text-center text-sm text-ink-secondary">
            Loading sign in…
          </div>
        </main>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
