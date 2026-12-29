import type { Metadata } from "next";
import { Inter, Newsreader } from "next/font/google";
import Link from "next/link";
import { DesktopNav, MobileNav } from "./HeaderNav";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-newsreader",
});

export const metadata: Metadata = {
  title: "TripWeaver — One Request. Multiple Travel Agents.",
  description: "One request. Multiple travel agents. One seamless journey.",
};

function TripWeaverMark() {
  return (
    <svg
      width="36"
      height="36"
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
      <circle cx="18" cy="18" r="2.2" fill="#F9F6F0" stroke="#2E221A" strokeWidth="1.4" />
    </svg>
  );
}

function AccountIcon() {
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
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.5c1.6-3.2 4.1-4.8 7-4.8s5.4 1.6 7 4.8" />
    </svg>
  );
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${newsreader.variable}`}>
      <body className="flex min-h-screen flex-col bg-ivory font-sans text-ink">
        <header className="sticky top-0 z-30 border-b border-border-warm bg-ivory/95 backdrop-blur-sm">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
            <Link
              href="/"
              className="flex items-center gap-3 rounded-lg focus-visible:outline-offset-4"
            >
              <TripWeaverMark />
              <span className="flex flex-col leading-tight">
                <span className="text-[17px] font-bold tracking-tight text-ink">
                  TripWeaver
                </span>
                <span className="hidden text-[11px] font-normal text-ink-muted sm:block">
                  One request. Multiple travel agents. One seamless journey.
                </span>
              </span>
            </Link>

            <DesktopNav />

            <div className="flex items-center gap-2">
              <Link
                href="/account"
                aria-label="Account"
                className="flex items-center gap-2 rounded-full border border-border-warm bg-surface px-2.5 py-1.5 text-sm font-medium text-ink transition-colors hover:border-border-strong hover:bg-linen sm:pr-3.5"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-linen text-ink-secondary">
                  <AccountIcon />
                </span>
                <span className="hidden sm:inline">Account</span>
              </Link>

              <MobileNav />
            </div>
          </div>
        </header>

        <div className="flex-1">{children}</div>

        <footer className="border-t border-border-warm bg-ivory">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm text-ink-muted sm:flex-row sm:items-center sm:px-6 lg:px-8">
            <div className="flex items-center gap-3">
              <TripWeaverMark />
              <div>
                <p className="text-sm font-semibold text-ink">TripWeaver</p>
                <p className="text-xs text-ink-muted">
                  One request. Multiple travel agents. One seamless journey.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-ink-secondary">
              <Link href="/" className="transition-colors hover:text-ink">
                Plan a Trip
              </Link>
              <Link
                href="/destinations"
                className="transition-colors hover:text-ink"
              >
                Destinations
              </Link>
              <Link href="/agents" className="transition-colors hover:text-ink">
                Agent Network
              </Link>
              <Link
                href="/#how-it-works"
                className="transition-colors hover:text-ink"
              >
                How It Works
              </Link>
              <Link
                href="/account"
                className="transition-colors hover:text-ink"
              >
                Saved Trips
              </Link>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
