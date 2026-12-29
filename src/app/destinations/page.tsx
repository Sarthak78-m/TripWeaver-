"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

type FilterKey =
  | "beachside"
  | "swimming-pool"
  | "pure-vegetarian"
  | "driveable-solapur-pune";

interface DestinationCardData {
  slug: string;
  name: string;
  state: string;
  region: string;
  tagline: string;
  description: string;
  bestSeason: string;
  recommendedDays: number;
  accessLabel: string;
  filters: FilterKey[];
  tags: string[];
  palette: {
    from: string;
    via: string;
    to: string;
    accent: string;
  };
  motif: "coast" | "river" | "mountain" | "forest" | "desert";
}

const DESTINATIONS: DestinationCardData[] = [
  {
    slug: "tarkarli",
    name: "Tarkarli",
    state: "Maharashtra",
    region: "Konkan Coast",
    tagline: "Clear turquoise coves, Sindhudurg heritage, and calm Malvani shores.",
    description:
      "A relaxed coastal stretch prized by families for gentle swimming waters, boat rides toward Sindhudurg Fort, and homestay-style hospitality with authentic vegetarian Konkan thalis.",
    bestSeason: "Oct – Mar",
    recommendedDays: 4,
    accessLabel: "~390 km from Solapur · ~475 km from Pune",
    filters: [
      "beachside",
      "swimming-pool",
      "pure-vegetarian",
      "driveable-solapur-pune",
    ],
    tags: ["Beachside", "Swimming Pool", "Pure Veg", "Driveable"],
    palette: {
      from: "#e9dfd1",
      via: "#f3eadf",
      to: "#dfccb7",
      accent: "#9e5128",
    },
    motif: "coast",
  },
  {
    slug: "rishikesh",
    name: "Rishikesh",
    state: "Uttarakhand",
    region: "Garhwal Foothills",
    tagline: "Sacred Ganga banks, sattvic cafes, and gentle riverfront promenades.",
    description:
      "One of India's strongest pure-vegetarian destinations, blending calm ashram neighborhoods, evening Ganga aarti at Triveni Ghat, suspension bridges, and easy day hikes for all ages.",
    bestSeason: "Sep – Nov, Feb – Apr",
    recommendedDays: 4,
    accessLabel: "Rail to Haridwar or flight to Dehradun (DED)",
    filters: ["pure-vegetarian"],
    tags: ["Pure Veg", "Riverfront", "Wellness", "Family"],
    palette: {
      from: "#ece4d8",
      via: "#f5eee3",
      to: "#e3d6c4",
      accent: "#753a19",
    },
    motif: "river",
  },
  {
    slug: "manali",
    name: "Manali",
    state: "Himachal Pradesh",
    region: "Kullu Valley",
    tagline: "Pine-lined valley stays, cedar temples, and crisp alpine viewpoints.",
    description:
      "Set beside the Beas River, Manali pairs easy town walks around Hadimba Temple and Old Manali with scenic excursions to Solang Valley, comfortable family resorts, and warming North Indian kitchens.",
    bestSeason: "Mar – Jun, Oct – Nov",
    recommendedDays: 5,
    accessLabel: "Flight to Bhuntar (KUU) or overnight bus/drive via Chandigarh",
    filters: ["swimming-pool", "pure-vegetarian"],
    tags: ["Swimming Pool", "Pure Veg", "Hills", "Heated Stays"],
    palette: {
      from: "#e6dfd4",
      via: "#f2ece2",
      to: "#d9cec0",
      accent: "#5a4d43",
    },
    motif: "mountain",
  },
  {
    slug: "coorg",
    name: "Coorg",
    state: "Karnataka",
    region: "Western Ghats",
    tagline: "Misty coffee estates, Kodava hospitality, and slow plantation mornings.",
    description:
      "Known as Kodagu, Coorg surrounds families with shaded coffee plantations, Abbey Falls, Dubare Elephant Camp, and pool-equipped estate resorts offering comforting vegetarian South Indian meals.",
    bestSeason: "Oct – Mar",
    recommendedDays: 4,
    accessLabel: "Flight to Mysuru/Kannur or scenic road trip via Hubballi",
    filters: ["swimming-pool", "pure-vegetarian"],
    tags: ["Swimming Pool", "Pure Veg", "Coffee Estates", "Nature"],
    palette: {
      from: "#e4ddd1",
      via: "#f0eae0",
      to: "#d7cebe",
      accent: "#85421f",
    },
    motif: "forest",
  },
  {
    slug: "ooty",
    name: "Ooty",
    state: "Tamil Nadu",
    region: "Nilgiri Hills",
    tagline: "Heritage toy trains, botanical lawns, and cool hillside lakes.",
    description:
      "A classic multi-generational hill station anchored by the Nilgiri Mountain Railway, landscaped gardens, tea factory visits, and classic vegetarian Udupi and Tamil dining across Charring Cross.",
    bestSeason: "Oct – Jun",
    recommendedDays: 4,
    accessLabel: "Flight to Coimbatore (CJB) + 3 hr ghat drive",
    filters: ["swimming-pool", "pure-vegetarian"],
    tags: ["Swimming Pool", "Pure Veg", "Toy Train", "Hills"],
    palette: {
      from: "#e8e2d7",
      via: "#f4eee5",
      to: "#ddd1c1",
      accent: "#753a19",
    },
    motif: "mountain",
  },
  {
    slug: "ladakh",
    name: "Ladakh",
    state: "Ladakh (UT)",
    region: "Trans-Himalaya",
    tagline: "High-altitude monasteries, stark azure lakes, and dramatic mountain passes.",
    description:
      "Built for travelers who appreciate deliberate acclimatization: Leh serves as a calm base for Shanti Stupa, Nubra Valley dunes, and Pangong Tso day or overnight loops with clear medical-pacing buffers.",
    bestSeason: "May – Sep",
    recommendedDays: 6,
    accessLabel: "Direct flight to Leh (IXL) recommended for families",
    filters: ["pure-vegetarian"],
    tags: ["Pure Veg", "High Altitude", "Monasteries", "Scenic"],
    palette: {
      from: "#e5ddd2",
      via: "#f1ebe0",
      to: "#d8c8b6",
      accent: "#9e5128",
    },
    motif: "mountain",
  },
  {
    slug: "kutch",
    name: "Kutch",
    state: "Gujarat",
    region: "Rann & Bhuj",
    tagline: "White salt plains, mirror-work craft villages, and warm Kutchi thalis.",
    description:
      "A vibrant winter journey anchored around Bhuj and Dhordo tent stays, featuring full-moon walks across the Great Rann, Rogan art studios, Mandvi beach excursions, and abundant pure-veg Gujarati feasts.",
    bestSeason: "Nov – Feb",
    recommendedDays: 4,
    accessLabel: "Flight or direct rail to Bhuj (BHJ)",
    filters: ["swimming-pool", "pure-vegetarian"],
    tags: ["Swimming Pool", "Pure Veg", "Jain Friendly", "Craft"],
    palette: {
      from: "#eee6d8",
      via: "#f7f1e7",
      to: "#e5d1bc",
      accent: "#9e5128",
    },
    motif: "desert",
  },
  {
    slug: "alibaug",
    name: "Alibaug",
    state: "Maharashtra",
    region: "Raigad Coast",
    tagline: "Easy weekend villas, palm-shaded beaches, and sea-fort ferries.",
    description:
      "An effortless coastal escape with spacious pool villas, quiet mornings at Nagaon and Kihim beaches, historic Kolaba Fort at low tide, and reliable homestyle vegetarian Maharashtrian meals.",
    bestSeason: "Oct – Mar",
    recommendedDays: 3,
    accessLabel: "~145 km from Pune · ~385 km from Solapur",
    filters: [
      "beachside",
      "swimming-pool",
      "pure-vegetarian",
      "driveable-solapur-pune",
    ],
    tags: ["Beachside", "Swimming Pool", "Pure Veg", "Driveable"],
    palette: {
      from: "#e8dfd2",
      via: "#f4ede2",
      to: "#decbb4",
      accent: "#85421f",
    },
    motif: "coast",
  },
  {
    slug: "ganpatipule",
    name: "Ganpatipule",
    state: "Maharashtra",
    region: "Ratnagiri Coast",
    tagline: "Sweeping golden sands, seaside temple serenity, and mango orchards.",
    description:
      "Ideal for relaxed family drives along the Konkan corridor, uniting the iconic shoreline Swayambhu Ganpati Temple with uncrowded beaches, clean pool resorts, and beloved modak-and-thali dining.",
    bestSeason: "Oct – Mar",
    recommendedDays: 3,
    accessLabel: "~340 km from Pune · ~375 km from Solapur",
    filters: [
      "beachside",
      "swimming-pool",
      "pure-vegetarian",
      "driveable-solapur-pune",
    ],
    tags: ["Beachside", "Swimming Pool", "Pure Veg", "Driveable"],
    palette: {
      from: "#ede3d4",
      via: "#f6efe4",
      to: "#e4ceb5",
      accent: "#9e5128",
    },
    motif: "coast",
  },
];

function SearchIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg
      width="14"
      height="14"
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

export default function DestinationsPage() {
  const [query, setQuery] = useState("");

  function clearAll() {
    setQuery("");
  }

  const filteredDestinations = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return DESTINATIONS.filter((dest) => {
      if (!normalized) return true;
      const haystack = [
        dest.name,
        dest.state,
        dest.region,
        dest.tagline,
        dest.description,
        dest.accessLabel,
        ...dest.tags,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalized);
    });
  }, [query]);

  const hasFilters = query.trim().length > 0;

  return (
    <main className="min-h-[calc(100vh-11rem)] bg-ivory px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        {/* Header */}
        <section className="flex flex-col gap-5 border-b border-border-warm pb-7 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full border border-border-warm bg-accent-soft px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-ink">
              Destination Catalog
            </span>
            <h1 className="mt-3 font-serif text-3xl font-semibold tracking-tight text-ink sm:text-4xl lg:text-[2.6rem] lg:leading-[1.1]">
              Where should TripWeaver plan next?
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-secondary sm:text-[15px]">
              Browse curated Indian family getaways with stays, pure vegetarian
              dining, easy route access, and balanced day-by-day pacing.
            </p>
          </div>

          {/* Matching Regions Summary */}
          <div className="tw-agent-card flex shrink-0 items-center gap-4 rounded-2xl px-4 py-3.5 sm:px-5">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted">
                Matching Regions
              </p>
              <p className="mt-0.5 font-serif text-2xl font-semibold text-ink">
                {filteredDestinations.length}
                <span className="text-base font-normal text-ink-muted">
                  {" "}
                  of {DESTINATIONS.length}
                </span>
              </p>
            </div>
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section
          aria-label="Filter destinations"
          className="tw-surface-card mt-6 rounded-2xl p-4 sm:p-5"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-ink-muted">
                <SearchIcon />
              </span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search destinations, regions, states, or features (e.g. Konkan, Tarkarli, Jain)..."
                aria-label="Search destinations"
                className="block w-full rounded-xl border border-border-strong bg-surface py-2.5 pl-10 pr-4 text-sm text-ink placeholder:text-ink-muted/75 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            {hasFilters ? (
              <button
                type="button"
                onClick={clearAll}
                className="shrink-0 cursor-pointer rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-linen hover:text-ink"
              >
                Clear Search
              </button>
            ) : null}
          </div>
        </section>

        {/* Destination Card Grid */}
        {filteredDestinations.length === 0 ? (
          <section className="tw-surface-card mt-8 rounded-2xl px-6 py-12 text-center">
            <h2 className="font-serif text-2xl font-semibold text-ink">
              No destinations match that search
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-ink-secondary">
              Try clearing your search to view all {DESTINATIONS.length} curated
              regions.
            </p>
            <button
              type="button"
              onClick={clearAll}
              className="mt-5 cursor-pointer rounded-xl bg-espresso px-5 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
            >
              Show All Destinations
            </button>
          </section>
        ) : (
          <section
            aria-label="Destinations"
            className="mt-7 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
          >
            {filteredDestinations.map((dest) => (
              <article
                key={dest.slug}
                className="tw-surface-card group flex h-full flex-col overflow-hidden rounded-2xl transition-colors hover:border-border-strong"
              >
                {/* Destination Image Header */}
                <div className="relative h-44 w-full overflow-hidden rounded-t-2xl border-b border-border-warm bg-linen">
                  <img
                    src={`/images/destinations/${dest.slug}.jpg`}
                    alt={`${dest.name}, ${dest.state} — ${dest.region}`}
                    className="h-full w-full rounded-t-2xl object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-espresso/65 via-espresso/15 to-transparent"
                    aria-hidden="true"
                  />
                  <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3.5">
                    <span className="rounded-full border border-border-warm bg-surface/90 px-2.5 py-0.5 text-[11px] font-semibold text-ink-secondary backdrop-blur-sm">
                      {dest.region}
                    </span>
                  </div>
                  <div className="absolute bottom-3 left-4 right-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ivory drop-shadow-sm">
                      {dest.state}
                    </p>
                  </div>
                </div>

                {/* Card Body */}
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-serif text-2xl font-semibold tracking-tight text-ink">
                      {dest.name}
                    </h2>
                    <span className="shrink-0 text-xs font-medium text-ink-muted">
                      {dest.bestSeason}
                    </span>
                  </div>

                  <p className="mt-1.5 text-sm font-medium leading-snug text-ink-secondary">
                    {dest.tagline}
                  </p>

                  <p className="mt-2.5 text-xs leading-relaxed text-ink-muted">
                    {dest.description}
                  </p>

                  {/* Amenity / Filter Tags */}
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {dest.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-border-warm bg-linen/75 px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  {/* Footer Meta + CTA */}
                  <div className="mt-auto pt-4">
                    <div className="flex items-center justify-between gap-2 border-t border-border-warm pt-3.5 text-[11px] text-ink-muted">
                      <span>{dest.recommendedDays} Days ideal</span>
                      <span className="truncate">{dest.accessLabel}</span>
                    </div>

                    <Link
                      href={`/destinations/${dest.slug}`}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-espresso px-4 py-2.5 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
                    >
                      <span>View Details</span>
                      <ArrowRightIcon />
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
