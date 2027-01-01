"use client";

import Link from "next/link";
import { useState } from "react";

interface TripPreview {
  id: "tarkarli" | "ooty" | "rishikesh";
  tabLabel: string;
  regionLabel: string;
  title: string;
  duration: string;
  budgetBadge: string;
  groupBadge: string;
  mainImage: {
    src: string;
    alt: string;
  };
  gallery: ReadonlyArray<{
    src: string;
    alt: string;
  }>;
  highlights: {
    stay: string;
    dining: string;
    transit: string;
  };
}

interface HowItWorksStep {
  id: number;
  numberLabel: string;
  title: string;
  subtitle: string;
  summary: string;
  previewTitle: string;
  badges: ReadonlyArray<{ label: string; tone?: "accent" | "neutral" }>;
  rows: ReadonlyArray<{ label: string; value: string }>;
}

const TRIP_PREVIEWS: ReadonlyArray<TripPreview> = [
  {
    id: "tarkarli",
    tabLabel: "Coastal Konkan · Tarkarli",
    regionLabel: "Konkan Coast",
    title: "Tarkarli Beach & Backwaters",
    duration: "3 Days · 2 Nights",
    budgetBadge: "Est. ₹8,400 / guest",
    groupBadge: "5 Guests · Relaxed",
    mainImage: {
      src: "/images/destinations/tarkarli.jpg",
      alt: "Clear turquoise waters and sandy shoreline along the Tarkarli coast",
    },
    gallery: [
      {
        src: "/images/highlights/tarkarli-1.jpg",
        alt: "Calm coastal waters at Tarkarli bay",
      },
      {
        src: "/images/highlights/tarkarli-4.jpg",
        alt: "Scenic Konkan shoreline and palm trees",
      },
    ],
    highlights: {
      stay: "Beachside family cottages with pool · 2-room split",
      dining: "Pure-veg coastal thalis & homestyle breakfast",
      transit: "Overnight sleeper coach or Konkan rail + short cab",
    },
  },
  {
    id: "ooty",
    tabLabel: "Hill Retreat · Ooty",
    regionLabel: "Nilgiri Hills",
    title: "Ooty Tea Estates & Mist",
    duration: "4 Days · 3 Nights",
    budgetBadge: "Est. ₹10,800 / guest",
    groupBadge: "4 Guests · Balanced",
    mainImage: {
      src: "/images/destinations/ooty.jpg",
      alt: "Lush green tea plantations across rolling Ooty hills",
    },
    gallery: [
      {
        src: "/images/highlights/ooty-1.jpg",
        alt: "Misty Nilgiri mountain valley view",
      },
      {
        src: "/images/highlights/ooty-4.jpg",
        alt: "Peaceful lakeside garden walk in Ooty",
      },
    ],
    highlights: {
      stay: "Heritage garden bungalow · hillside veranda",
      dining: "South Indian pure-veg & Jain-friendly tiffins",
      transit: "Overnight train to Mettupalayam + scenic hill ride",
    },
  },
  {
    id: "rishikesh",
    tabLabel: "Riverside Calm · Rishikesh",
    regionLabel: "Himalayan Foothills",
    title: "Rishikesh Ganga Riverside",
    duration: "3 Days · 2 Nights",
    budgetBadge: "Est. ₹9,200 / guest",
    groupBadge: "2 Guests · Relaxed",
    mainImage: {
      src: "/images/destinations/rishikesh.jpg",
      alt: "Ganga riverfront surrounded by forested hills in Rishikesh",
    },
    gallery: [
      {
        src: "/images/highlights/rishikesh-1.jpg",
        alt: "Evening ghat views along the river in Rishikesh",
      },
      {
        src: "/images/highlights/rishikesh-2.jpg",
        alt: "Quiet riverside walkway and footbridge",
      },
    ],
    highlights: {
      stay: "Quiet riverside boutique room near Tapovan",
      dining: "Sattvic pure-veg & vegan riverside cafes",
      transit: "Morning express train or short flight via Dehradun",
    },
  },
];

