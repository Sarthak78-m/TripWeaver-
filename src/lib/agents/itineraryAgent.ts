import { toSlug } from "../../data/destinationRepo";
import type { KitchenType } from "../../data/types";
import { getDestinationWeather } from "../geo/weatherService";
import type {
  AgentProvenance,
  AgentResponse,
  Conflict,
  StayOption,
  StaysPayload,
  TripPace,
  TripRequest,
} from "../types";
import {
  callStructuredLlm,
  resolveDestinationContext,
  type AgentRuntimeOptions,
} from "./llmClient";
import {
  ItineraryEnrichmentSchema,
  ItineraryPayloadSchema,
  type CulinaryPayload,
  type CulinaryVenue,
  type DestinationPayload,
  type ItineraryBlock,
  type ItineraryDay,
  type ItineraryPayload,
  type MobilityPayload,
} from "./schemas";

const ITINERARY_AGENT_VERSION = "2.2.0";

const PACE_MAX_ACTIVE_MINUTES: Record<TripPace, number> = {
  relaxed: 390,
  balanced: 540,
  packed: 720,
};

const PACE_ACTIVITY_RATE: Record<TripPace, number> = {
  relaxed: 250,
  balanced: 400,
  packed: 550,
};

export interface ItineraryPeerInputs {
  destination?: AgentResponse<DestinationPayload> | AgentResponse<unknown>;
  stays?: AgentResponse<StaysPayload> | AgentResponse<unknown>;
  culinary?: AgentResponse<CulinaryPayload> | AgentResponse<unknown>;
  mobility?: AgentResponse<MobilityPayload> | AgentResponse<unknown>;
}

