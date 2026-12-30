"use client";

export interface TripMapStop {
  name: string;
  coordinates?: { lat: number; lng: number };
  day?: number;
  timeWindow?: string;
}

export interface TripMapProps {
  origin?: string;
  destination: string;
  destinationCoordinates?: { lat: number; lng: number };
  distanceKm?: number | null;
  durationMinutes?: number | null;
  stops?: TripMapStop[];
  selectedDay?: number | null;
  onSelectDay?: (day: number | null) => void;
  dayNumbers?: number[];
  title?: string;
}

function formatDuration(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs <= 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

function buildOsmEmbedUrl(coords: { lat: number; lng: number }): string {
  const delta = 0.08;
  const left = (coords.lng - delta).toFixed(5);
  const bottom = (coords.lat - delta).toFixed(5);
  const right = (coords.lng + delta).toFixed(5);
  const top = (coords.lat + delta).toFixed(5);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${left}%2C${bottom}%2C${right}%2C${top}&layer=mapnik&marker=${coords.lat.toFixed(5)}%2C${coords.lng.toFixed(5)}`;
}

function buildGoogleMapsEmbedUrl(
  origin: string,
  destination: string,
  coords: { lat: number; lng: number } | undefined,
  stops: TripMapStop[],
  embedKey: string
): string {
  const destQuery = coords
    ? `${coords.lat},${coords.lng}`
    : destination;
  if (origin && origin.toLowerCase() !== destination.toLowerCase()) {
    const waypoints = stops
      .slice(0, 3)
      .map((s) =>
        s.coordinates ? `${s.coordinates.lat},${s.coordinates.lng}` : s.name
      )
      .filter(Boolean)
      .join("|");
    const params = new URLSearchParams({
      key: embedKey,
      origin,
      destination: destQuery,
      mode: "driving",
      ...(waypoints ? { waypoints } : {}),
    });
    return `https://www.google.com/maps/embed/v1/directions?${params.toString()}`;
  }
  const params = new URLSearchParams({
    key: embedKey,
    q: destQuery,
    zoom: "12",
  });
  return `https://www.google.com/maps/embed/v1/place?${params.toString()}`;
}

export function TripMap({
  origin = "",
  destination,
  destinationCoordinates,
  distanceKm,
  durationMinutes,
  stops = [],
  selectedDay = null,
  onSelectDay,
  dayNumbers = [],
  title = "Route & Area Map",
}: TripMapProps) {
  const filteredStops =
    selectedDay !== null
      ? stops.filter((s) => s.day === undefined || s.day === selectedDay)
      : stops;

  const activeFocusStop = filteredStops.find((s) => s.coordinates);
  const focusCoords =
    activeFocusStop?.coordinates ?? destinationCoordinates ?? null;

  const embedKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || "";
  const mapIframeSrc = embedKey
    ? buildGoogleMapsEmbedUrl(
        origin,
        destination,
        focusCoords ?? undefined,
        filteredStops,
        embedKey
      )
    : focusCoords
      ? buildOsmEmbedUrl(focusCoords)
      : null;

  const externalMapUrl =
    origin && origin.toLowerCase() !== destination.toLowerCase()
      ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`
      : focusCoords
        ? `https://www.google.com/maps/search/?api=1&query=${focusCoords.lat},${focusCoords.lng}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destination)}`;

  return (
    <section className="tw-surface-card rounded-2xl p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-2xl font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {origin ? `${origin} → ${destination}` : destination}
            {origin && typeof distanceKm === "number" ? ` · ${distanceKm} km` : ""}
            {origin && typeof durationMinutes === "number"
              ? ` · Est. ${formatDuration(durationMinutes)} drive`
              : ""}
          </p>
        </div>

        <a
          href={externalMapUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-linen"
        >
          {origin ? "Open Directions ↗" : "Open Map ↗"}
        </a>
      </div>

      {dayNumbers.length > 0 && onSelectDay && (
        <div
          role="tablist"
          aria-label="Filter map stops by itinerary day"
          className="mt-4 flex flex-wrap gap-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedDay === null}
            onClick={() => onSelectDay(null)}
            className={
              selectedDay === null
                ? "cursor-pointer rounded-full border border-accent bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink"
                : "cursor-pointer rounded-full border border-border-warm bg-ivory px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-linen"
            }
          >
            All Days
          </button>
          {dayNumbers.map((dayNum) => {
            const active = selectedDay === dayNum;
            return (
              <button
                key={dayNum}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectDay(dayNum)}
                className={
                  active
                    ? "cursor-pointer rounded-full border border-accent bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink"
                    : "cursor-pointer rounded-full border border-border-warm bg-ivory px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-linen"
                }
              >
                Day {dayNum}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-border-warm bg-linen/50 lg:col-span-7">
          {mapIframeSrc ? (
            <iframe
              title={`${destination} route and area map`}
              src={mapIframeSrc}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="h-64 w-full border-0 sm:h-72"
            />
          ) : (
            <div className="flex h-64 items-center justify-center p-6 text-center text-xs text-ink-secondary sm:h-72">
              Area map preview for {destination}. Use Open Directions for
              turn-by-turn navigation.
            </div>
          )}
        </div>

        <div className="rounded-xl border border-border-warm bg-ivory/75 p-4 lg:col-span-5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            {selectedDay !== null
              ? `Day ${selectedDay} Stops (${filteredStops.length})`
              : `Key Route & Area Stops (${filteredStops.length})`}
          </p>
          {filteredStops.length > 0 ? (
            <ol className="mt-3 space-y-2.5 text-xs">
              {filteredStops.slice(0, 6).map((stop, idx) => (
                <li
                  key={`${stop.name}-${idx}`}
                  className="flex items-start gap-2.5 rounded-lg border border-border-warm bg-surface p-2.5"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-ink">
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">{stop.name}</p>
                    {stop.timeWindow && (
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {stop.timeWindow}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-xs text-ink-secondary">
              Direct transfer between {origin || "Origin"} and {destination}.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
