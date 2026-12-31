"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { readClientSession } from "@/lib/auth/session";

const NAV_ITEMS = [
  { label: "Explore", href: "/#explore", match: (p: string) => p === "/" },
  { label: "How It Works", href: "/#how-it-works", match: () => false },
  {
    label: "Destinations",
    href: "/destinations",
    match: (p: string) => p.startsWith("/destinations"),
  },
  { label: "About", href: "/#about", match: () => false },
] as const;

export function DesktopNav() {
  const pathname = usePathname() ?? "/";

  return (
    <nav
      aria-label="Primary"
      className="pointer-events-auto relative z-10 hidden items-center gap-1 lg:flex"
    >
      {NAV_ITEMS.map((item) => {
        const active = item.match(pathname) && item.href === "/destinations";
        return (
          <Link
            key={item.label}
            href={item.href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
            className={
              active
                ? "pointer-events-auto relative z-10 cursor-pointer rounded-full bg-linen px-3.5 py-2 text-[14px] font-semibold text-ink transition-colors hover:bg-border-warm/70"
                : "pointer-events-auto relative z-10 cursor-pointer rounded-full px-3.5 py-2 text-[14px] font-medium text-ink-secondary transition-colors hover:bg-linen/70 hover:text-ink"
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function AccountHeaderLink() {
  const pathname = usePathname() ?? "/";
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    setSignedIn(Boolean(readClientSession()));
  }, [pathname]);

  if (pathname === "/login" || pathname.startsWith("/login/")) return null;

  const targetHref = signedIn ? "/account" : "/login";
  const label = signedIn ? "Account" : "Login";

  return (
    <Link
      href={targetHref}
      prefetch={false}
      aria-label={label}
      className="pointer-events-auto relative z-10 inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[14px] font-medium text-ink transition-colors hover:bg-linen/80 hover:text-accent-ink"
    >
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="text-ink-secondary"
      >
        <circle cx="12" cy="8.5" r="3.5" />
        <path d="M5 19.5c1.6-3.2 4.1-4.8 7-4.8s5.4 1.6 7 4.8" />
      </svg>
      <span className="hidden sm:inline">{label}</span>
    </Link>
  );
}

export function PlanJourneyHeaderButton() {
  return (
    <Link
      href="/#plan-trip"
      prefetch={false}
      className="pointer-events-auto relative z-10 hidden items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-[13.5px] font-semibold text-ivory shadow-xs transition-all hover:bg-accent-hover hover:shadow-sm sm:inline-flex"
    >
      <span>Plan My Journey</span>
    </Link>
  );
}

export function MobileNav() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="pointer-events-auto relative z-20 lg:hidden">
      <button
        type="button"
        aria-label="Toggle navigation menu"
        aria-expanded={open}
        aria-controls="mobile-nav-drawer"
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-border-warm bg-surface text-ink transition-colors hover:bg-linen"
      >
        {open ? (
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        ) : (
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        )}
      </button>

      {open && (
        <nav
          id="mobile-nav-drawer"
          aria-label="Mobile"
          className="tw-surface-card pointer-events-auto absolute right-0 z-50 mt-2.5 w-64 rounded-2xl p-2.5 shadow-lg"
        >
          <p className="px-3 pb-2 pt-1 text-[11px] leading-snug text-ink-muted">
            One request. Multiple travel agents. One seamless journey.
          </p>
          {NAV_ITEMS.map((item) => {
            const active =
              item.match(pathname) && item.href === "/destinations";
            return (
              <Link
                key={item.label}
                href={item.href}
                prefetch={false}
                aria-current={active ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={
                  active
                    ? "pointer-events-auto block rounded-xl bg-linen px-3 py-2.5 text-sm font-semibold text-ink"
                    : "pointer-events-auto block rounded-xl px-3 py-2.5 text-sm font-medium text-ink-secondary hover:bg-linen hover:text-ink"
                }
              >
                {item.label}
              </Link>
            );
          })}
          <div className="mt-2 border-t border-border-warm pt-2">
            <Link
              href="/#plan-trip"
              prefetch={false}
              onClick={() => setOpen(false)}
              className="flex w-full items-center justify-center rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-accent-hover"
            >
              Plan My Journey →
            </Link>
          </div>
        </nav>
      )}
    </div>
  );
}