function parseClockMinutes(clock: string): number {
  const [h, m] = clock.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function formatClock(totalMinutes: number): string {
  const clamped = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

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

function findPeerResponse<T>(
  responses: AgentResponse<unknown>[],
  agentId: "destination" | "stays" | "culinary" | "mobility"
): AgentResponse<T> | undefined {
  return responses.find((r) => r.agentId === agentId) as
    | AgentResponse<T>
    | undefined;
}

function pickPreferredVenue(
  venues: CulinaryVenue[],
  strictPureVeg: boolean,
  index: number
): CulinaryVenue | undefined {
  if (venues.length === 0) return undefined;
  if (strictPureVeg) {
    const pureVeg = venues.filter((v) => v.kitchenType === "pure-veg");
    if (pureVeg.length > 0) {
      return pureVeg[index % pureVeg.length];
    }
  }
  return venues[index % venues.length];
}

function buildFallbackMealMeta(
  destinationName: string,
  kitchenType: KitchenType
): {
  name: string;
  kitchenType: KitchenType;
  crossContaminationNote: string;
} {
  return {
    name: `${destinationName} Local Dining`,
    kitchenType,
    crossContaminationNote:
      kitchenType === "pure-veg"
        ? "Dedicated pure-veg kitchen grounded in destination profile."
        : "Shared mixed kitchen; confirm separate prep before ordering.",
  };
}

function makeBlock(
  startMin: number,
  durationMin: number,
  bufferMin: number,
  spec: Omit<ItineraryBlock, "startTime" | "endTime" | "durationMinutes" | "bufferMinutes">
): { block: ItineraryBlock; nextStart: number } {
  const endMin = startMin + durationMin;
  return {
    block: {
      startTime: formatClock(startMin),
      endTime: formatClock(endMin),
      durationMinutes: durationMin,
      bufferMinutes: bufferMin,
      ...spec,
    },
    nextStart: endMin + bufferMin,
  };
}

function buildScheduleAndConflicts(
  request: TripRequest,
  destinationName: string,
  destinationKitchenType: KitchenType,
  destinationPayload: Partial<DestinationPayload> | undefined,
  staysPayload: Partial<StaysPayload> | undefined,
  culinaryPayload: Partial<CulinaryPayload> | undefined,
  mobilityPayload: Partial<MobilityPayload> | undefined
): { days: ItineraryDay[]; conflicts: Conflict[] } {
  const pace: TripPace = request.pace ?? "balanced";
  const totalDays = Math.max(1, request.days);
  const requestedDietary = normalizeDietaryList(request.dietary);
  const strictPureVeg = requiresStrictPureVeg(requestedDietary);
  const conflicts: Conflict[] = [];

  const clusters = destinationPayload?.clusters ?? [];
  const primaryStay: StayOption | undefined = staysPayload?.options?.[0];
  const stayName = primaryStay?.name ?? `${destinationName} Family Stay`;
  const venues: CulinaryVenue[] = Array.isArray(culinaryPayload?.venues)
    ? culinaryPayload.venues
    : [];
  const outbound = mobilityPayload?.transitWindows?.find(
    (t) => t.legType === "outbound"
  );
  const returnLeg = mobilityPayload?.transitWindows?.find(
    (t) => t.legType === "return"
  );
  const transportMode =
    mobilityPayload?.recommendedMode ?? "Private road transfer";
  const localHopBuffer = pace === "relaxed" ? 30 : pace === "packed" ? 15 : 20;

  if (totalDays === 1) {
    conflicts.push({
      id: "itinerary-compressed-single-day",
      agentId: "itinerary",
      severity: "warning",
      code: "ITINERARY_COMPRESSED_SCHEDULE",
      message: `Single-day trip to ${destinationName} leaves no full sightseeing day between inbound and return transit.`,
      resolution: "Extend trip to at least 2 days / 1 night for a realistic schedule.",
    });
  }

  const flaggedMixedVenues = new Set<string>();
  const days: ItineraryDay[] = [];

  for (let dayNum = 1; dayNum <= totalDays; dayNum++) {
    const blocks: ItineraryBlock[] = [];
    const activities: string[] = [];
    let clusterId: string | undefined;
    let title = "";

    const mealVenue = pickPreferredVenue(venues, strictPureVeg, dayNum - 1);
    const mealMeta = mealVenue
      ? {
          name: mealVenue.name,
          kitchenType: mealVenue.kitchenType,
          crossContaminationNote: mealVenue.crossContaminationNote,
        }
      : buildFallbackMealMeta(destinationName, destinationKitchenType);

    if (
      strictPureVeg &&
      mealMeta.kitchenType === "mixed-kitchen" &&
      !flaggedMixedVenues.has(mealMeta.name)
    ) {
      flaggedMixedVenues.add(mealMeta.name);
      conflicts.push({
        id: `itinerary-dietary-conflict-${toSlug(mealMeta.name)}`,
        agentId: "itinerary",
        severity: "blocking",
        code: "ITINERARY_DIETARY_CONFLICT",
        message: `Day ${dayNum} scheduled meal at "${mealMeta.name}" (mixed-kitchen) conflicts with strict dietary request: ${requestedDietary.join(", ")}.`,
        resolution:
          "Replace meal venue with a verified pure-veg kitchen or confirm traveler accepts shared-kitchen prep.",
      });
    }

    if (dayNum === 1) {
      title = `Arrival in ${destinationName} & Check-in`;
      const transitDuration = outbound?.totalWindowMinutes ?? 210;
      const startOutbound = outbound
        ? parseClockMinutes(outbound.departureWindow.split("-")[0].trim())
        : 6 * 60 + 30;

      const hasOrigin = request.origin.trim().length > 0;
      const originLabel = request.origin.trim();
      const leg1 = makeBlock(startOutbound, transitDuration, 30, {
        type: "transit",
        title: hasOrigin
          ? `Depart ${originLabel} via ${transportMode}`
          : `Arrival transfer via ${transportMode}`,
        location: hasOrigin
          ? `${originLabel} -> ${destinationName}`
          : destinationName,
        notes: outbound?.notes ?? "Includes highway rest and luggage buffer.",
      });
      blocks.push(leg1.block);
      activities.push(`${leg1.block.title} (${leg1.block.startTime}-${leg1.block.endTime}).`);

      if (leg1.nextStart > 16 * 60 + 30) {
        conflicts.push({
          id: "itinerary-late-arrival-buffer",
          agentId: "itinerary",
          severity: "warning",
          code: "ITINERARY_LATE_ARRIVAL_BUFFER",
          message: `Day 1 arrival reaches ${formatClock(leg1.nextStart)}, leaving limited daylight before evening check-in and dinner.`,
          resolution:
            "Move departure earlier or skip Day 1 sunset sightseeing.",
        });
      }

      const checkInStart = Math.max(leg1.nextStart, 12 * 60);
      const checkIn = makeBlock(checkInStart, 60, pace === "relaxed" ? 45 : 30, {
        type: "stay",
        title: `Check in & freshen up at ${stayName}`,
        location: primaryStay?.location ?? destinationName,
      });
      blocks.push(checkIn.block);
      activities.push(`Check in at ${stayName}.`);

      if (totalDays > 1) {
        if (pace !== "relaxed" && checkIn.nextStart <= 17 * 60) {
          const sunset = makeBlock(checkIn.nextStart, 90, 30, {
            type: "sightseeing",
            title: `${destinationName} Sunset Promenade`,
            location: clusters[0]?.name ?? destinationName,
          });
          blocks.push(sunset.block);
          activities.push(`Evening stroll: ${sunset.block.title}.`);
          const dinner = makeBlock(sunset.nextStart, 75, 0, {
            type: "meal",
            title: `Dinner at ${mealMeta.name}`,
            location: mealMeta.name,
            kitchenType: mealMeta.kitchenType,
            crossContaminationNote: mealMeta.crossContaminationNote,
          });
          blocks.push(dinner.block);
          activities.push(`Dinner at ${mealMeta.name} (${mealMeta.kitchenType}).`);
        } else {
          const dinner = makeBlock(
            Math.max(checkIn.nextStart, 19 * 60),
            75,
            0,
            {
              type: "meal",
              title: `Dinner at ${mealMeta.name}`,
              location: mealMeta.name,
              kitchenType: mealMeta.kitchenType,
              crossContaminationNote: mealMeta.crossContaminationNote,
            }
          );
          blocks.push(dinner.block);
          activities.push(`Dinner at ${mealMeta.name} (${mealMeta.kitchenType}).`);
        }
      } else {
        const meal = makeBlock(checkIn.nextStart, 60, 20, {
          type: "meal",
          title: `Lunch at ${mealMeta.name}`,
          location: mealMeta.name,
          kitchenType: mealMeta.kitchenType,
          crossContaminationNote: mealMeta.crossContaminationNote,
        });
        blocks.push(meal.block);
        activities.push(`Lunch at ${mealMeta.name} (${mealMeta.kitchenType}).`);

        const hasOrigin = request.origin.trim().length > 0;
        const originLabel = request.origin.trim();
        const retDur = returnLeg?.totalWindowMinutes ?? 210;
        const ret = makeBlock(meal.nextStart, retDur, 0, {
          type: "transit",
          title: hasOrigin
            ? `Return transfer to ${originLabel}`
            : `Departure transfer from ${destinationName}`,
          location: hasOrigin
            ? `${destinationName} -> ${originLabel}`
            : destinationName,
        });
        blocks.push(ret.block);
        activities.push(
          hasOrigin
            ? `Return transit to ${originLabel}.`
            : `Departure transfer from ${destinationName}.`
        );
      }
    } else if (dayNum === totalDays) {
      const hasOrigin = request.origin.trim().length > 0;
      const originLabel = request.origin.trim();
      title = hasOrigin
        ? `Morning Leisure & Return to ${originLabel}`
        : `Morning Leisure & Departure from ${destinationName}`;
      const breakfast = makeBlock(8 * 60, 60, 30, {
        type: "meal",
        title: `Breakfast at ${mealMeta.name}`,
        location: mealMeta.name,
        kitchenType: mealMeta.kitchenType,
        crossContaminationNote: mealMeta.crossContaminationNote,
      });
      blocks.push(breakfast.block);
      activities.push(`Breakfast at ${mealMeta.name} (${mealMeta.kitchenType}).`);

      const checkOut = makeBlock(breakfast.nextStart, 60, 30, {
        type: "stay",
        title: `Check-out from ${stayName}`,
        location: primaryStay?.location ?? destinationName,
      });
      blocks.push(checkOut.block);
      activities.push(`Check-out from ${stayName}.`);

      const retDur = returnLeg?.totalWindowMinutes ?? 210;
      if (pace === "relaxed" && retDur > 360) {
        conflicts.push({
          id: "itinerary-return-window-tight",
          agentId: "itinerary",
          severity: "warning",
          code: "ITINERARY_RETURN_WINDOW_TIGHT",
          message: `Relaxed final-day check-out combined with a ${Math.round(retDur / 60)}h return transfer pushes arrival late into the evening.`,
          resolution: "Request early check-out around 08:30 or shift departure earlier.",
        });
      }

      const hasOriginEnd = request.origin.trim().length > 0;
      const originLabelEnd = request.origin.trim();
      const ret = makeBlock(checkOut.nextStart, retDur, 0, {
        type: "transit",
        title: hasOriginEnd
          ? `Return transfer to ${originLabelEnd}`
          : `Departure transfer from ${destinationName}`,
        location: hasOriginEnd
          ? `${destinationName} -> ${originLabelEnd}`
          : destinationName,
        notes: returnLeg?.notes ?? "Includes highway comfort stop.",
      });
      blocks.push(ret.block);
      activities.push(
        hasOriginEnd
          ? `Return transfer to ${originLabelEnd}.`
          : `Departure transfer from ${destinationName}.`
      );
    } else {
      const cluster =
        clusters.length > 0
          ? clusters[(dayNum - 2) % clusters.length]
          : undefined;
      clusterId = cluster?.id;
      title = cluster
        ? `Explore ${cluster.name}`
        : `Explore ${destinationName} — Day ${dayNum}`;

      let cursor = pace === "relaxed" ? 9 * 60 : 8 * 60 + 30;
      const breakfast = makeBlock(cursor, 45, localHopBuffer, {
        type: "meal",
        title: `Breakfast at ${mealMeta.name}`,
        location: mealMeta.name,
        kitchenType: mealMeta.kitchenType,
        crossContaminationNote: mealMeta.crossContaminationNote,
      });
      blocks.push(breakfast.block);
      activities.push(`Breakfast at ${mealMeta.name} (${mealMeta.kitchenType}).`);
      cursor = breakfast.nextStart;

      const maxAttractions = pace === "packed" ? 3 : pace === "relaxed" ? 1 : 2;
      const dayAttractions = (cluster?.attractions ?? []).slice(0, maxAttractions);

      if (dayAttractions.length > 0) {
        const morningSpot = dayAttractions[0];
        const morningMin = Math.round(
          Math.min(180, Math.max(60, morningSpot.durationHours * 60))
        );
        const morningBlock = makeBlock(cursor, morningMin, localHopBuffer, {
          type: "sightseeing",
          title: `Visit ${morningSpot.name}`,
          location: morningSpot.name,
          notes: morningSpot.description,
        });
        blocks.push(morningBlock.block);
        activities.push(`Morning visit: ${morningSpot.name}.`);
        cursor = morningBlock.nextStart;
      } else {
        const fallbackVisit = makeBlock(cursor, 120, localHopBuffer, {
          type: "sightseeing",
          title: `${destinationName} Guided Highlights`,
          location: destinationName,
        });
        blocks.push(fallbackVisit.block);
        activities.push(`Morning sightseeing in ${destinationName}.`);
        cursor = fallbackVisit.nextStart;
      }

      const lunchVenue = pickPreferredVenue(venues, strictPureVeg, dayNum);
      const lunchMeta = lunchVenue
        ? {
            name: lunchVenue.name,
            kitchenType: lunchVenue.kitchenType,
            crossContaminationNote: lunchVenue.crossContaminationNote,
          }
        : mealMeta;

      if (
        strictPureVeg &&
        lunchMeta.kitchenType === "mixed-kitchen" &&
        !flaggedMixedVenues.has(lunchMeta.name)
      ) {
        flaggedMixedVenues.add(lunchMeta.name);
        conflicts.push({
          id: `itinerary-dietary-conflict-${toSlug(lunchMeta.name)}`,
          agentId: "itinerary",
          severity: "blocking",
          code: "ITINERARY_DIETARY_CONFLICT",
          message: `Day ${dayNum} lunch venue "${lunchMeta.name}" is mixed-kitchen, conflicting with strict dietary request: ${requestedDietary.join(", ")}.`,
          resolution: "Switch to a pure-veg venue or confirm shared-kitchen prep.",
        });
      }

      const lunch = makeBlock(
        Math.max(cursor, 12 * 60 + 30),
        75,
        pace === "relaxed" ? 60 : 30,
        {
          type: "meal",
          title: `Lunch at ${lunchMeta.name}`,
          location: lunchMeta.name,
          kitchenType: lunchMeta.kitchenType,
          crossContaminationNote: lunchMeta.crossContaminationNote,
        }
      );
      blocks.push(lunch.block);
      activities.push(`Lunch at ${lunchMeta.name} (${lunchMeta.kitchenType}).`);
      cursor = lunch.nextStart;

      for (let idx = 1; idx < dayAttractions.length; idx++) {
        const spot = dayAttractions[idx];
        const durMin = Math.round(
          Math.min(150, Math.max(60, spot.durationHours * 60))
        );
        const slot = makeBlock(cursor, durMin, localHopBuffer, {
          type: "sightseeing",
          title: `Visit ${spot.name}`,
          location: spot.name,
          notes: spot.description,
        });
        blocks.push(slot.block);
        activities.push(`Afternoon visit: ${spot.name}.`);
        cursor = slot.nextStart;
      }

      const dinner = makeBlock(Math.max(cursor, 19 * 60), 75, 0, {
        type: "meal",
        title: `Dinner at ${mealMeta.name}`,
        location: mealMeta.name,
        kitchenType: mealMeta.kitchenType,
        crossContaminationNote: mealMeta.crossContaminationNote,
      });
      blocks.push(dinner.block);
      activities.push(`Dinner at ${mealMeta.name} (${mealMeta.kitchenType}).`);
    }

    // Timing conflict checks: overlap & pace cap
    for (let i = 0; i < blocks.length - 1; i++) {
      const currEnd = parseClockMinutes(blocks[i].endTime);
      const nextStart = parseClockMinutes(blocks[i + 1].startTime);
      if (currEnd > nextStart) {
        conflicts.push({
          id: `itinerary-overlap-day-${dayNum}-${i}`,
          agentId: "itinerary",
          severity: "warning",
          code: "ITINERARY_BLOCK_OVERLAP",
          message: `Day ${dayNum} block "${blocks[i].title}" overlaps "${blocks[i + 1].title}".`,
          resolution: "Trim block duration or shift the following stop later.",
        });
      }
    }

    const totalActiveMinutes = blocks.reduce(
      (sum, b) => sum + b.durationMinutes,
      0
    );
    if (totalActiveMinutes > PACE_MAX_ACTIVE_MINUTES[pace]) {
      conflicts.push({
        id: `itinerary-overbooked-day-${dayNum}`,
        agentId: "itinerary",
        severity: "warning",
        code: "ITINERARY_DAY_OVERBOOKED",
        message: `Day ${dayNum} totals ${totalActiveMinutes} active minutes, exceeding the ${pace} pace cap of ${PACE_MAX_ACTIVE_MINUTES[pace]} minutes.`,
        resolution: `Remove one stop or switch pace from "${pace}" to a higher capacity tier.`,
      });
    }

    days.push({
      day: dayNum,
      title,
      ...(clusterId ? { clusterId } : {}),
      activities,
      blocks,
      totalActiveMinutes,
    });
  }

  return { days, conflicts };
}

export async function runItineraryAgent(
  request: TripRequest,
  peerInput: AgentResponse<unknown>[] | ItineraryPeerInputs,
  runtime?: AgentRuntimeOptions
): Promise<AgentResponse<ItineraryPayload>> {
  const startedAt = performance.now();
  const pace: TripPace = request.pace ?? "balanced";
  const ctx = await resolveDestinationContext(request.destination);
  const weather = await getDestinationWeather(ctx.destination.coordinates, {
    days: request.days,
    region: ctx.destination.region || ctx.destination.state,
    signal: runtime?.signal,
  });

  const destResp = Array.isArray(peerInput)
    ? findPeerResponse<DestinationPayload>(peerInput, "destination")
    : (peerInput.destination as AgentResponse<DestinationPayload> | undefined);
  const staysResp = Array.isArray(peerInput)
    ? findPeerResponse<StaysPayload>(peerInput, "stays")
    : (peerInput.stays as AgentResponse<StaysPayload> | undefined);
  const culinaryResp = Array.isArray(peerInput)
    ? findPeerResponse<CulinaryPayload>(peerInput, "culinary")
    : (peerInput.culinary as AgentResponse<CulinaryPayload> | undefined);
  const mobilityResp = Array.isArray(peerInput)
    ? findPeerResponse<MobilityPayload>(peerInput, "mobility")
    : (peerInput.mobility as AgentResponse<MobilityPayload> | undefined);

  const { days: baseDays, conflicts } = buildScheduleAndConflicts(
    request,
    ctx.destination.name,
    ctx.destination.kitchenType,
    destResp?.payload,
    staysResp?.payload,
    culinaryResp?.payload,
    mobilityResp?.payload
  );

  const baseConfidence =
    (destResp ? 0.25 : 0.15) +
    (staysResp ? 0.2 : 0.1) +
    (culinaryResp ? 0.25 : 0.12) +
    (mobilityResp ? 0.2 : 0.1);
  const normalizedBaseConfidence = Number(
    Math.min(0.95, Math.max(0.55, baseConfidence)).toFixed(2)
  );

  const llmResult = await callStructuredLlm({
    agentName: "itinerary",
    destinationQuery: request.destination,
    schema: ItineraryEnrichmentSchema,
    schemaHint:
      '{"summaryNote": string, "dayTitles"?: [{"day": number, "title": string}], "confidence": 0..1}',
    systemPrompt:
      "You are TripWeaver's Itinerary Synthesis Agent. Refine day titles and write a concise summary note grounded strictly in the provided schedule and conflicts. Do not alter times or hide dietary/timing/transfer conflicts. Return strict JSON only.",
    userPrompt: JSON.stringify({
      destination: ctx.destination.name,
      pace,
      days: baseDays.map((d) => ({
        day: d.day,
        title: d.title,
        activities: d.activities,
      })),
      conflictCount: conflicts.length,
    }),
    buildFallback: () => ({
      summaryNote: `${request.days}-day ${pace} itinerary for ${ctx.destination.name} synthesized from peer agent outputs with ${conflicts.length} surfaced conflict(s).`,
      confidence: normalizedBaseConfidence,
    }),
    runtime,
  });

  const titleMap = new Map(
    (llmResult.data.dayTitles ?? []).map((t) => [t.day, t.title])
  );
  const finalDays = baseDays.map((day, idx) => {
    const refined = titleMap.get(day.day);
    const dayWeather = weather.days[idx]?.advisory ?? weather.advisory;
    return {
      ...day,
      ...(refined ? { title: refined } : {}),
      ...(dayWeather ? { weatherNote: dayWeather } : {}),
    };
  });

  if (!weather.degraded && weather.days.some((d) => d.precipitationProbability >= 70 || d.maxTempC >= 38)) {
    conflicts.push({
      id: "itinerary-weather-advisory",
      agentId: "itinerary",
      severity: "info",
      code: "ITINERARY_WEATHER_ADVISORY",
      message: weather.advisory,
      resolution:
        weather.bestWindowHint ??
        "Prefer morning outdoor sightseeing and keep afternoon stops flexible.",
    });
  }

  const activityDaily = PACE_ACTIVITY_RATE[pace] * Math.max(1, request.guests);
  const estimatedCost = activityDaily * Math.max(1, request.days);

  const payload = ItineraryPayloadSchema.parse({
    destination: ctx.destination.name,
    slug: ctx.destination.slug,
    source: ctx.source,
    pace,
    totalDays: finalDays.length,
    days: finalDays,
    summaryNote: llmResult.data.summaryNote,
    weatherAdvisory: weather.advisory,
    activityDaily,
    estimatedCost,
    confidence: llmResult.data.confidence,
  });

  const peerIds = [
    destResp ? "destination" : null,
    staysResp ? "stays" : null,
    culinaryResp ? "culinary" : null,
    mobilityResp ? "mobility" : null,
  ].filter(Boolean) as string[];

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
      version: ITINERARY_AGENT_VERSION,
      mode: llmResult.mode,
    },
  ];

  return {
    agentId: "itinerary",
    status: hasConflict ? "conflict" : "success",
    constraintsApplied: [
      `destination:${ctx.destination.slug}`,
      `days:${payload.totalDays}`,
      `pace:${pace}`,
      ...peerIds.map((id) => `input:${id}`),
    ],
    payload,
    conflicts,
    provenance,
  };
}

