import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Caveat, Inter, Newsreader } from "next/font/google";
import Link from "next/link";
import { AgentAssistantDrawer } from "@/components/AgentAssistantDrawer";
import { AUTH_COOKIE_NAME } from "@/lib/auth/session";
import {
  AccountHeaderLink,
  DesktopNav,
  MobileNav,
  PlanJourneyHeaderButton,
} from "./HeaderNav";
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

const caveat = Caveat({
  subsets: ["latin"],
  display: "swap",
  weight: ["500", "600", "700"],
  variable: "--font-caveat",
});

export const metadata: Metadata = {
  title: "TripWeaver — Your Journey, Coordinated by Intelligence.",
  description:
    "One request. Multiple travel agents. One seamless journey. AI-powered multi-agent travel planning platform.",
};

function TripWeaverMark() {
  return (
    <svg
      width="34"
      height="34"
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

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const hasSession = Boolean(cookieStore.get(AUTH_COOKIE_NAME)?.value);

  return (
    <html
      lang="en"
      className={`${inter.variable} ${newsreader.variable} ${caveat.variable}`}
    >
      <body className="flex min-h-screen flex-col bg-ivory font-sans text-ink">
        {hasSession && (
          <header className="pointer-events-auto sticky top-0 z-40 border-b border-border-warm bg-ivory/95 backdrop-blur-md">
            <div className="mx-auto flex h-[70px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
              <Link
                href="/"
                prefetch={false}
                className="pointer-events-auto relative z-10 flex items-center gap-2.5 rounded-lg focus-visible:outline-offset-4"
              >
                <TripWeaverMark />
                <span className="font-serif text-[21px] font-semibold tracking-tight text-ink">
                  TripWeaver
                </span>
              </Link>

              <DesktopNav />

              <div className="flex items-center gap-2.5">
                <AccountHeaderLink />
                <PlanJourneyHeaderButton />
                <MobileNav />
              </div>
            </div>
          </header>
        )}

        <div className="flex-1">{children}</div>
        {hasSession && <AgentAssistantDrawer />}
      </body>
    </html>
  );
}