const HOW_IT_WORKS_STEPS: ReadonlyArray<HowItWorksStep> = [
  {
    id: 1,
    numberLabel: "01",
    title: "1. Share your trip",
    subtitle: "Tailored Itineraries",
    summary:
      "Describe your destination, group size, pace, and food preferences in plain words.",
    previewTitle: "Your single travel request",
    badges: [
      { label: "3 Days · 5 Guests", tone: "neutral" },
      { label: "Relaxed Pace", tone: "neutral" },
      { label: "Pure Veg", tone: "accent" },
      { label: "Beachside + Pool", tone: "accent" },
    ],
    rows: [
      { label: "Destination", value: "Tarkarli, Coastal Konkan" },
      { label: "Budget Target", value: "Under ₹45,000 total" },
    ],
  },
  {
    id: 2,
    numberLabel: "02",
    title: "2. Review tailored options",
    subtitle: "Dietary & Stay Matching",
    summary:
      "Compare grounded stay splits, pure-veg dining options, and transit fares side by side.",
    previewTitle: "Matched stays, food & transit",
    badges: [
      { label: "Pure Veg Kitchen Verified", tone: "accent" },
      { label: "2 Family Cottages (4 + 1 split)", tone: "neutral" },
    ],
    rows: [
      {
        label: "Transit Comparison",
        value: "Sleeper Bus ₹4,200 · Express Rail ₹6,400 · Car ₹8,100",
      },
      {
        label: "Stay Match",
        value: "Devbagh Courtyard Resort · Pool & beach walk",
      },
    ],
  },
  {
    id: 3,
    numberLabel: "03",
    title: "3. Confirm your plan",
    subtitle: "Smart Budgets & Transit",
    summary:
      "Lock in a clear day-by-day schedule and total budget breakdown before you book.",
    previewTitle: "Clear day-by-day itinerary & total",
    badges: [
      { label: "All Preferences Matched", tone: "accent" },
      { label: "Total ₹41,800 · ₹8,360 / guest", tone: "neutral" },
    ],
    rows: [
      {
        label: "Day 1 – Day 3",
        value: "Shoreline arrival → Devbagh watersports → Fort & return",
      },
      {
        label: "Stay + Dining + Transit",
        value: "₹24,000 stays · ₹9,400 pure-veg meals · ₹8,400 travel",
      },
    ],
  },
];