export interface ConflictPatchContext {
  culinaryVenues?: CulinaryVenue[];
  pace?: TripPace;
}

export interface ConflictPatchResult {
  patched: boolean;
  itinerary: ItineraryPayload;
  winningAgent: "culinary" | "mobility" | "itinerary";
  resolution: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/**
 * Deterministically patches a single resolvable itinerary conflict during negotiation rounds.
 * Never mislabels a mixed-kitchen venue as pure-veg; leaves unresolvable dietary gaps open.
 */
export function resolveItineraryConflictPatch(
  itinerary: ItineraryPayload,
  conflict: Conflict,
  context: ConflictPatchContext = {}
): ConflictPatchResult {
  const noPatch = (
    winningAgent: "culinary" | "mobility" | "itinerary",
    reason: string
  ): ConflictPatchResult => ({
    patched: false,
    itinerary,
    winningAgent,
    resolution: reason,
    before: {},
    after: {},
  });

  const clonedDays: ItineraryDay[] = itinerary.days.map((d) => ({
    ...d,
    activities: [...d.activities],
    blocks: d.blocks.map((b) => ({ ...b })),
  }));

  if (conflict.code === "ITINERARY_DIETARY_CONFLICT") {
    const pureVegVenues = (context.culinaryVenues ?? []).filter(
      (v) => v.kitchenType === "pure-veg"
    );
    if (pureVegVenues.length === 0) {
      return noPatch(
        "culinary",
        "No verified pure-veg replacement venue available; leaving conflict open."
      );
    }

    const beforeMeals: Array<{ day: number; location?: string; kitchenType?: string }> = [];
    const afterMeals: Array<{ day: number; location?: string; kitchenType?: string }> = [];
    let swapIdx = 0;

    for (const day of clonedDays) {
      day.blocks = day.blocks.map((block) => {
        if (block.type !== "meal" || block.kitchenType !== "mixed-kitchen") {
          return block;
        }
        const replacement = pureVegVenues[swapIdx++ % pureVegVenues.length];
        beforeMeals.push({
          day: day.day,
          location: block.location,
          kitchenType: block.kitchenType,
        });
        afterMeals.push({
          day: day.day,
          location: replacement.name,
          kitchenType: replacement.kitchenType,
        });
        const slotLabel = block.title.includes("Breakfast")
          ? "Breakfast"
          : block.title.includes("Lunch")
            ? "Lunch"
            : "Dinner";
        return {
          ...block,
          title: `${slotLabel} at ${replacement.name}`,
          location: replacement.name,
          kitchenType: "pure-veg",
          crossContaminationNote: replacement.crossContaminationNote,
        };
      });

      day.activities = day.blocks.map((b) =>
        b.type === "meal" && b.kitchenType
          ? `${b.title} (${b.kitchenType}).`
          : `${b.title} (${b.startTime}-${b.endTime}).`
      );
    }

    if (afterMeals.length === 0) {
      return noPatch("culinary", "No mixed-kitchen meal blocks remained to swap.");
    }

    return {
      patched: true,
      itinerary: ItineraryPayloadSchema.parse({ ...itinerary, days: clonedDays }),
      winningAgent: "culinary",
      resolution: `Swapped ${afterMeals.length} mixed-kitchen meal slot(s) to verified pure-veg venue(s).`,
      before: { meals: beforeMeals },
      after: { meals: afterMeals },
    };
  }

  if (conflict.code === "ITINERARY_LATE_ARRIVAL_BUFFER") {
    const day1 = clonedDays.find((d) => d.day === 1);
    const transit = day1?.blocks.find((b) => b.type === "transit");
    if (!day1 || !transit) {
      return noPatch("mobility", "Day 1 transit block not found.");
    }

    const oldStart = parseClockMinutes(transit.startTime);
    const oldEnd = parseClockMinutes(transit.endTime);
    const newStart = Math.max(5 * 60, oldStart - 90);
    const shift = oldStart - newStart;

    let sunsetDropped = false;
    if (shift > 0) {
      let cursor = newStart;
      day1.blocks = day1.blocks.map((b) => {
        const start = Math.max(cursor, parseClockMinutes(b.startTime) - shift);
        const end = start + b.durationMinutes;
        cursor = end + b.bufferMinutes;
        return { ...b, startTime: formatClock(start), endTime: formatClock(end) };
      });
    }

    const arrivalEnd = parseClockMinutes(day1.blocks[0].endTime) + day1.blocks[0].bufferMinutes;
    if (arrivalEnd > 16 * 60 + 30) {
      const idx = day1.blocks.findIndex((b) => b.type === "sightseeing");
      if (idx !== -1) {
        day1.blocks.splice(idx, 1);
        sunsetDropped = true;
      }
    }

    day1.totalActiveMinutes = day1.blocks.reduce((s, b) => s + b.durationMinutes, 0);
    day1.activities = day1.blocks.map((b) =>
      b.type === "meal" && b.kitchenType
        ? `${b.title} (${b.kitchenType}).`
        : `${b.title} (${b.startTime}-${b.endTime}).`
    );

    const updatedTransit = day1.blocks[0];
    if (shift === 0 && !sunsetDropped) {
      return noPatch("mobility", "Departure already at earliest safe window.");
    }

    return {
      patched: true,
      itinerary: ItineraryPayloadSchema.parse({ ...itinerary, days: clonedDays }),
      winningAgent: "mobility",
      resolution: sunsetDropped
        ? `Shifted Day 1 departure earlier to ${updatedTransit.startTime} and dropped optional sunset block to preserve evening rest buffer.`
        : `Shifted Day 1 departure earlier from ${formatClock(oldStart)} to ${updatedTransit.startTime} to restore check-in daylight buffer.`,
      before: {
        day: 1,
        departureTime: formatClock(oldStart),
        arrivalTime: formatClock(oldEnd),
      },
      after: {
        day: 1,
        departureTime: updatedTransit.startTime,
        arrivalTime: updatedTransit.endTime,
        sunsetDropped,
      },
    };
  }

  if (conflict.code === "ITINERARY_RETURN_WINDOW_TIGHT") {
    const lastDay = clonedDays[clonedDays.length - 1];
    if (!lastDay || lastDay.blocks.length < 3) {
      return noPatch("mobility", "Final day blocks insufficient for early check-out shift.");
    }

    const oldReturn = lastDay.blocks[lastDay.blocks.length - 1];
    const beforeDep = oldReturn.startTime;
    let cursor = 7 * 60;
    lastDay.blocks = lastDay.blocks.map((b) => {
      const start = cursor;
      const dur = b.type === "stay" ? Math.min(45, b.durationMinutes) : b.durationMinutes;
      const buf = b.type === "transit" ? 0 : Math.min(15, b.bufferMinutes);
      cursor = start + dur + buf;
      return {
        ...b,
        startTime: formatClock(start),
        endTime: formatClock(start + dur),
        durationMinutes: dur,
        bufferMinutes: buf,
      };
    });
    lastDay.totalActiveMinutes = lastDay.blocks.reduce((s, b) => s + b.durationMinutes, 0);
    lastDay.activities = lastDay.blocks.map((b) =>
      b.type === "meal" && b.kitchenType
        ? `${b.title} (${b.kitchenType}).`
        : `${b.title} (${b.startTime}-${b.endTime}).`
    );

    const updatedReturn = lastDay.blocks[lastDay.blocks.length - 1];
    if (updatedReturn.startTime === beforeDep) {
      return noPatch("mobility", "Return departure already optimized.");
    }

    return {
      patched: true,
      itinerary: ItineraryPayloadSchema.parse({ ...itinerary, days: clonedDays }),
      winningAgent: "mobility",
      resolution: `Shifted final-day check-out earlier so return transit departs at ${updatedReturn.startTime} instead of ${beforeDep}.`,
      before: { day: lastDay.day, returnDeparture: beforeDep },
      after: { day: lastDay.day, returnDeparture: updatedReturn.startTime },
    };
  }

  if (conflict.code === "ITINERARY_BLOCK_OVERLAP") {
    const match = conflict.id.match(/day-(\d+)/);
    const targetDayNum = match ? Number.parseInt(match[1], 10) : null;
    let adjustedCount = 0;
    const changes: Array<{ day: number; title: string; from: string; to: string }> = [];

    for (const day of clonedDays) {
      if (targetDayNum !== null && day.day !== targetDayNum) continue;
      for (let i = 0; i < day.blocks.length - 1; i++) {
        const prev = day.blocks[i];
        const curr = day.blocks[i + 1];
        const minStart = parseClockMinutes(prev.endTime) + Math.max(15, prev.bufferMinutes);
        const currStart = parseClockMinutes(curr.startTime);
        if (currStart < minStart) {
          const oldStart = curr.startTime;
          const nextEnd = minStart + curr.durationMinutes;
          day.blocks[i + 1] = {
            ...curr,
            startTime: formatClock(minStart),
            endTime: formatClock(nextEnd),
          };
          changes.push({
            day: day.day,
            title: curr.title,
            from: oldStart,
            to: formatClock(minStart),
          });
          adjustedCount++;
        }
      }
      day.activities = day.blocks.map((b) =>
        b.type === "meal" && b.kitchenType
          ? `${b.title} (${b.kitchenType}).`
          : `${b.title} (${b.startTime}-${b.endTime}).`
      );
    }

    if (adjustedCount === 0) {
      return noPatch("itinerary", "No overlapping blocks detected.");
    }

    return {
      patched: true,
      itinerary: ItineraryPayloadSchema.parse({ ...itinerary, days: clonedDays }),
      winningAgent: "itinerary",
      resolution: `Shifted ${adjustedCount} overlapping block(s) forward with minimum transit buffer.`,
      before: { adjustedCount, changes: changes.map((c) => ({ day: c.day, title: c.title, startTime: c.from })) },
      after: { adjustedCount, changes: changes.map((c) => ({ day: c.day, title: c.title, startTime: c.to })) },
    };
  }

  if (conflict.code === "ITINERARY_DAY_OVERBOOKED") {
    const match = conflict.id.match(/day-(\d+)/);
    const targetDayNum = match ? Number.parseInt(match[1], 10) : null;
    const day = targetDayNum !== null ? clonedDays.find((d) => d.day === targetDayNum) : undefined;
    const pace = context.pace ?? itinerary.pace;
    const cap = PACE_MAX_ACTIVE_MINUTES[pace];

    if (!day || day.totalActiveMinutes <= cap) {
      return noPatch("itinerary", "Day already within pace cap.");
    }

    const beforeMinutes = day.totalActiveMinutes;
    const removed: string[] = [];

    while (day.totalActiveMinutes > cap) {
      const sightseeingIndices = day.blocks
        .map((b, idx) => (b.type === "sightseeing" ? idx : -1))
        .filter((idx) => idx !== -1);
      if (sightseeingIndices.length <= 1) break;
      const dropIdx = sightseeingIndices[sightseeingIndices.length - 1];
      const [dropped] = day.blocks.splice(dropIdx, 1);
      removed.push(dropped.title);
      day.totalActiveMinutes = day.blocks.reduce((s, b) => s + b.durationMinutes, 0);
    }

    if (removed.length === 0) {
      return noPatch("itinerary", "No removable optional sightseeing stop left within pace cap.");
    }

    day.activities = day.blocks.map((b) =>
      b.type === "meal" && b.kitchenType
        ? `${b.title} (${b.kitchenType}).`
        : `${b.title} (${b.startTime}-${b.endTime}).`
    );

    return {
      patched: true,
      itinerary: ItineraryPayloadSchema.parse({ ...itinerary, days: clonedDays }),
      winningAgent: "itinerary",
      resolution: `Trimmed ${removed.length} optional sightseeing stop(s) on Day ${day.day} to fit ${pace} pace cap (${cap}m).`,
      before: { day: day.day, totalActiveMinutes: beforeMinutes },
      after: { day: day.day, totalActiveMinutes: day.totalActiveMinutes, removed },
    };
  }

  return noPatch("itinerary", `No deterministic patch defined for ${conflict.code}.`);
}
