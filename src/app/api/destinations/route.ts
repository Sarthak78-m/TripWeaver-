import { NextRequest, NextResponse } from "next/server";
import {
  DestinationValidationError,
  listDestinations,
  normalizeKitchenType,
  normalizeStringList,
  upsertDestination,
} from "@/data/destinationRepo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseDietaryParams(searchParams: URLSearchParams): string[] {
  const rawValues: string[] = [];
  for (const value of searchParams.getAll("dietary")) {
    for (const part of value.split(",")) {
      if (part.trim()) rawValues.push(part);
    }
  }
  return normalizeStringList(rawValues);
}

function parseIncludeFallback(value: string | null): boolean {
  if (value === null) return true;
  const normalized = value.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0";
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const q =
      searchParams.get("q") ??
      searchParams.get("query") ??
      searchParams.get("search") ??
      undefined;

    const rawKitchenType =
      searchParams.get("kitchenType") ?? searchParams.get("kitchen_type");
    const kitchenType =
      rawKitchenType !== null && rawKitchenType.trim() !== ""
        ? normalizeKitchenType(rawKitchenType)
        : undefined;

    if (
      rawKitchenType !== null &&
      rawKitchenType.trim() !== "" &&
      kitchenType === undefined
    ) {
      return NextResponse.json(
        {
          error:
            'Invalid kitchenType filter. Expected "pure-veg" or "mixed-kitchen".',
        },
        { status: 400 }
      );
    }

    const dietary = parseDietaryParams(searchParams);
    const includeSeedFallback = parseIncludeFallback(
      searchParams.get("fallback")
    );

    const result = await listDestinations({
      ...(q ? { q } : {}),
      ...(kitchenType ? { kitchenType } : {}),
      ...(dietary.length > 0 ? { dietary } : {}),
      includeSeedFallback,
    });

    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to query destinations." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  try {
    const result = await upsertDestination(body);
    return NextResponse.json(result, {
      status: result.created ? 201 : 200,
    });
  } catch (err) {
    if (err instanceof DestinationValidationError) {
      return NextResponse.json(
        { error: err.message, details: err.details },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: "Failed to upsert destination." },
      { status: 500 }
    );
  }
}
