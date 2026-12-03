import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/db-types";

// Next.js 16 also offers `proxy.ts` as the new name of this file; the shared contract names
// `middleware.ts`, which still works. UNVERIFIED: run `next build` and watch for a deprecation notice.

const PROTECTED_PREFIXES = ["/chat", "/sandbox", "/quiz", "/courses", "/dashboard", "/analysis"];
// Verified users are sent to /chat from these (NAV-R3). /reset-password is excluded on purpose:
// it needs the recovery session (AUTH-R1).
const GUEST_ONLY = ["/login", "/signup", "/forgot-password"];

function matches(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(`${p}/`));
}

function originOf(url: string | undefined): string {
  try {
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
}

/** TD 9.10. `style-src-attr` is the one addition: server-rendered `style=""` attributes (progress
 * widths) would otherwise be blocked. It cannot run script. */
function buildCsp(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  const connect = [
    "'self'",
    originOf(process.env.NEXT_PUBLIC_API_URL),
    originOf(process.env.NEXT_PUBLIC_SUPABASE_URL),
    ...(dev ? ["ws:", "wss:"] : []),
  ]
    .filter(Boolean)
    .join(" ");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const cookiesToCopy: { name: string; value: string; options: CookieOptions }[] = [];

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value);
          response = NextResponse.next({ request: { headers: requestHeaders } });
          for (const { name, value, options } of list) {
            response.cookies.set(name, value, options);
            cookiesToCopy.push({ name, value, options });
          }
        },
      },
    },
  );

  // getUser() validates the token with Supabase Auth and refreshes it when needed.
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  const verified = Boolean(user?.email_confirmed_at);
  const path = request.nextUrl.pathname;

  const redirectTo = (target: string, search = ""): NextResponse => {
    const url = request.nextUrl.clone();
    url.pathname = target;
    url.search = search;
    const redirect = NextResponse.redirect(url);
    for (const { name, value, options } of cookiesToCopy)
      redirect.cookies.set(name, value, options);
    redirect.headers.set("content-security-policy", csp);
    redirect.headers.set("cache-control", "no-store");
    return redirect;
  };

  if (matches(path, PROTECTED_PREFIXES)) {
    if (!user || !verified) {
      const next = `${path}${request.nextUrl.search}`;
      return redirectTo("/login", `?next=${encodeURIComponent(next)}&expired=1`);
    }
    // NAV-L2: authenticated pages are never cached, so Back after logout shows nothing.
    response.headers.set("cache-control", "no-store");
  } else if (matches(path, GUEST_ONLY) && user && verified) {
    return redirectTo("/chat");
  }

  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|fonts/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2|ico)$).*)",
  ],
};
