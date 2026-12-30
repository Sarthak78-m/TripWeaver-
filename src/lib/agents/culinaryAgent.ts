import { normalizeText, toSlug } from "../../data/destinationRepo";
import type { DestinationSpot, KitchenType } from "../../data/types";
import type {
  AgentProvenance,
  AgentResponse,
  Conflict,
  TripRequest,
} from "../types";
import {
  callStructuredLlm,
  resolveDestinationContext,
  type AgentRuntimeOptions,
  type ResolvedDestinationContext,
} from "./llmClient";
import {
  CulinaryEnrichmentSchema,
  CulinaryPayloadSchema,
  type CulinaryDish,
  type CulinaryPayload,
  type CulinaryVenue,
} from "./schemas";

const CULINARY_AGENT_VERSION = "2.2.0";

const PURE_VEG_NOTE =
  "Dedicated pure-veg kitchen; no non-veg meat, fish, or egg handled on site.";
const MIXED_KITCHEN_NOTE =
  "Shared mixed kitchen; veg and non-veg dishes may share prep surfaces, oil, or utensils. Request separate cookware and confirm strictly before ordering.";

function normalizeDietaryList(input: TripRequest["dietary"]): string[] {
  const raw = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const slug = toSlug(item);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out.length > 0 ? out : ["veg"];
}

function requiresStrictPureVeg(dietary: string[]): boolean {
  return dietary.some((tag) =>
    ["pure-veg", "strict-veg", "jain", "satvik"].includes(tag)
  );
}

function buildCrossContaminationNote(
  kitchenType: KitchenType,
  dietaryTags: string[]
): string {
  if (kitchenType === "pure-veg") {
    const jainReady = dietaryTags.includes("jain");
    return jainReady
      ? `${PURE_VEG_NOTE} Separate no-onion/no-garlic Jain prep available on request.`
      : PURE_VEG_NOTE;
  }
  return MIXED_KITCHEN_NOTE;
}

function resolveGroundedSpotKitchen(
  spot: DestinationSpot | undefined,
  destinationKitchenType: KitchenType
): KitchenType {
  // Never default a spot inside a mixed-kitchen destination to pure-veg.
  if (spot?.kitchenType === "pure-veg" || spot?.kitchenType === "mixed-kitchen") {
    return spot.kitchenType;
  }
  return destinationKitchenType;
}

function buildDefaultDishes(
  destinationSlug: string,
  kitchenType: KitchenType,
  dietaryTags: string[],
  baseMealCost: number
): CulinaryDish[] {
  const note = buildCrossContaminationNote(kitchenType, dietaryTags);
  const tagSet = Array.from(new Set(dietaryTags));

  if (destinationSlug === "tarkarli") {
    return [
      {
        name: "Kanda Poha & Kokam Sharbat",
        mealType: "breakfast",
        kitchenType,
        dietaryTags: tagSet.filter((t) => t !== "jain"),
        crossContaminationNote: note,
        estimatedPricePerPerson: Math.round(baseMealCost * 0.6),
      },
      {
        name: "Malvani Pure-Veg Thali with Solkadhi",
        mealType: "lunch",
        kitchenType,
        dietaryTags: tagSet,
        crossContaminationNote: note,
        estimatedPricePerPerson: baseMealCost,
      },
      {
        name: "Ghavan & Coconut Vegetable Curry",
        mealType: "dinner",
        kitchenType,
        dietaryTags: tagSet,
        crossContaminationNote: note,
        estimatedPricePerPerson: Math.round(baseMealCost * 0.9),
      },
    ];
  }

  return [
    {
      name:
        kitchenType === "pure-veg"
          ? "Regional Pure-Veg Breakfast Platter"
          : "Regional Breakfast Platter (Veg Option)",
      mealType: "breakfast",
      kitchenType,
      dietaryTags: tagSet,
      crossContaminationNote: note,
      estimatedPricePerPerson: Math.round(baseMealCost * 0.65),
    },
    {
      name:
        kitchenType === "pure-veg"
          ? "Traditional Pure-Veg Thali"
          : "Local Veg Thali (Shared Kitchen)",
      mealType: "lunch",
      kitchenType,
      dietaryTags: tagSet,
      crossContaminationNote: note,
      estimatedPricePerPerson: baseMealCost,
    },
    {
      name:
        kitchenType === "pure-veg"
          ? "Light Coastal / Regional Veg Dinner"
          : "Seasonal Veg Entree (Shared Kitchen)",
      mealType: "dinner",
      kitchenType,
      dietaryTags: tagSet,
      crossContaminationNote: note,
      estimatedPricePerPerson: Math.round(baseMealCost * 0.95),
    },
  ];
}

