import { z } from "zod";

export const KitchenTypeSchema = z.enum(["pure-veg", "mixed-kitchen"]);
export type KitchenType = z.infer<typeof KitchenTypeSchema>;

export const DestinationSourceSchema = z.enum(["db", "json", "seed"]);
export type DestinationSource = z.infer<typeof DestinationSourceSchema>;

export const AgentIdSchema = z.enum([
  "destination",
  "stays",
  "culinary",
  "mobility",
  "itinerary",
  "budget",
]);

export const AgentStatusSchema = z.enum([
  "pending",
  "running",
  "success",
  "conflict",
  "error",
]);

export const ConflictSeveritySchema = z.enum(["info", "warning", "blocking"]);

export const TripPaceSchema = z.enum(["relaxed", "balanced", "packed"]);

export const ConfidenceScoreSchema = z.number().finite().min(0).max(1);

export const CoordinatesSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .strict();

export const ConflictSchema = z
  .object({
    id: z.string().min(1),
    agentId: AgentIdSchema,
    severity: ConflictSeveritySchema,
    code: z.string().min(1),
    message: z.string().min(1),
    resolution: z.string().min(1).optional(),
  })
  .strict();

export const AgentProvenanceSchema = z
  .object({
    source: z.string().min(1),
    timestamp: z.string().min(1),
    confidence: ConfidenceScoreSchema.optional(),
    url: z.string().min(1).optional(),
  })
  .strict();

// --- Destination Agent ---

export const DestinationAttractionSchema = z
  .object({
    name: z.string().min(1),
    category: z.string().min(1),
    description: z.string().min(1),
    coordinates: CoordinatesSchema.optional(),
    durationHours: z.number().finite().positive().max(24),
  })
  .strict();

export const DestinationClusterSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    zone: z.string().min(1),
    center: CoordinatesSchema,
    estimatedDurationHours: z.number().finite().positive().max(24),
    bestWindow: z.string().min(1),
    attractions: z.array(DestinationAttractionSchema).min(1),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export const DestinationPayloadSchema = z
  .object({
    destination: z.string().min(1),
    slug: z.string().min(1),
    source: DestinationSourceSchema,
    fallbackApplied: z.boolean(),
    coordinates: CoordinatesSchema,
    region: z.string(),
    state: z.string(),
    country: z.string(),
    summary: z.string().min(1),
    bestTimeToVisit: z.string().min(1).optional(),
    kitchenType: KitchenTypeSchema,
    dietaryTags: z.array(z.string().min(1)),
    highlights: z.array(z.string().min(1)).min(1),
    clusters: z.array(DestinationClusterSchema).min(1),
    suitabilityNote: z.string().min(1),
    weatherAdvisory: z.string().min(1).optional(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export type DestinationPayload = z.infer<typeof DestinationPayloadSchema>;
export type DestinationCluster = z.infer<typeof DestinationClusterSchema>;
export type DestinationAttraction = z.infer<typeof DestinationAttractionSchema>;

// --- Culinary Agent ---

export const CulinaryDishSchema = z
  .object({
    name: z.string().min(1),
    mealType: z.enum(["breakfast", "lunch", "dinner", "snack"]),
    kitchenType: KitchenTypeSchema,
    dietaryTags: z.array(z.string().min(1)),
    crossContaminationNote: z.string().min(1),
    estimatedPricePerPerson: z.number().finite().nonnegative(),
  })
  .strict();

export const CulinaryVenueSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    category: z.string().min(1),
    description: z.string().min(1),
    coordinates: CoordinatesSchema.optional(),
    kitchenType: KitchenTypeSchema,
    dedicatedVegKitchen: z.boolean(),
    dietaryTags: z.array(z.string().min(1)),
    crossContaminationNote: z.string().min(1),
    recommendedMealSlots: z
      .array(z.enum(["breakfast", "lunch", "dinner", "snack"]))
      .min(1),
    dishes: z.array(CulinaryDishSchema).min(1),
    estimatedMealCostPerPerson: z.number().finite().nonnegative(),
    confidence: ConfidenceScoreSchema,
  })
  .strict()
  .superRefine((venue, ctx) => {
    if (venue.kitchenType === "mixed-kitchen" && venue.dedicatedVegKitchen) {
      ctx.addIssue({
        code: "custom",
        path: ["dedicatedVegKitchen"],
        message: "mixed-kitchen venue cannot claim dedicatedVegKitchen=true",
      });
    }
    for (let i = 0; i < venue.dishes.length; i++) {
      const dish = venue.dishes[i];
      if (
        venue.kitchenType === "mixed-kitchen" &&
        dish.kitchenType === "pure-veg"
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["dishes", i, "kitchenType"],
          message:
            "dish inside a mixed-kitchen venue cannot be labeled pure-veg",
        });
      }
      if (
        venue.kitchenType === "pure-veg" &&
        dish.kitchenType === "mixed-kitchen"
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["dishes", i, "kitchenType"],
          message:
            "pure-veg venue cannot contain a mixed-kitchen dish",
        });
      }
    }
  });

