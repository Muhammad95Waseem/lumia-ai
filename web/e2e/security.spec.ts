import { expect, test } from "@playwright/test";

// Static headers (X-Frame-Options and friends) come from vercel.json, so they are not present on
// `npm run start`. The CSP is set per request by middleware.ts and is checked here.

function nonceOf(csp: string | undefined): string | null {
  return csp?.match(/'nonce-([^']+)'/)?.[1] ?? null;
}

test("every response carries a CSP with a fresh nonce", async ({ request }) => {
  const a = await request.get("/login");
  const b = await request.get("/login");
  const cspA = a.headers()["content-security-policy"];
  const cspB = b.headers()["content-security-policy"];
  expect(cspA).toBeTruthy();
  const na = nonceOf(cspA);
  const nb = nonceOf(cspB);
  expect(na).toBeTruthy();
  expect(nb).toBeTruthy();
  expect(na).not.toBe(nb);
  expect(na?.length ?? 0).toBeGreaterThanOrEqual(16);
});

test("the policy forbids framing, plugins and unsafe script", async ({ request }) => {
  const csp = (await request.get("/login")).headers()["content-security-policy"] ?? "";
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  const script = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
  expect(script).not.toContain("'unsafe-inline'");
  expect(script).not.toContain("'unsafe-eval'");
});

test("the page's own scripts carry the same nonce as the header", async ({ request }) => {
  const res = await request.get("/login");
  const nonce = nonceOf(res.headers()["content-security-policy"]);
  const html = await res.text();
  expect(nonce).toBeTruthy();
  expect(html).toContain(`nonce="${nonce}"`);
});

test("pages load with no CSP violations in the console", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (/content security policy|refused to/i.test(msg.text())) problems.push(msg.text());
  });
  page.on("pageerror", (err) => problems.push(err.message));
  for (const path of ["/login", "/signup", "/forgot-password"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(problems).toEqual([]);
});

test("a protected redirect is not cacheable", async ({ request }) => {
  const res = await request.get("/chat", { maxRedirects: 0 });
  expect([302, 303, 307, 308]).toContain(res.status());
  expect(res.headers()["cache-control"]).toContain("no-store");
});

test("the confirm POST refuses a foreign origin", async ({ request }) => {
  const res = await request.post("/auth/confirm", {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { token_hash: "abcdefghijklmnopqrstuvwxyz012345", type: "signup" },
  });
  expect(res.status()).toBe(403);
});
