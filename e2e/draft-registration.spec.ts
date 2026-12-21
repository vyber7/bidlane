import { expect, test } from "@playwright/test";
import bcrypt from "bcrypt";
import { createHash, randomBytes } from "node:crypto";
import { createNativeRepositories } from "../prisma/native/repositories";
import { password, signIn, withEmptyDatabase } from "./support";

test("seller resumes private work after a lost save response and email verification in another tab", async ({ browser }) => {
  await withEmptyDatabase(browser, [], async database => {
    const accounts = createNativeRepositories(database);
    const hashedPassword = await bcrypt.hash(password, 4);
    const seller = await accounts.users.create({ email: "seller@example.test", name: "Seller", hashedPassword, emailVerified: null });
    const other = await accounts.users.create({ email: "other@example.test", name: "Other", hashedPassword, emailVerified: null });
    const page = await signIn(browser, seller.email!, "/submit-listing");
    const register = page.getByRole("button", { name: "Register to Sell" });
    const make = page.getByLabel("Make", { exact: true });
    await page.route("**/api/listing-drafts", async route => {
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    }, { times: 1 });
    await make.fill("Porsche");
    await register.click();
    await expect(page.getByText(/couldn’t confirm the save/)).toBeVisible();
    await expect(make).toHaveValue("Porsche");
    await make.fill("Alpine");
    await register.click();
    await expect(page).toHaveURL(/\/account\/profile\?draft=[a-f0-9]{24}#register-to-sell$/);
    const id = new URL(page.url()).searchParams.get("draft");
    const pending = page.getByRole("region", { name: "Private Contact Details" });
    await pending.getByLabel("Full legal name").fill("Avery Seller");
    await pending.getByRole("button", { name: "Save Name" }).click();
    await expect(pending.getByText("Legal name provided")).toBeVisible();
    await expect(pending.getByRole("button", { name: "Send Verification Email" })).toBeVisible();
    await expect(pending.getByLabel("Mobile number")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Return to Draft" })).toHaveAttribute("href", `/submit-listing?draft=${id}`);

    // Supply the one-time link the email service would have delivered.
    const token = randomBytes(32).toString("hex");
    await accounts.emailVerifications.replace({
      id: seller.id, email: seller.email!, tokenHash: createHash("sha256").update(token).digest("hex"),
      requestedAt: new Date(), expiresAt: new Date(Date.now() + 60_000),
    });
    const verification = await page.context().newPage();
    await verification.goto(`/verify-email#token=${token}`);
    await verification.getByRole("button", { name: "Verify Email Address" }).click();
    await expect(verification.getByRole("heading", { name: "Email Verified" })).toBeVisible();
    await verification.getByRole("link", { name: "Go to Profile" }).click();
    const contact = verification.getByRole("region", { name: "Private Contact Details" });
    await expect(contact.getByText("Email verified", { exact: true })).toBeVisible();
    await expect(contact.getByLabel("Full legal name")).toHaveValue("Avery Seller");
    await expect(contact.getByLabel("Mobile number")).toBeVisible();
    await verification.getByRole("link", { name: "Return to Draft" }).click();
    await expect(verification).toHaveURL(`/submit-listing?draft=${id}`);
    await expect(verification.getByLabel("Make", { exact: true })).toHaveValue("Alpine");

    const stranger = await signIn(browser, other.email!);
    await stranger.goto("/account/profile?draft=%2F%2Fother.test");
    await expect(stranger.getByRole("heading", { name: "Register to Sell" })).toBeVisible();
    await expect(stranger.getByRole("link", { name: "Return to Draft" })).toHaveCount(0);
    await stranger.goto(`/submit-listing?draft=${id}`);
    await expect(stranger.getByRole("heading", { name: "Page Not Found" })).toBeVisible();
    expect((await stranger.request.get(`/api/listing-drafts/${id}`)).status()).toBe(404);

    // A save in another tab must stop registration from taking unsaved edits away.
    await page.goto(`/submit-listing?draft=${id}`);
    await make.fill("Renault");
    await page.getByRole("button", { name: "Save Draft", exact: true }).click();
    await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
    await verification.getByLabel("Make", { exact: true }).fill("Peugeot");
    await verification.getByRole("button", { name: "Register to Sell" }).click();
    await expect(verification.getByRole("button", { name: "Reload Saved Draft" })).toBeVisible();
    await expect(verification.getByLabel("Make", { exact: true })).toHaveValue("Peugeot");

    // Leaving Profile another way keeps the saved return only while the Draft stays open.
    const savedReturn = () => page.evaluate(key => localStorage.getItem(key), `seller-registration:${seller.id}`);
    await page.goto(`/account/profile?draft=${id}`);
    await expect.poll(savedReturn).toBe(`draft=${id}`);
    await page.goto("/account/listings");
    await page.getByRole("button", { name: /^Delete Draft\b.*Renault/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete Draft", exact: true }).click();
    await expect(page.getByText(/No saved drafts yet/)).toBeVisible();
    await page.goto("/account/profile");
    await expect(page.getByRole("heading", { name: "Register to Sell" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Return to Draft" })).toHaveCount(0);
    await expect.poll(savedReturn).toBeNull();
  });
});