export const CulinaryPayloadSchema = z
  .object({
    destination: z.string().min(1),
    slug: z.string().min(1),
    source: DestinationSourceSchema,
    requestedDietary: z.array(z.string().min(1)),
    strictPureVegRequired: z.boolean(),
    kitchenTypeSummary: z
      .object({
        pureVegCount: z.number().int().nonnegative(),
        mixedKitchenCount: z.number().int().nonnegative(),
        dominantKitchenType: KitchenTypeSchema,
      })
      .strict(),
    venues: z.array(CulinaryVenueSchema).min(1),
    dailyCost: z.number().finite().nonnegative(),
    estimatedCost: z.number().finite().nonnegative(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export type CulinaryDish = z.infer<typeof CulinaryDishSchema>;
export type CulinaryVenue = z.infer<typeof CulinaryVenueSchema>;
export type CulinaryPayload = z.infer<typeof CulinaryPayloadSchema>;

// --- Mobility Agent ---

export const TransitWindowSchema = z
  .object({
    id: z.string().min(1),
    legType: z.enum(["outbound", "local", "return"]),
    label: z.string().min(1),
    departureWindow: z.string().min(1),
    arrivalWindow: z.string().min(1),
    mode: z.string().min(1),
    distanceKm: z.number().finite().nonnegative().nullable(),
    durationMinutes: z.number().int().positive(),
    bufferMinutes: z.number().int().nonnegative(),
    totalWindowMinutes: z.number().int().positive(),
    notes: z.string().min(1).optional(),
  })
  .strict();

export const MobilityRouteSchema = z
  .object({
    id: z.string().min(1),
    from: z.string().min(1),
    to: z.string().min(1),
    fromCoordinates: CoordinatesSchema.optional(),
    toCoordinates: CoordinatesSchema.optional(),
    distanceKm: z.number().finite().nonnegative().nullable(),
    estimatedDriveMinutes: z.number().int().nonnegative(),
    bufferMinutes: z.number().int().nonnegative(),
    totalMinutes: z.number().int().nonnegative(),
    recommendedWindow: z.string().min(1),
    mode: z.string().min(1),
    notes: z.string().min(1).optional(),
  })
  .strict();

export const TransitFareOptionSchema = z
  .object({
    mode: z.enum(["bus", "train", "flight", "car"]),
    label: z.string().min(1),
    operatorOrService: z.string().min(1),
    serviceClass: z.string().min(1),
    directAvailable: z.boolean(),
    nearestHub: z.string().min(1).optional(),
    hubTransferNote: z.string().min(1).optional(),
    departureWindow: z.string().min(1),
    arrivalWindow: z.string().min(1),
    durationMinutes: z.number().int().positive(),
    farePerGuestOneWay: z.number().finite().nonnegative(),
    farePerGuestRoundTrip: z.number().finite().nonnegative(),
    totalGroupRoundTrip: z.number().finite().nonnegative(),
    localTransferAllowance: z.number().finite().nonnegative(),
    totalTransitCost: z.number().finite().nonnegative(),
    currency: z.string().min(1),
    notes: z.string().min(1).optional(),
  })
  .strict();

export const MobilityPayloadSchema = z
  .object({
    origin: z.string().min(1),
    destination: z.string().min(1),
    slug: z.string().min(1),
    source: DestinationSourceSchema,
    destinationCoordinates: CoordinatesSchema,
    originCoordinates: CoordinatesSchema.nullable(),
    distanceFromOriginKm: z.number().finite().nonnegative().nullable(),
    vehicleCount: z.number().int().positive(),
    recommendedMode: z.string().min(1),
    requestedMode: z
      .enum(["any", "bus", "travels", "train", "flight", "car"])
      .optional(),
    selectedFareMode: z.enum(["bus", "train", "flight", "car"]).optional(),
    transitOptions: z.array(TransitFareOptionSchema).optional(),
    transitWindows: z.array(TransitWindowSchema).min(1),
    routes: z.array(MobilityRouteSchema).min(1),
    dailyCost: z.number().finite().nonnegative(),
    estimatedCost: z.number().finite().nonnegative(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export type TransitWindow = z.infer<typeof TransitWindowSchema>;
export type MobilityRoute = z.infer<typeof MobilityRouteSchema>;
export type TransitFareOptionSchemaType = z.infer<typeof TransitFareOptionSchema>;
export type MobilityPayload = z.infer<typeof MobilityPayloadSchema>;

// --- Itinerary Agent ---

export const ItineraryBlockSchema = z
  .object({
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    durationMinutes: z.number().int().positive(),
    bufferMinutes: z.number().int().nonnegative(),
    type: z.enum(["transit", "sightseeing", "meal", "stay", "leisure"]),
    title: z.string().min(1),
    location: z.string().min(1).optional(),
    kitchenType: KitchenTypeSchema.optional(),
    crossContaminationNote: z.string().min(1).optional(),
    notes: z.string().min(1).optional(),
  })
  .strict();

export const ItineraryDaySchema = z
  .object({
    day: z.number().int().positive(),
    title: z.string().min(1),
    clusterId: z.string().min(1).optional(),
    activities: z.array(z.string().min(1)).min(1),
    blocks: z.array(ItineraryBlockSchema).min(1),
    totalActiveMinutes: z.number().int().nonnegative(),
    weatherNote: z.string().min(1).optional(),
  })
  .strict();

export const ItineraryPayloadSchema = z
  .object({
    destination: z.string().min(1),
    slug: z.string().min(1),
    source: DestinationSourceSchema,
    pace: TripPaceSchema,
    totalDays: z.number().int().positive(),
    days: z.array(ItineraryDaySchema).min(1),
    summaryNote: z.string().min(1),
    weatherAdvisory: z.string().min(1).optional(),
    activityDaily: z.number().finite().nonnegative(),
    estimatedCost: z.number().finite().nonnegative(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export type ItineraryBlock = z.infer<typeof ItineraryBlockSchema>;
export type ItineraryDay = z.infer<typeof ItineraryDaySchema>;
export type ItineraryPayload = z.infer<typeof ItineraryPayloadSchema>;

// --- Generic AgentResponse Wrapper ---

export function createAgentResponseSchema<T extends z.ZodType>(
  payloadSchema: T
) {
  return z
    .object({
      agentId: AgentIdSchema,
      status: AgentStatusSchema,
      constraintsApplied: z.array(z.string()),
      payload: payloadSchema,
      conflicts: z.array(ConflictSchema),
      provenance: z.array(AgentProvenanceSchema),
    })
    .strict();
}

export function formatZodIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "<root>";
    return `${path}: ${issue.message}`;
  });
}

// --- LLM Draft Schemas (narrow enrichment slices merged safely) ---

export const DestinationEnrichmentSchema = z
  .object({
    suitabilityNote: z.string().min(1),
    bestTimeToVisit: z.string().min(1).optional(),
    clusterOverrides: z
      .array(
        z
          .object({
            id: z.string().min(1),
            name: z.string().min(1).optional(),
            zone: z.string().min(1).optional(),
            bestWindow: z.string().min(1).optional(),
          })
          .strict()
      )
      .optional(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export const CulinaryEnrichmentSchema = z
  .object({
    venues: z.array(CulinaryVenueSchema).min(1),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export const MobilityEnrichmentSchema = z
  .object({
    recommendedMode: z.string().min(1).optional(),
    routeNotes: z
      .array(
        z
          .object({
            id: z.string().min(1),
            notes: z.string().min(1),
          })
          .strict()
      )
      .optional(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();

export const ItineraryEnrichmentSchema = z
  .object({
    summaryNote: z.string().min(1),
    dayTitles: z
      .array(
        z
          .object({
            day: z.number().int().positive(),
            title: z.string().min(1),
          })
          .strict()
      )
      .optional(),
    confidence: ConfidenceScoreSchema,
  })
  .strict();
