export const AUTH_COOKIE_NAME = "tripweaver_session";
export const AUTH_STORAGE_KEY = "tripweaver:session:v1";

export type AuthMethod = "email" | "google" | "guest";

export interface UserSession {
  email: string;
  method: AuthMethod;
  rememberMe: boolean;
  signedInAt: string;
}

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

export function sanitizeNextPath(raw: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed === "/login" ||
    trimmed.startsWith("/login?")
  ) {
    return "/";
  }
  return trimmed;
}

export function persistClientSession(session: UserSession): void {
  if (typeof window === "undefined") return;

  const cookiePayload = encodeURIComponent(
    JSON.stringify({ email: session.email, method: session.method }),
  );
  const maxAgePart = session.rememberMe
    ? `; Max-Age=${THIRTY_DAYS_SECONDS}`
    : "";
  document.cookie = `${AUTH_COOKIE_NAME}=${cookiePayload}; Path=/; SameSite=Lax${maxAgePart}`;

  const serialized = JSON.stringify(session);
  try {
    if (session.rememberMe) {
      window.localStorage.setItem(AUTH_STORAGE_KEY, serialized);
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(AUTH_STORAGE_KEY, serialized);
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Storage may be disabled; cookie remains active for navigation.
  }
}

export function readClientSession(): UserSession | null {
  if (typeof window === "undefined") return null;

  const cookieMatch = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${AUTH_COOKIE_NAME}=`));
  if (!cookieMatch) {
    try {
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors.
    }
    return null;
  }

  const rawFromStorage = (() => {
    try {
      return (
        window.sessionStorage.getItem(AUTH_STORAGE_KEY) ??
        window.localStorage.getItem(AUTH_STORAGE_KEY)
      );
    } catch {
      return null;
    }
  })();

  if (rawFromStorage) {
    try {
      const parsed = JSON.parse(rawFromStorage) as Partial<UserSession>;
      if (typeof parsed.email === "string" && parsed.email.length > 0) {
        return {
          email: parsed.email,
          method:
            parsed.method === "google" || parsed.method === "guest"
              ? parsed.method
              : "email",
          rememberMe: Boolean(parsed.rememberMe),
          signedInAt:
            typeof parsed.signedInAt === "string"
              ? parsed.signedInAt
              : new Date().toISOString(),
        };
      }
    } catch {
      // Fall through to cookie check.
    }
  }

  try {
    const rawCookieValue = cookieMatch.slice(AUTH_COOKIE_NAME.length + 1);
    const parsed = JSON.parse(decodeURIComponent(rawCookieValue)) as {
      email?: unknown;
      method?: unknown;
    };
    if (typeof parsed.email === "string" && parsed.email.length > 0) {
      return {
        email: parsed.email,
        method:
          parsed.method === "google" || parsed.method === "guest"
            ? parsed.method
            : "email",
        rememberMe: false,
        signedInAt: new Date().toISOString(),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function clearClientSession(): void {
  if (typeof window === "undefined") return;
  document.cookie = `${AUTH_COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
  try {
    window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage access errors.
  }
}
