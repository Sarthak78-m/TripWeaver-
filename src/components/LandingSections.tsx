"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

function Reveal({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`tw-reveal ${visible ? "tw-visible" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

function TripWeaverFooterLogo() {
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
        fill="rgba(249,246,240,0.08)"
        stroke="rgba(249,246,240,0.22)"
        strokeWidth="1"
      />
      <path
        d="M11 9.5L26.5 25M9.5 14L22 26.5M14 9.5L26.5 22"
        stroke="#F1EBE0"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M25 9.5L9.5 25M26.5 14L14 26.5M22 9.5L9.5 22"
        stroke="#D48454"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle
        cx="18"
        cy="18"
        r="2.2"
        fill="#231B16"
        stroke="#F9F6F0"
        strokeWidth="1.4"
      />
    </svg>
  );
}

export function HeroSection({
  onStartPlanning,
}: {
  onStartPlanning: () => void;
}) {
  return (
    <section
      id="hero"
      className="relative overflow-hidden bg-ivory"
      aria-label="Hero"
    >
      {/* Background Photograph */}
      <div className="relative min-h-[500px] sm:min-h-[560px] lg:min-h-[600px]">
        <img
          src="/images/landing/hero-amalfi.jpg"
          alt="Sunlit Amalfi Coast and Positano village overlooking turquoise Mediterranean waters and mountains"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />

        {/* Subtle ivory left-to-right overlay for readable editorial serif typography */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#F9F6F0]/95 via-[#F9F6F0]/78 to-[#F9F6F0]/10"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#F9F6F0]/25 via-transparent to-[#F9F6F0]/65"
        />

        <div className="relative mx-auto flex max-w-7xl flex-col justify-between px-4 pb-28 pt-12 sm:px-6 sm:pb-32 sm:pt-16 lg:min-h-[600px] lg:flex-row lg:items-center lg:px-8 lg:pb-36 lg:pt-14">
          {/* Left Hero Copy */}
          <div className="max-w-xl">
            <p className="tw-hero-enter text-[11px] font-semibold uppercase tracking-[0.22em] text-accent-ink">
              AI-Powered Travel Planning
            </p>

            <h1 className="tw-hero-enter-delay-1 mt-4 font-serif text-[2.65rem] font-medium leading-[1.06] tracking-[-0.02em] text-ink sm:text-[3.5rem] lg:text-[4.15rem]">
              Your Journey,
              <br />
              Coordinated by
              <br />
              <span className="italic text-ink">Intelligence.</span>
            </h1>

            <p className="tw-hero-enter-delay-2 mt-4 font-serif text-[17px] font-medium text-ink sm:text-[18.5px]">
              One Request. Multiple Travel Agents. One Seamless Journey.
            </p>

            <p className="tw-hero-enter-delay-2 mt-3 max-w-lg text-[14.5px] leading-[1.7] text-ink-secondary sm:text-[15.5px]">
              Discover a smarter way to travel. TripWeaver brings intelligent
              travel specialists together to coordinate destinations,
              accommodation, dining, transport and itineraries into one
              personalized experience.
            </p>

            <div className="tw-hero-enter-delay-2 mt-7 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={onStartPlanning}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-accent px-6 py-3 text-[14px] font-semibold text-ivory shadow-sm transition-all hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-md"
              >
                <span>Start Planning</span>
                <span aria-hidden="true">→</span>
              </button>

              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 rounded-full border border-ink/20 bg-ivory/80 px-5 py-3 text-[14px] font-medium text-ink backdrop-blur-xs transition-all hover:border-ink/40 hover:bg-surface"
              >
                <span>Explore How It Works</span>
                <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>

          {/* Right Decorative Handwritten Callout + Travel Path */}
          <div
            aria-hidden="true"
            className="tw-float-gentle pointer-events-none relative mt-10 hidden select-none lg:mt-0 lg:flex lg:flex-col lg:items-end lg:self-start lg:pr-4 lg:pt-8"
          >
            <div className="relative rounded-full bg-ivory/45 px-5 py-2 backdrop-blur-[2px]">
              <p
                style={{ fontFamily: "var(--font-hand)" }}
                className="text-[2rem] leading-none font-semibold text-ink drop-shadow-[0_1px_10px_rgba(249,246,240,0.9)] -rotate-6"
              >
                Dream. Plan. Travel.
              </p>
            </div>
            <svg
              width="210"
              height="68"
              viewBox="0 0 210 68"
              fill="none"
              className="-mt-1 mr-4 text-ink/70 drop-shadow-[0_1px_6px_rgba(249,246,240,0.9)]"
            >
              <path
                d="M12 52C52 18 118 8 176 28"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray="5 5"
                strokeLinecap="round"
              />
              <g transform="translate(178, 17) rotate(16)">
                <path
                  d="M0 10L20 0L12 18L9 11L0 10Z"
                  fill="#9E5128"
                  stroke="#F9F6F0"
                  strokeWidth="0.8"
                />
              </g>
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
}

const FEATURED_DESTINATIONS = [
  {
    name: "Tarkarli",
    description: "Crystal clear waters & serene beaches.",
    image: "/images/destinations/tarkarli.jpg",
    href: "/destinations/tarkarli",
  },
  {
    name: "Manali",
    description: "Snowy escapes & adventure trails.",
    image: "/images/destinations/manali.jpg",
    href: "/destinations/manali",
  },
  {
    name: "Rishikesh",
    description: "Spiritual vibes & adventure sports.",
    image: "/images/destinations/rishikesh.jpg",
    href: "/destinations/rishikesh",
  },
  {
    name: "Goa",
    description: "Sun, sand & vibrant life.",
    image: "/images/landing/dest-goa.jpg",
    href: "/?destination=Goa#plan-trip",
  },
  {
    name: "Coorg",
    description: "Coffee estates & green landscapes.",
    image: "/images/destinations/coorg.jpg",
    href: "/destinations/coorg",
  },
  {
    name: "Ooty",
    description: "Cool hills & lush gardens.",
    image: "/images/destinations/ooty.jpg",
    href: "/destinations/ooty",
  },
] as const;

export function FeaturedDestinationsSection() {
  return (
    <section
      id="explore"
      className="border-b border-border-warm bg-linen/40 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-ink">
                Curated Destinations
              </p>
              <h2 className="mt-2 font-serif text-[2rem] font-medium tracking-[-0.015em] text-ink sm:text-[2.5rem]">
                Find Your Next Destination.
              </h2>
            </div>

            <Link
              href="/destinations"
              prefetch={false}
              className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-accent-ink transition-colors hover:text-accent"
            >
              <span>Explore All Destinations</span>
              <span aria-hidden="true">→</span>
            </Link>
          </div>

          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6 lg:gap-4">
            {FEATURED_DESTINATIONS.map((dest) => (
              <Link
                key={dest.name}
                href={dest.href}
                prefetch={false}
                className="group flex h-full flex-col overflow-hidden rounded-2xl border border-border-warm bg-surface shadow-[0_2px_10px_rgba(35,27,22,0.04)] transition-all duration-300 hover:-translate-y-1 hover:border-border-strong hover:shadow-[0_12px_28px_rgba(35,27,22,0.09)]"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-linen">
                  <img
                    src={dest.image}
                    alt={`${dest.name} landscape`}
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                  />
                </div>
                <div className="flex flex-1 flex-col justify-between p-3.5">
                  <div>
                    <h3 className="font-serif text-[17px] font-semibold leading-snug text-ink">
                      {dest.name}
                    </h3>
                    <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">
                      {dest.description}
                    </p>
                  </div>
                  <div className="mt-3 flex justify-end">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full border border-border-warm bg-ivory text-ink-secondary transition-colors group-hover:border-accent group-hover:bg-accent group-hover:text-ivory">
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M5 12h14M13 6l6 6-6 6" />
                      </svg>
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const PREFERENCE_CARDS = [
  {
    label: "Budget Friendly or Premium",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M20 7H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z" />
        <circle cx="12" cy="13" r="2.2" />
      </svg>
    ),
  },
  {
    label: "Any Number of Travellers",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
        <circle cx="17" cy="9" r="2.2" />
        <path d="M17 14c2.4 0 4 1.6 4 4" />
      </svg>
    ),
  },
  {
    label: "Flexible Duration",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18" />
      </svg>
    ),
  },
  {
    label: "Any Transport (Flight, Train, Bus)",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
      </svg>
    ),
  },
  {
    label: "Your Stay Choice (Hotel, Resort)",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 21h18M5 21V7l7-4 7 4v14" />
        <path d="M9 11h2M13 11h2M9 15h2M13 15h2" />
      </svg>
    ),
  },
  {
    label: "Dietary Preferences (Veg, Jain, etc.)",
    icon: (
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 21c4.5 0 8-3.4 8-8 0-5-5-9-8-10-3 1-8 5-8 10 0 4.6 3.5 8 8 8Z" />
        <path d="M12 21v-9" />
      </svg>
    ),
  },
] as const;

export function PersonalizedTravelSection({
  onStartPlanning,
}: {
  onStartPlanning: () => void;
}) {
  return (
    <section className="border-b border-border-warm bg-ivory py-16 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10">
          {/* Left Copy */}
          <div className="lg:col-span-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-ink">
              Your Preferences. Your Journey.
            </p>
            <h2 className="mt-3 font-serif text-[2.1rem] font-medium leading-[1.12] tracking-[-0.015em] text-ink sm:text-[2.6rem]">
              Travel Your Way
            </h2>
            <p className="mt-4 text-[15px] leading-[1.7] text-ink-secondary">
              From budget to amenities, set your preferences and let TripWeaver
              craft the perfect trip for you.
            </p>
            <div className="mt-7">
              <button
                type="button"
                onClick={onStartPlanning}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-accent px-6 py-3 text-[14px] font-semibold text-ivory shadow-xs transition-all hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-md"
              >
                <span>Create Your Travel Plan</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          {/* Right Preference Cards + Overlapping Polaroid */}
          <div className="relative lg:col-span-8">
            <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:col-span-7">
                {PREFERENCE_CARDS.map((card) => (
                  <div
                    key={card.label}
                    className="tw-agent-card flex items-center gap-3 rounded-2xl px-4 py-3.5"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-linen text-accent-ink">
                      {card.icon}
                    </span>
                    <span className="text-[13.5px] font-medium leading-snug text-ink">
                      {card.label}
                    </span>
                  </div>
                ))}
              </div>

              {/* Decorative tilted printed photograph */}
              <div className="relative flex justify-center md:col-span-5 md:-ml-4">
                <figure className="tw-polaroid relative w-full max-w-[290px] rotate-[3deg] rounded-sm p-2.5 pb-10 transition-transform duration-300 hover:rotate-[1deg]">
                  <div className="aspect-[4/3] overflow-hidden bg-linen">
                    <img
                      src="/images/landing/explore-polaroid.jpg"
                      alt="Scenic coastal road overlooking a turquoise cove and palms"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <figcaption
                    style={{ fontFamily: "var(--font-hand)" }}
                    className="mt-2.5 text-center text-[1.75rem] font-semibold leading-none text-ink-secondary"
                  >
                    Explore More...
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const SAMPLE_CHIPS = [
  "Beachside Stay",
  "Swimming Pool",
  "Veg Food",
  "Minimal Travel",
] as const;

export function SampleItinerarySection({
  onViewFullItinerary,
}: {
  onViewFullItinerary: () => void;
}) {
  return (
    <section className="border-b border-border-warm bg-linen/45 py-16 sm:py-20 lg:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14">
          {/* Left Tilted Tarkarli Beach Photo Frame */}
          <div className="flex justify-center lg:col-span-5">
            <figure className="tw-polaroid w-full max-w-[410px] -rotate-[2deg] rounded-sm p-3 pb-10 transition-transform duration-300 hover:rotate-0">
              <div className="aspect-[4/3] overflow-hidden bg-linen">
                <img
                  src="/images/destinations/tarkarli.jpg"
                  alt="Tarkarli beach coastline with clear waters and palms"
                  className="h-full w-full object-cover"
                />
              </div>
              <figcaption className="mt-3 flex items-center justify-between px-1 text-xs text-ink-muted">
                <span
                  style={{ fontFamily: "var(--font-hand)" }}
                  className="text-[1.4rem] font-semibold leading-none text-ink-secondary"
                >
                  Tarkarli Coast, Maharashtra
                </span>
                <span className="uppercase tracking-[0.14em] text-[10px] font-semibold text-ink-muted">
                  Illustrative
                </span>
              </figcaption>
            </figure>
          </div>

          {/* Right Editorial Copy + Journey Overview Card */}
          <div className="lg:col-span-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-ink">
              Sample Itinerary
            </p>
            <h2 className="mt-3 font-serif text-[2rem] font-medium leading-[1.12] tracking-[-0.015em] text-ink sm:text-[2.6rem]">
              From One Request to a Complete Journey.
            </h2>
            <p className="mt-4 max-w-xl text-[15px] leading-[1.7] text-ink-secondary">
              A 3 Days / 2 Nights trip from Solapur to Tarkarli with beachside
              stay, swimming pool and pure vegetarian dining.
            </p>
            <p className="mt-2 text-xs text-ink-muted">
              Illustrative sample itinerary. Actual stay availability and
              pricing depend on travel dates.
            </p>

            {/* Preference Chips */}
            <div className="mt-5 flex flex-wrap gap-2">
              {SAMPLE_CHIPS.map((chip) => (
                <span
                  key={chip}
                  className="inline-flex items-center rounded-full border border-border-strong/70 bg-surface px-3.5 py-1.5 text-[12.5px] font-medium text-ink"
                >
                  {chip}
                </span>
              ))}
            </div>

            {/* Separate Journey Overview Card */}
            <div className="tw-surface-card mt-7 flex flex-col gap-5 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div className="flex flex-wrap items-center gap-6 sm:gap-8">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                    Duration
                  </p>
                  <p className="mt-0.5 font-serif text-[1.25rem] font-semibold text-ink">
                    3 Days / 2 Nights
                  </p>
                </div>
                <div className="hidden h-9 w-px bg-border-warm sm:block" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                    Group Size
                  </p>
                  <p className="mt-0.5 font-serif text-[1.25rem] font-semibold text-ink">
                    5 Travellers
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onViewFullItinerary}
                className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-espresso px-5 py-2.5 text-[13.5px] font-semibold text-ivory transition-colors hover:bg-espresso-hover"
              >
                <span>View Full Itinerary</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

const WHY_CHOOSE_ITEMS = [
  {
    title: "AI-Powered Travel Planning",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 3l1.8 4.8L18.5 9.5l-4.7 1.7L12 16l-1.8-4.8L5.5 9.5l4.7-1.7L12 3Z" />
        <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z" />
      </svg>
    ),
  },
  {
    title: "Multiple Specialized Agents",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="3" />
        <circle cx="5" cy="6" r="2" />
        <circle cx="19" cy="6" r="2" />
        <circle cx="5" cy="18" r="2" />
        <circle cx="19" cy="18" r="2" />
        <path d="M6.7 7.4L9.8 10M17.3 7.4L14.2 10M6.7 16.6L9.8 14M17.3 16.6L14.2 14" />
      </svg>
    ),
  },
  {
    title: "Personalized Recommendations",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10Z" />
      </svg>
    ),
  },
  {
    title: "Smart Budget Planning",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 19h16M7 15v-4M12 15V7M17 15v-6" />
      </svg>
    ),
  },
  {
    title: "Unified Travel Itinerary",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path d="M9 12h6M9 16h4" />
      </svg>
    ),
  },
  {
    title: "Simplified Decisions",
    icon: (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.5l2.3 2.3 4.7-5.1" />
      </svg>
    ),
  },
] as const;

export function WhyChooseSection() {
  return (
    <section
      id="how-it-works"
      className="border-b border-border-warm bg-ivory py-14 sm:py-16"
    >
      <div id="about" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          {/* Left Copy */}
          <div className="lg:col-span-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-ink">
              Why Choose TripWeaver
            </p>
            <h2 className="mt-2.5 font-serif text-[1.95rem] font-medium leading-[1.15] tracking-[-0.015em] text-ink sm:text-[2.25rem]">
              Travel Planning,
              <br />
              Without the Complexity.
            </h2>
            <p className="mt-3 text-[14.5px] leading-relaxed text-ink-secondary">
              Let intelligent coordination handle the details while you enjoy
              the journey.
            </p>
            <div className="mt-5">
              <a
                href="#plan-trip"
                className="inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-4.5 py-2 text-[13.5px] font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft/40 hover:text-accent-ink"
              >
                <span>Discover More</span>
                <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>

          {/* Right 6 Horizontal Feature Highlights */}
          <div className="lg:col-span-8">
            <div className="grid grid-cols-2 gap-y-6 rounded-2xl border border-border-warm bg-surface p-5 sm:grid-cols-3 lg:grid-cols-6 lg:gap-0 lg:px-2 lg:py-6">
              {WHY_CHOOSE_ITEMS.map((item, idx) => (
                <div
                  key={item.title}
                  className={`flex flex-col items-center px-3 text-center ${
                    idx > 0 ? "lg:border-l lg:border-border-warm" : ""
                  }`}
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-linen text-accent-ink">
                    {item.icon}
                  </span>
                  <p className="mt-3 text-[12px] font-medium leading-snug text-ink">
                    {item.title}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function FinalCtaBanner({
  onStartPlanning,
}: {
  onStartPlanning: () => void;
}) {
  return (
    <section
      aria-label="Start planning your next adventure"
      className="relative overflow-hidden bg-espresso py-20 sm:py-24 lg:py-28"
    >
      <img
        src="/images/landing/cta-mountain-sunset.jpg"
        alt="Traveller standing on a mountain viewpoint overlooking misty peaks at sunset"
        className="absolute inset-0 h-full w-full object-cover object-center"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#1E1612]/80 via-[#231B16]/58 to-[#231B16]/48"
      />

      <Reveal className="relative mx-auto max-w-3xl px-4 text-center sm:px-6 lg:px-8">
        <h2 className="font-serif text-[2.25rem] font-medium leading-[1.12] tracking-[-0.015em] text-[#F9F6F0] sm:text-[3rem]">
          Your Next Adventure Starts Here.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-[#F1EBE0]/90 sm:text-[16px]">
          Tell TripWeaver what you are looking for. Let intelligent travel
          coordination bring your journey together.
        </p>
        <div className="mt-8">
          <button
            type="button"
            onClick={onStartPlanning}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-accent px-7 py-3.5 text-[14.5px] font-semibold text-[#F9F6F0] shadow-lg transition-all hover:-translate-y-0.5 hover:bg-accent-hover"
          >
            <span>Plan My Journey</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </Reveal>
    </section>
  );
}

export function SiteFooter() {
  return (
    <footer className="bg-[#1E1612] text-[#F1EBE0]">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-12">
          {/* Brand Column */}
          <div className="lg:col-span-4">
            <Link
              href="/"
              prefetch={false}
              className="inline-flex items-center gap-2.5"
            >
              <TripWeaverFooterLogo />
              <span className="font-serif text-[22px] font-semibold tracking-tight text-[#F9F6F0]">
                TripWeaver
              </span>
            </Link>
            <p className="mt-3 max-w-xs text-[13.5px] leading-relaxed text-[#D7CBB9]">
              One request. Multiple travel agents. One seamless journey.
            </p>
          </div>

          {/* Platform */}
          <div className="lg:col-span-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#D7CBB9]/80">
              Platform
            </h3>
            <ul className="mt-4 space-y-2.5 text-[13.5px]">
              <li>
                <a
                  href="#explore"
                  className="text-[#F1EBE0]/85 transition-colors hover:text-[#F9F6F0]"
                >
                  Explore
                </a>
              </li>
              <li>
                <a
                  href="#how-it-works"
                  className="text-[#F1EBE0]/85 transition-colors hover:text-[#F9F6F0]"
                >
                  How It Works
                </a>
              </li>
            </ul>
          </div>

          {/* Destinations */}
          <div className="lg:col-span-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#D7CBB9]/80">
              Destinations
            </h3>
            <ul className="mt-4 space-y-2.5 text-[13.5px]">
              {FEATURED_DESTINATIONS.map((dest) => (
                <li key={dest.name}>
                  <Link
                    href={dest.href}
                    prefetch={false}
                    className="text-[#F1EBE0]/85 transition-colors hover:text-[#F9F6F0]"
                  >
                    {dest.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* About */}
          <div className="lg:col-span-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#D7CBB9]/80">
              About
            </h3>
            <ul className="mt-4 space-y-2.5 text-[13.5px] text-[#F1EBE0]/80">
              <li>
                <a
                  href="#about"
                  className="transition-colors hover:text-[#F9F6F0]"
                >
                  Contact
                </a>
              </li>
              <li>
                <span className="cursor-default text-[#D7CBB9]/75">
                  Privacy Policy
                </span>
              </li>
              <li>
                <span className="cursor-default text-[#D7CBB9]/75">
                  Terms &amp; Conditions
                </span>
              </li>
            </ul>
          </div>

          {/* Follow Us */}
          <div className="lg:col-span-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#D7CBB9]/80">
              Follow Us
            </h3>
            <ul className="mt-4 space-y-2.5 text-[13.5px] text-[#D7CBB9]/75">
              <li>Instagram</li>
              <li>LinkedIn</li>
              <li>X</li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-[#F1EBE0]/12 pt-6 text-[12px] text-[#D7CBB9]/70 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} TripWeaver. All rights reserved.</p>
          <p>AI-Powered Multi-Agent Travel Planning</p>
        </div>
      </div>
    </footer>
  );
}
