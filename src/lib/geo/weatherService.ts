import type { Coordinates } from "../../data/types";

export interface WeatherDayForecast {
  date: string;
  maxTempC: number;
  minTempC: number;
  precipitationProbability: number;
  windMaxKmh: number;
  conditionLabel: string;
  advisory: string;
}

export interface DestinationWeatherResult {
  degraded: boolean;
  advisory: string;
  bestWindowHint?: string;
  days: WeatherDayForecast[];
}

export interface WeatherLookupOptions {
  days?: number;
  region?: string;
  signal?: AbortSignal;
}

interface WeatherCacheEntry {
  expiresAt: number;
  value: DestinationWeatherResult;
}

const WEATHER_TTL_MS = 15 * 60 * 1000;
const WEATHER_TIMEOUT_MS = 2000;
const MAX_WEATHER_CACHE_ENTRIES = 100;
const weatherCache = new Map<string, WeatherCacheEntry>();

function describeWmoCode(code: number): string {
  if (code === 0) return "Clear skies";
  if (code >= 1 && code <= 3) return "Partly cloudy";
  if (code === 45 || code === 48) return "Misty conditions";
  if (code >= 51 && code <= 57) return "Light drizzle";
  if (code >= 61 && code <= 67) return "Rain showers";
  if (code >= 71 && code <= 77) return "Snowfall";
  if (code >= 80 && code <= 82) return "Passing showers";
  if (code >= 85 && code <= 86) return "Snow showers";
  if (code >= 95) return "Thunderstorms possible";
  return "Mild weather";
}

function buildDayAdvisory(
  conditionLabel: string,
  maxTempC: number,
  minTempC: number,
  rainChance: number
): string {
  const tempRange = `${Math.round(minTempC)}–${Math.round(maxTempC)}°C`;
  if (rainChance >= 65) {
    return `${tempRange} · ${conditionLabel} (${rainChance}% rain chance); keep afternoon outdoor plans flexible.`;
  }
  if (maxTempC >= 36) {
    return `${tempRange} · Warm afternoon peak; schedule sightseeing before 11:30 or after 16:00.`;
  }
  if (minTempC <= 8) {
    return `${tempRange} · Crisp cool air; pack warm layers for mornings and evenings.`;
  }
  return `${tempRange} · ${conditionLabel}; comfortable for daytime sightseeing.`;
}

function buildSeasonalFallbackAdvisory(region?: string): string {
  const lower = (region ?? "").toLowerCase();
  if (lower.includes("coast") || lower.includes("konkan") || lower.includes("goa")) {
    return "Coastal conditions are typically warm by midday; early mornings and late afternoons are best for beaches and forts.";
  }
  if (lower.includes("himalaya") || lower.includes("valley") || lower.includes("hills")) {
    return "Mountain temperatures drop noticeably after sunset; carry light layers and plan outdoor viewpoints in clear morning light.";
  }
  return "Morning and late afternoon hours generally offer the most comfortable outdoor sightseeing windows.";
}

export async function getDestinationWeather(
  coordinates: Coordinates,
  options: WeatherLookupOptions = {}
): Promise<DestinationWeatherResult> {
  const forecastDays = Math.max(1, Math.min(10, Math.floor(options.days ?? 3)));
  const cacheKey = `${coordinates.lat.toFixed(2)},${coordinates.lng.toFixed(2)}:${forecastDays}`;
  const now = Date.now();

  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEATHER_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const params = new URLSearchParams({
      latitude: String(coordinates.lat),
      longitude: String(coordinates.lng),
      daily:
        "weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max,windspeed_10m_max",
      forecast_days: String(forecastDays),
      timezone: "auto",
    });
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?${params.toString()}`,
      {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
      daily?: {
        time?: string[];
        weathercode?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
        windspeed_10m_max?: number[];
      };
    };

    const daily = payload.daily;
    const dates = daily?.time ?? [];
    if (!Array.isArray(dates) || dates.length === 0) {
      throw new Error("Empty daily forecast");
    }

    const days: WeatherDayForecast[] = dates.map((date, idx) => {
      const code = daily?.weathercode?.[idx] ?? 0;
      const maxTempC = daily?.temperature_2m_max?.[idx] ?? 30;
      const minTempC = daily?.temperature_2m_min?.[idx] ?? 22;
      const precipitationProbability =
        daily?.precipitation_probability_max?.[idx] ?? 10;
      const windMaxKmh = daily?.windspeed_10m_max?.[idx] ?? 12;
      const conditionLabel = describeWmoCode(code);
      return {
        date,
        maxTempC,
        minTempC,
        precipitationProbability,
        windMaxKmh,
        conditionLabel,
        advisory: buildDayAdvisory(
          conditionLabel,
          maxTempC,
          minTempC,
          precipitationProbability
        ),
      };
    });

    const overallMin = Math.min(...days.map((d) => d.minTempC));
    const overallMax = Math.max(...days.map((d) => d.maxTempC));
    const peakRain = Math.max(...days.map((d) => d.precipitationProbability));
    const bestWindowHint =
      peakRain >= 65
        ? "Favor morning outdoor visits and keep covered alternatives handy for showers."
        : overallMax >= 35
          ? "08:00 - 11:30 & 16:00 - 18:30 (cooler outdoor windows)"
          : "08:30 - 12:30 & 15:30 - 18:30 (pleasant outdoor conditions)";

    const advisory =
      peakRain >= 65
        ? `Expect ${Math.round(overallMin)}–${Math.round(overallMax)}°C with up to ${peakRain}% rain chance; keep afternoon sightseeing flexible.`
        : `Forecast ${Math.round(overallMin)}–${Math.round(overallMax)}°C (${days[0].conditionLabel.toLowerCase()}); ${bestWindowHint.toLowerCase()}.`;

    const result: DestinationWeatherResult = {
      degraded: false,
      advisory,
      bestWindowHint,
      days,
    };

    if (weatherCache.size >= MAX_WEATHER_CACHE_ENTRIES) {
      const oldestKey = weatherCache.keys().next().value;
      if (oldestKey !== undefined) weatherCache.delete(oldestKey);
    }
    weatherCache.set(cacheKey, {
      expiresAt: now + WEATHER_TTL_MS,
      value: result,
    });

    return result;
  } catch {
    return {
      degraded: true,
      advisory: buildSeasonalFallbackAdvisory(options.region),
      days: [],
    };
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener("abort", onAbort);
    }
  }
}
