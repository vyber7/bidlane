import { expect, type Browser } from "@playwright/test";

export const password = "Browser fixture password 24";
export const photo = "https://res.cloudinary.com/ci-cloud/image/upload/auction-fixture.jpg";
export const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=",
  "base64",
);

export async function signIn(browser: Browser, email: string, callbackUrl?: string) {
  const context = await browser.newContext();
  await context.route("https://res.cloudinary.com/**", (route) =>
    route.fulfill({ contentType: "image/png", body: pixel }),
  );
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:3100(?:\/|$))(?!res\.cloudinary\.com\/)/, (route) =>
    route.abort(),
  );
  await context.routeWebSocket(/pusher\.com/, (socket) => socket.close());
  const page = await context.newPage();
  await page.goto(callbackUrl ? `/signin?callbackUrl=${encodeURIComponent(callbackUrl)}` : "/signin");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(callbackUrl ?? "/");
  return page;
}