function buildFallbackVenues(
  ctx: ResolvedDestinationContext,
  requestedDietary: string[]
): CulinaryVenue[] {
  const { destination, source } = ctx;
  const strictVeg = requiresStrictPureVeg(requestedDietary);
  const baseMealCost = strictVeg ? 340 : 390;
  const confidence = source === "db" ? 0.91 : source === "json" ? 0.86 : 0.82;

  const spots: DestinationSpot[] =
    destination.dining.length > 0
      ? destination.dining
      : [
          {
            name: `${destination.name} Central Kitchen`,
            category: "restaurant",
            description: `Primary dining venue in ${destination.name}.`,
            coordinates: destination.coordinates,
            kitchenType: destination.kitchenType,
            dietaryTags: destination.dietaryTags,
          },
          {
            name: `${destination.name} Family Dining Hall`,
            category: "restaurant",
            description: `Family-oriented meal stop near central ${destination.name}.`,
            coordinates: destination.coordinates,
            kitchenType: destination.kitchenType,
            dietaryTags: destination.dietaryTags,
          },
        ];

  return spots.map((spot, idx) => {
    const kitchenType = resolveGroundedSpotKitchen(
      spot,
      destination.kitchenType
    );
    const dietaryTags =
      spot.dietaryTags && spot.dietaryTags.length > 0
        ? spot.dietaryTags
        : destination.dietaryTags;
    const note = buildCrossContaminationNote(kitchenType, dietaryTags);
    const dishes = buildDefaultDishes(
      destination.slug,
      kitchenType,
      dietaryTags,
      baseMealCost + idx * 30
    );

    return {
      id: `${destination.slug}-venue-${idx + 1}`,
      name: spot.name,
      category: spot.category || "restaurant",
      description:
        spot.description?.trim() ||
        `Local dining venue in ${destination.name} (${kitchenType}).`,
      ...(spot.coordinates ? { coordinates: spot.coordinates } : {}),
      kitchenType,
      dedicatedVegKitchen: kitchenType === "pure-veg",
      dietaryTags,
      crossContaminationNote: note,
      recommendedMealSlots: ["breakfast", "lunch", "dinner"],
      dishes,
      estimatedMealCostPerPerson: baseMealCost + idx * 30,
      confidence,
    };
  });
}

/**
 * Prevents LLM outputs from silently relabeling mixed-kitchen venues/dishes as pure-veg.
 */
