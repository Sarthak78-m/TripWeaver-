export type KitchenType = "pure-veg" | "mixed-kitchen";

export type DestinationSource = "db" | "json" | "seed";

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface DestinationSpot {
  name: string;
  category: string;
  description?: string;
  coordinates?: Coordinates;
  durationHours?: number;
  kitchenType?: KitchenType;
  dietaryTags?: string[];
}

export interface DestinationRecord {
  slug: string;
  name: string;
  aliases: string[];
  region: string;
  state: string;
  country: string;
  summary: string;
  coordinates: Coordinates;
  kitchenType: KitchenType;
  dietaryTags: string[];
  amenities: string[];
  highlights: DestinationSpot[];
  dining: DestinationSpot[];
  bestTimeToVisit?: string;
  currency?: string;
  avgDailyCostPerPerson?: number;
  updatedAt: string;
}

export interface DestinationWithSource extends DestinationRecord {
  source: DestinationSource;
}

export interface DestinationQuery {
  q?: string;
  kitchenType?: KitchenType;
  dietary?: string[];
  includeSeedFallback?: boolean;
}

export interface DestinationUpsertInput {
  slug?: string;
  name: string;
  aliases?: string[];
  region?: string;
  state?: string;
  country?: string;
  summary?: string;
  coordinates: Coordinates;
  kitchenType: KitchenType;
  dietaryTags: string[];
  amenities?: string[];
  highlights?: DestinationSpot[];
  dining?: DestinationSpot[];
  bestTimeToVisit?: string;
  currency?: string;
  avgDailyCostPerPerson?: number;
}

export interface DestinationListResult {
  items: DestinationWithSource[];
  total: number;
  query: {
    q?: string;
    normalized?: string;
    kitchenType?: KitchenType;
    dietary?: string[];
  };
  sourcesUsed: DestinationSource[];
  fallbackApplied: boolean;
}

export interface DestinationLookupResult {
  destination: DestinationWithSource;
  source: DestinationSource;
  requestedSlug: string;
  matchedBy: "slug" | "alias" | "seed-fallback";
  fallbackApplied: boolean;
}

export interface DestinationUpsertResult {
  destination: DestinationWithSource;
  source: Exclude<DestinationSource, "seed">;
  created: boolean;
}

export interface DestinationDbAdapter {
  isAvailable?: () => boolean | Promise<boolean>;
  list?: (query?: DestinationQuery) => Promise<DestinationRecord[]>;
  getBySlug?: (slug: string) => Promise<DestinationRecord | null>;
  upsert?: (record: DestinationRecord) => Promise<{
    record: DestinationRecord;
    created: boolean;
  }>;
}
