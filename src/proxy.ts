import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_NAME } from "@/lib/auth/session";

const PUBLIC_PATHS = ["/login", "/welcome"];

/**
 * Route gate boundary:
 * - Page routes require the non-sensitive `tripweaver_session` cookie (see `src/lib/auth/session.ts`)
 *   and redirect unauthenticated requests to `/login?next=...`, except `/` which rewrites to the
 *   public `/welcome` landing page until signed in.
 * - `/api/**`, `/_next/**`, `/images/**`, and static asset paths bypass the redirect gate so API
 *   and SSE endpoints return JSON/stream responses directly (BYOK keys remain strictly request-scoped).
 */
function isPublicPath(pathname: string): boolean {
  if (
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return true;
  }
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/images/")
  ) {
    return true;
  }
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) {
    return true;
  }
  return false;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(AUTH_COOKIE_NAME)?.value);

  if (pathname === "/") {
    if (!hasSession) {
      return NextResponse.rewrite(new URL("/welcome", request.url));
    }
    return NextResponse.next();
  }

  if (pathname === "/welcome" && hasSession) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  if (!hasSession) {
    const loginUrl = new URL("/login", request.url);
    const requested = `${pathname}${search}`;
    loginUrl.searchParams.set("next", requested || "/");
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