function enforceGroundedKitchenIntegrity(
  venues: CulinaryVenue[],
  ctx: ResolvedDestinationContext,
  conflicts: Conflict[]
): CulinaryVenue[] {
  const groundedByName = new Map<string, DestinationSpot>();
  for (const spot of ctx.destination.dining) {
    groundedByName.set(normalizeText(spot.name), spot);
  }

  return venues.map((venue) => {
    const grounded = groundedByName.get(normalizeText(venue.name));
    const groundedKitchen: KitchenType = grounded
      ? resolveGroundedSpotKitchen(grounded, ctx.destination.kitchenType)
      : ctx.destination.kitchenType;

    let effectiveKitchen = venue.kitchenType;
    let relabeled = false;

    if (groundedKitchen === "mixed-kitchen" && venue.kitchenType === "pure-veg") {
      effectiveKitchen = "mixed-kitchen";
      relabeled = true;
      conflicts.push({
        id: `culinary-relabel-prevented-${toSlug(venue.id || venue.name)}`,
        agentId: "culinary",
        severity: "warning",
        code: "CULINARY_RELABEL_PREVENTED",
        message: `Prevented mislabeling "${venue.name}" as pure-veg; grounded source classifies it as mixed-kitchen.`,
        resolution:
          "Kept kitchenType=mixed-kitchen and attached cross-contamination warning.",
      });
    }

    const note =
      effectiveKitchen === "mixed-kitchen"
        ? relabeled ||
          !venue.crossContaminationNote.toLowerCase().includes("shared") &&
          !venue.crossContaminationNote.toLowerCase().includes("cross") &&
          !venue.crossContaminationNote.toLowerCase().includes("mixed")
          ? MIXED_KITCHEN_NOTE
          : venue.crossContaminationNote
        : venue.crossContaminationNote ||
          buildCrossContaminationNote("pure-veg", venue.dietaryTags);

    const dishes: CulinaryDish[] = venue.dishes.map((dish) => {
      const dishKitchen: KitchenType =
        effectiveKitchen === "mixed-kitchen" ? "mixed-kitchen" : "pure-veg";
      const dishNote =
        dishKitchen === "mixed-kitchen"
          ? dish.crossContaminationNote.toLowerCase().includes("shared") ||
            dish.crossContaminationNote.toLowerCase().includes("cross") ||
            dish.crossContaminationNote.toLowerCase().includes("mixed")
            ? dish.crossContaminationNote
            : MIXED_KITCHEN_NOTE
          : dish.crossContaminationNote || note;

      return {
        ...dish,
        kitchenType: dishKitchen,
        crossContaminationNote: dishNote,
      };
    });

    return {
      ...venue,
      kitchenType: effectiveKitchen,
      dedicatedVegKitchen: effectiveKitchen === "pure-veg",
      crossContaminationNote: note,
      dishes,
    };
  });
}