function LandingMark() {
  return (
    <svg
      width="32"
      height="32"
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

export function WelcomeLanding() {
  const [activeTripId, setActiveTripId] =
    useState<TripPreview["id"]>("tarkarli");
  const [activeStepId, setActiveStepId] = useState<number>(2);

  const activeTrip =
    TRIP_PREVIEWS.find((item) => item.id === activeTripId) ?? TRIP_PREVIEWS[0];
  const activeStep =
    HOW_IT_WORKS_STEPS.find((step) => step.id === activeStepId) ??
    HOW_IT_WORKS_STEPS[1];

  return (
    <div className="flex min-h-screen flex-col bg-ivory text-ink">
      {/* Clean Top Bar */}
      <header className="border-b border-border-warm bg-ivory">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            prefetch={false}
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-offset-4"
          >
            <LandingMark />
            <span className="font-serif text-[20px] font-semibold tracking-tight text-ink">
              TripWeaver
            </span>
          </Link>

          <div className="flex items-center gap-2.5">
            <Link
              href="/login?mode=login"
              prefetch={false}
              className="rounded-lg border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition-all duration-150 hover:bg-linen active:scale-[0.98]"
            >
              Log In
            </Link>
            <Link
              href="/login?mode=signup"
              prefetch={false}
              className="rounded-lg bg-espresso px-4 py-2 text-sm font-semibold text-ivory transition-all duration-150 hover:bg-espresso-hover active:scale-[0.98]"
            >
              Sign Up
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
        {/* Editorial Split Hero + Interactive Destination Preview */}
        <section className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-6">
            <h1 className="font-serif text-4xl font-semibold leading-[1.1] tracking-tight text-ink sm:text-5xl">
              One request. Multiple travel agents. One seamless journey.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-secondary sm:text-lg">
              Share your destination, group size, and preferences once.
              TripWeaver coordinates stays, dining, transit, and budget into one
              clear itinerary.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/login?mode=signup"
                prefetch={false}
                className="rounded-xl bg-espresso px-6 py-3 text-sm font-semibold text-ivory transition-all duration-150 hover:bg-espresso-hover active:scale-[0.98]"
              >
                Sign Up
              </Link>
              <Link
                href="/login?mode=login"
                prefetch={false}
                className="rounded-xl border border-border-strong bg-surface px-6 py-3 text-sm font-medium text-ink transition-all duration-150 hover:bg-linen active:scale-[0.98]"
              >
                Log In
              </Link>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-border-warm bg-surface px-3.5 py-2.5">
                <p className="text-xs font-semibold text-ink">
                  Tailored Itineraries
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Group pace &amp; route fit
                </p>
              </div>
              <div className="rounded-xl border border-border-warm bg-surface px-3.5 py-2.5">
                <p className="text-xs font-semibold text-ink">
                  Smart Budgets &amp; Transit
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Bus, rail &amp; flight clarity
                </p>
              </div>
              <div className="rounded-xl border border-border-warm bg-surface px-3.5 py-2.5">
                <p className="text-xs font-semibold text-ink">
                  Dietary &amp; Stay Matching
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  Pure-veg &amp; pool checks
                </p>
              </div>
            </div>
          </div>

          {/* Right Column: Interactive Destination Mood Switcher */}
          <div className="lg:col-span-6">
            <div
              role="tablist"
              aria-label="Sample trip previews"
              className="mb-3 flex flex-wrap gap-2"
            >
              {TRIP_PREVIEWS.map((trip) => {
                const selected = trip.id === activeTrip.id;
                return (
                  <button
                    key={trip.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTripId(trip.id)}
                    className={
                      selected
                        ? "cursor-pointer rounded-full border border-espresso bg-espresso px-3.5 py-1.5 text-xs font-semibold text-ivory transition-all duration-150 active:scale-[0.98]"
                        : "cursor-pointer rounded-full border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition-all duration-150 hover:border-ink/40 hover:bg-linen hover:text-ink active:scale-[0.98]"
                    }
                  >
                    {trip.tabLabel}
                  </button>
                );
              })}
            </div>

            <div
              key={activeTrip.id}
              role="tabpanel"
              aria-label={activeTrip.title}
              className="tw-fade-in rounded-2xl border border-border-warm bg-surface p-3.5 sm:p-4"
            >
              {/* Curated Photo Collage */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="relative col-span-2 aspect-[4/3] overflow-hidden rounded-xl border border-border-warm bg-linen">
                  <img
                    src={activeTrip.mainImage.src}
                    alt={activeTrip.mainImage.alt}
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                  />
                </div>
                <div className="grid min-h-0 grid-rows-2 gap-2.5">
                  {activeTrip.gallery.map((thumb) => (
                    <div
                      key={thumb.src}
                      className="relative min-h-0 overflow-hidden rounded-xl border border-border-warm bg-linen"
                    >
                      <img
                        src={thumb.src}
                        alt={thumb.alt}
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Preview Metadata & Highlights */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-border-warm pb-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-ink">
                    {activeTrip.regionLabel}
                  </p>
                  <h2 className="font-serif text-lg font-semibold text-ink">
                    {activeTrip.title}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full border border-border-warm bg-linen px-2.5 py-1 text-[11px] font-medium text-ink">
                    {activeTrip.duration}
                  </span>
                  <span className="rounded-full border border-accent/25 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink">
                    {activeTrip.budgetBadge}
                  </span>
                </div>
              </div>

              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <dt className="shrink-0 font-semibold text-ink-muted">Stay</dt>
                  <dd className="text-right text-ink-secondary">
                    {activeTrip.highlights.stay}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="shrink-0 font-semibold text-ink-muted">
                    Dining
                  </dt>
                  <dd className="text-right text-ink-secondary">
                    {activeTrip.highlights.dining}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="shrink-0 font-semibold text-ink-muted">
                    Transit
                  </dt>
                  <dd className="text-right text-ink-secondary">
                    {activeTrip.highlights.transit}
                  </dd>
                </div>
              </dl>

              <div className="mt-3.5 flex items-center justify-between border-t border-border-warm pt-3 text-xs">
                <span className="text-ink-muted">{activeTrip.groupBadge}</span>
                <Link
                  href="/login?mode=signup"
                  prefetch={false}
                  className="font-semibold text-accent-ink transition-colors hover:text-accent"
                >
                  Sign up to customize →
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive 3-Step "How It Works" Strip */}
        <section
          aria-label="How TripWeaver works"
          className="mt-14 border-t border-border-warm pt-10 sm:mt-16 sm:pt-12"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-serif text-2xl font-semibold tracking-tight text-ink">
              How it works
            </h2>
            <p className="text-xs text-ink-muted">
              Select a step to preview what TripWeaver prepares for you
            </p>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-3">
            {HOW_IT_WORKS_STEPS.map((step) => {
              const selected = step.id === activeStep.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  aria-expanded={selected}
                  onMouseEnter={() => setActiveStepId(step.id)}
                  onFocus={() => setActiveStepId(step.id)}
                  onClick={() => setActiveStepId(step.id)}
                  className={
                    selected
                      ? "cursor-pointer rounded-2xl border border-accent bg-accent-soft/45 p-5 text-left transition-all duration-200 active:scale-[0.99]"
                      : "cursor-pointer rounded-2xl border border-border-warm bg-surface p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong active:scale-[0.99]"
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-accent-ink">
                      {step.numberLabel}
                    </span>
                    <span className="rounded-full border border-border-warm bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink-muted">
                      {step.subtitle}
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-ink">
                    {step.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                    {step.summary}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Expandable Step Output Preview Card */}
          <div
            key={activeStep.id}
            className="tw-fade-in mt-4 rounded-2xl border border-border-warm bg-surface p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-warm pb-3.5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-ink">
                  Step {activeStep.numberLabel} Preview
                </p>
                <h3 className="font-serif text-lg font-semibold text-ink">
                  {activeStep.previewTitle}
                </h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeStep.badges.map((badge) => (
                  <span
                    key={badge.label}
                    className={
                      badge.tone === "accent"
                        ? "rounded-full border border-accent/25 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink"
                        : "rounded-full border border-border-warm bg-linen px-2.5 py-1 text-[11px] font-medium text-ink"
                    }
                  >
                    {badge.label}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
              {activeStep.rows.map((row) => (
                <div
                  key={row.label}
                  className="rounded-xl border border-border-warm bg-ivory px-3.5 py-2.5"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                    {row.label}
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink">
                    {row.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-border-warm bg-ivory">
        <div className="mx-auto max-w-6xl px-4 py-6 text-center text-xs font-medium text-ink-muted sm:px-6 lg:px-8">
          TripWeaver
        </div>
      </footer>
    </div>
  );
}
