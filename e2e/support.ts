import { expect, type Browser, type Page } from "@playwright/test";
import { MongoClient, type Db } from "mongodb";
import contract from "../prisma/v8/contract.json" with { type: "json" };
import { ensureNativeIndexes } from "../prisma/native/indexes.mjs";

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

const definitions = contract.storage.namespaces.__unbound__.entries.collection;
type ValidatedCollection = { [Name in keyof typeof definitions]: (typeof definitions)[Name] extends { validator: object } ? Name : never }[keyof typeof definitions];

/**
 * Runs a journey against the dedicated, empty browser-test database, adopting the
 * named strict validators before any writer, then drops the database and closes
 * every browser context. The config restricts the URL to a loopback test database.
 */
export async function withEmptyDatabase(
  browser: Browser, strict: readonly ValidatedCollection[] | "all", journey: (database: Db) => Promise<void>,
) {
  const client = new MongoClient(process.env.E2E_MONGODB_URL!, { serverSelectionTimeoutMS: 5_000 });
  const database = client.db();
  let ownsDatabase = false;
  try {
    // Preserve existing data: never adopt a database something else is using.
    expect(await database.listCollections().toArray(), "Use an empty browser test database").toEqual([]);
    ownsDatabase = true;
    for (const [name, definition] of Object.entries(definitions)) {
      if (!("validator" in definition) || (strict !== "all" && !strict.includes(name as ValidatedCollection))) continue;
      await database.createCollection(name, {
        validator: { $jsonSchema: definition.validator.jsonSchema },
        validationLevel: "strict", validationAction: "error",
      });
    }
    await ensureNativeIndexes(database);
    await journey(database);
  } finally {
    await Promise.all(browser.contexts().map(context => context.close()));
    try {
      if (ownsDatabase) await database.dropDatabase();
    } finally {
      await client.close();
    }
  }
}

export async function requestCode(page: Page, phone: string, legalName: string) {
  const contact = page.getByRole("region", { name: "Private Contact Details" });
  await contact.getByRole("textbox", { name: "Full legal name" }).fill(legalName);
  await page.getByRole("textbox", { name: "Mobile number" }).fill(phone);
  await page.getByRole("button", { name: "Save Details" }).click();
  await expect(contact.getByText(phone, { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Send Code" }).click();
  await expect(page.getByRole("textbox", { name: "SMS code" })).toBeVisible();
  await page.goto("/account/profile");
  await expect(contact.getByText("••• " + phone.slice(-4))).toBeVisible();
}

export async function verifyPhone(page: Page) {
  await page.getByRole("textbox", { name: "SMS code" }).fill("123456");
  await page.getByRole("button", { name: "Verify Phone" }).click();
  await expect(page.getByText("Phone verified for buying and selling.")).toBeVisible();
}

export async function completeSellerRegistration(page: Page) {
  const seller = page.getByRole("region", { name: "Register to Sell" });
  await expect(seller.getByRole("heading", { name: /Seller Agreement.*version/i })).toBeVisible();
  const checkbox = seller.getByRole("checkbox", { name: "I accept the seller agreement" });
  await expect(checkbox).not.toBeChecked();
  await checkbox.check();
  await seller.getByRole("button", { name: "Complete Seller Registration" }).click();
  await expect(page.getByRole("heading", { name: "Seller Registration Complete" })).toBeVisible();
}