export async function runCulinaryAgent(
  request: TripRequest,
  runtime?: AgentRuntimeOptions
): Promise<AgentResponse<CulinaryPayload>> {
  const startedAt = performance.now();
  const requestedDietary = normalizeDietaryList(request.dietary);
  const strictPureVegRequired = requiresStrictPureVeg(requestedDietary);
  const ctx = await resolveDestinationContext(request.destination);
  const fallbackVenues = buildFallbackVenues(ctx, requestedDietary);
  const baseConfidence =
    ctx.source === "db" ? 0.91 : ctx.source === "json" ? 0.86 : 0.82;

  const llmResult = await callStructuredLlm({
    agentName: "culinary",
    destinationQuery: request.destination,
    schema: CulinaryEnrichmentSchema,
    schemaHint:
      '{"venues": [{"id", "name", "category", "description", "kitchenType": "pure-veg"|"mixed-kitchen", "dedicatedVegKitchen": boolean, "dietaryTags": string[], "crossContaminationNote": string, "recommendedMealSlots": ("breakfast"|"lunch"|"dinner"|"snack")[], "dishes": [{"name", "mealType", "kitchenType": "pure-veg"|"mixed-kitchen", "dietaryTags": string[], "crossContaminationNote": string, "estimatedPricePerPerson": number}], "estimatedMealCostPerPerson": number, "confidence": 0..1}], "confidence": 0..1}',
    systemPrompt:
      'You are TripWeaver\'s Culinary Specialist Agent. Every venue and dish MUST explicitly include kitchenType ("pure-veg" | "mixed-kitchen") and crossContaminationNote. NEVER label a mixed-kitchen venue or dish as pure-veg. Return strict JSON only.',
    userPrompt: JSON.stringify({
      request: {
        destination: request.destination,
        days: request.days,
        guests: request.guests,
        dietary: requestedDietary,
        strictPureVegRequired,
      },
      groundedDestination: {
        slug: ctx.destination.slug,
        name: ctx.destination.name,
        kitchenType: ctx.destination.kitchenType,
        dietaryTags: ctx.destination.dietaryTags,
        dining: ctx.destination.dining,
      },
    }),
    buildFallback: () => ({
      venues: fallbackVenues,
      confidence: baseConfidence,
    }),
    runtime,
  });

  const conflicts: Conflict[] = [];
  const safeVenues = enforceGroundedKitchenIntegrity(
    llmResult.data.venues,
    ctx,
    conflicts
  );

  const pureVegCount = safeVenues.filter(
    (v) => v.kitchenType === "pure-veg"
  ).length;
  const mixedKitchenCount = safeVenues.filter(
    (v) => v.kitchenType === "mixed-kitchen"
  ).length;
  const dominantKitchenType: KitchenType =
    pureVegCount >= mixedKitchenCount && pureVegCount > 0
      ? "pure-veg"
      : "mixed-kitchen";

  if (strictPureVegRequired && pureVegCount === 0) {
    conflicts.push({
      id: "culinary-no-pure-veg",
      agentId: "culinary",
      severity: "blocking",
      code: "CULINARY_KITCHEN_MISMATCH",
      message: `No dedicated pure-veg venues verified in ${ctx.destination.name} for dietary requirement: ${requestedDietary.join(", ")}. All listed venues are mixed-kitchen.`,
      resolution:
        "Switch destination to a pure-veg option (e.g., Tarkarli) or confirm traveler accepts separate-prep meals in a mixed kitchen.",
    });
  } else if (strictPureVegRequired && mixedKitchenCount > 0) {
    conflicts.push({
      id: "culinary-mixed-kitchen-warning",
      agentId: "culinary",
      severity: "warning",
      code: "CULINARY_MIXED_KITCHEN_PRESENT",
      message: `${mixedKitchenCount} venue(s) in ${ctx.destination.name} operate a mixed kitchen alongside ${pureVegCount} pure-veg option(s).`,
      resolution:
        "Prioritize pure-veg venues in the itinerary and review cross-contamination notes before visiting mixed-kitchen venues.",
    });
  }

  for (const tag of requestedDietary) {
    if (tag === "veg") continue;
    const supported = safeVenues.some((v) =>
      v.dietaryTags.some((t) => toSlug(t) === tag)
    );
    if (!supported) {
      conflicts.push({
        id: `culinary-dietary-gap-${tag}`,
        agentId: "culinary",
        severity: "warning",
        code: "CULINARY_DIETARY_TAG_GAP",
        message: `No venue in ${ctx.destination.name} explicitly verified "${tag}" dietary preparation.`,
        resolution: "Call ahead to confirm custom preparation availability.",
      });
    }
  }

  const avgMealCost =
    safeVenues.reduce((sum, v) => sum + v.estimatedMealCostPerPerson, 0) /
    safeVenues.length;
  const mealsPerDay = 2.2;
  const dailyCost = Math.round(avgMealCost * mealsPerDay * Math.max(1, request.guests));
  const estimatedCost = dailyCost * Math.max(1, request.days);

  const payload = CulinaryPayloadSchema.parse({
    destination: ctx.destination.name,
    slug: ctx.destination.slug,
    source: ctx.source,
    requestedDietary,
    strictPureVegRequired,
    kitchenTypeSummary: {
      pureVegCount,
      mixedKitchenCount,
      dominantKitchenType,
    },
    venues: safeVenues,
    dailyCost,
    estimatedCost,
    confidence: llmResult.data.confidence,
  });

  const hasConflict = conflicts.some(
    (c) => c.severity === "warning" || c.severity === "blocking"
  );
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  const provenance: (AgentProvenance & {
    durationMs: number;
    version: string;
    mode: string;
  })[] = [
    {
      source: `${llmResult.providerLabel}:source=${ctx.source}`,
      timestamp: new Date().toISOString(),
      confidence: payload.confidence,
      durationMs,
      version: CULINARY_AGENT_VERSION,
      mode: llmResult.mode,
    },
  ];

  return {
    agentId: "culinary",
    status: hasConflict ? "conflict" : "success",
    constraintsApplied: [
      `destination:${ctx.destination.slug}`,
      `kitchen-summary:${pureVegCount}pv/${mixedKitchenCount}mk`,
      `strict-pure-veg:${strictPureVegRequired}`,
      ...requestedDietary.map((d) => `dietary:${d}`),
    ],
    payload,
    conflicts,
    provenance,
  };
}
