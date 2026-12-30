import { NextRequest, NextResponse } from "next/server";
import { getDestinationBySlug } from "@/data/destinationRepo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseFallbackToSeed(value: string | null): boolean {
  if (value === null) return true;
  const normalized = value.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0";
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    let decodedSlug: string;
    try {
      decodedSlug = decodeURIComponent(slug ?? "").trim();
    } catch {
      return NextResponse.json(
        { error: "Invalid URL encoding in destination slug." },
        { status: 400 }
      );
    }
    if (!decodedSlug) {
      return NextResponse.json(
        { error: "Destination slug is required." },
        { status: 400 }
      );
    }

    const fallbackToSeed = parseFallbackToSeed(
      request.nextUrl.searchParams.get("fallback")
    );

    const result = await getDestinationBySlug(decodedSlug, { fallbackToSeed });
    if (!result) {
      return NextResponse.json(
        { error: "Destination not found.", requestedSlug: decodedSlug },
        { status: 404 }
      );
    }

    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to resolve destination." },
      { status: 500 }
    );
  }
}
