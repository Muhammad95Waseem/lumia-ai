import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// The identity service's token_hash for a sign-up confirmation (hex or url-safe characters).
const TOKEN = /^[A-Za-z0-9_-]{16,256}$/;

function noStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

/**
 * GET never verifies. Link scanners open email links, and verifying here would consume the token
 * before the person does (AUTH-S12). It forwards to the confirm page with the token in the URL
 * fragment, which is never sent to a server or written to a log (AUTH-S8).
 */
export function GET(request: NextRequest): NextResponse {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const url = request.nextUrl.clone();
  url.search = "";
  if (!tokenHash || params.get("type") !== "signup" || !TOKEN.test(tokenHash)) {
    url.pathname = "/login";
    url.search = "?error=link";
    return noStore(NextResponse.redirect(url, 303));
  }
  url.pathname = "/confirm-email";
  url.hash = `token_hash=${encodeURIComponent(tokenHash)}&type=signup`;
  return noStore(NextResponse.redirect(url, 303));
}

/** The person pressed Confirm: verify the token on the server (TD 6.10). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return noStore(NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 }));
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return noStore(NextResponse.json({ ok: false, code: "invalid" }, { status: 400 }));
  }
  const { token_hash: tokenHash, type } = (body ?? {}) as { token_hash?: unknown; type?: unknown };
  if (typeof tokenHash !== "string" || !TOKEN.test(tokenHash) || type !== "signup") {
    return noStore(NextResponse.json({ ok: false, code: "invalid" }, { status: 400 }));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "signup", token_hash: tokenHash });
  if (error) {
    const limited = error.status === 429;
    return noStore(
      NextResponse.json(
        { ok: false, code: limited ? "rate_limited" : "expired" },
        { status: limited ? 429 : 400 },
      ),
    );
  }
  // Verified people are not logged in automatically: they sign in explicitly (PRD 5.2 step 6).
  await supabase.auth.signOut({ scope: "local" });
  return noStore(NextResponse.json({ ok: true }));
}
