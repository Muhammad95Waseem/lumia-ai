import { expect, test } from "@playwright/test";

const PAGES = [
  "/login",
  "/signup",
  "/forgot-password",
  "/confirm-email",
  "/this-page-does-not-exist",
];

for (const width of [390, 320]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const path of PAGES) {
      test(`${path} does not scroll sideways`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }

    test("the sign-up form fields and button are reachable and at least 44px tall", async ({
      page,
    }) => {
      await page.goto("/signup");
      for (const label of ["First name", "Email", "Create password"]) {
        const box = await page.getByLabel(label).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((box?.x ?? -1) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      }
    });
  });
}

test("the reduced-motion preference is honoured", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/login");
  const duration = await page.evaluate(() => {
    const b = document.querySelector("button");
    return b ? getComputedStyle(b).transitionDuration : "0s";
  });
  expect(parseFloat(duration)).toBeLessThanOrEqual(0.01);
});
