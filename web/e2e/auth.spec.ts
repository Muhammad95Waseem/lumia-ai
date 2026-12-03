import { expect, test } from "@playwright/test";

// No backend is needed: the middleware only calls getUser() and, with no cookie, treats the visitor
// as signed out.

for (const path of ["/login", "/signup", "/forgot-password"]) {
  test(`${path} shows the wordmark and tagline`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByText("Where Progress is")).toBeVisible();
    await expect(page.getByText("Personal", { exact: true })).toBeVisible();
    await expect(page.getByText("Lumia", { exact: false }).first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  });
}

for (const path of ["/chat", "/sandbox", "/quiz", "/dashboard", "/analysis", "/courses"]) {
  test(`signed-out ${path} goes to login and remembers the page`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path)}`));
    await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  });
}

test("the root path leads to the app, which asks for a login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});

test("sign up shows the live password checklist and field errors", async ({ page }) => {
  await page.goto("/signup");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  const password = page.getByLabel("Create password");
  await password.fill("abc");
  await expect(page.getByText("8 to 128 characters")).toBeVisible();
  await password.fill("Str0ng#Passw0rd");
  await page.getByLabel("Confirm password").fill("different");
  await page.getByLabel("Confirm password").blur();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Register" })).toBeDisabled();
});

test("the first Tab stop is the skip link and it moves focus to the main region", async ({
  page,
}) => {
  await page.goto("/login");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
});

test("an unknown address shows the not-found page with a way back", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link").first()).toBeVisible();
});

test("a confirm link never puts the token in the address after landing", async ({ page }) => {
  const token = "abcdefghijklmnopqrstuvwxyz012345";
  await page.goto(`/auth/confirm?token_hash=${token}&type=signup`);
  await expect(page).toHaveURL(/\/confirm-email$/);
  expect(page.url()).not.toContain(token);
  await expect(page.getByRole("button", { name: "Confirm email" })).toBeVisible();
});

test("a malformed confirm link goes to login with a notice", async ({ page }) => {
  await page.goto("/auth/confirm?token_hash=x&type=signup");
  await expect(page).toHaveURL(/\/login\?error=link/);
});
