import { expect, test, type Page } from "@playwright/test";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { listingSchema } from "../domain/schemas/listing";
import { createNativeRepositories } from "../prisma/native/repositories";
import type { AcceptedBidResponse } from "../domain/types/auction-events";
import { completeSellerRegistration, password, photo, pixel, requestCode, signIn, verifyPhone, withEmptyDatabase } from "./support";

const vehicle = /2021 Porsche Cayman/i;
const privateRegistration = /Private Seller|Private Buyer|Private Bidder|1202555012[3-9]|(bidder|seller)AcceptedAt|(bidder|seller)AgreementVersion|phoneVerifiedAt/;

async function startRegistration(page: Page, phone: string) {
  await page.getByRole("link", { name: "Register to Bid" }).click();
  await requestCode(page, phone, "Private Buyer");
}

async function completeBidderRegistration(page: Page) {
  await page.getByRole("checkbox", { name: "I accept the bidding agreement" }).check();
  await page.getByRole("button", { name: "Complete Registration" }).click();
  await expect(page.getByRole("heading", { name: "Bidder Registration Complete" })).toBeVisible();
}

async function finishRegistration(page: Page, listing: string) {
  await verifyPhone(page);
  await completeBidderRegistration(page);
  await page.getByRole("link", { name: "Return to Listing" }).click();
  await expect(page).toHaveURL(listing + "#bids");
  await expect(page.getByText("Private Buyer")).toHaveCount(0);
}

test("advance seller registration leaves bidding optional and shares the verified phone", async ({ browser, request }) => {
  await withEmptyDatabase(browser, [], async database => {
    const repositories = createNativeRepositories(database);
    const user = await repositories.users.create({
      name: "Public Display Name", email: "advance@example.test", hashedPassword: await bcrypt.hash(password, 4), emailVerified: new Date(),
    });
    const page = await signIn(browser, user.email!, "/account/profile");
    await expect(page.getByRole("heading", { name: "Register to Sell" })).toBeVisible();
    await requestCode(page, "+12025550128", "Private Seller");
    await verifyPhone(page);
    await completeSellerRegistration(page);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Seller Registration Complete" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send Code" })).toHaveCount(0);
    await completeBidderRegistration(page);
    await expect(page.getByRole("heading", { name: "Seller Registration Complete" })).toBeVisible();
    const profile = await request.get(`/sellers/${user.id}`);
    expect(profile.ok()).toBe(true);
    const html = await profile.text();
    expect(html).toContain("Public Display Name");
    expect(html).not.toMatch(/Private Seller|12025550128|(bidder|seller)AcceptedAt|(bidder|seller)AgreementVersion/);
    for (const collection of ["Listing", "ListingDraft", "Notification"])
      expect(await database.collection(collection).countDocuments()).toBe(0);
  });
});

async function prepareListing(seller: Page) {
  await seller.goto("/submit-listing");
  for (const [label, value] of Object.entries({
    Make: "Porsche",
    Model: "Cayman",
    Year: "2021",
    Mileage: "24000",
    Location: "Boston, MA",
    Description: "A well-maintained Cayman with a documented ownership history.",
  })) {
    await seller.getByLabel(label, { exact: true }).fill(value);
  }
  await seller.getByLabel("Transmission").selectOption("Manual");
  await seller.getByLabel("Drivetrain").selectOption("Rear-wheel drive");
  await seller.getByLabel("Title status").selectOption("Clean");
  await seller.getByRole("button", { name: /continue to condition/i }).click();
  await seller.getByLabel("Service history").fill("Annual oil service documented.");
  await seller.getByLabel("Modifications").fill("None known.");
  await seller.getByLabel("Known flaws").fill("None known.");
  await seller.getByRole("button", { name: /continue to photos/i }).click();
  await seller.route("**/api/uploads", (route) => route.fulfill({ status: 201, json: { url: photo } }));
  const choosingPhoto = seller.waitForEvent("filechooser");
  await seller.getByRole("button", { name: "Add Photos", exact: true }).click();
  await (await choosingPhoto).setFiles({
    name: "cayman.png",
    mimeType: "image/png",
    buffer: pixel,
  });
  await expect(seller.getByText(/1 \/ 20 photos/)).toBeVisible();
  await seller.getByRole("button", { name: /preview listing/i }).click();
  await expect(seller.getByRole("heading", { name: vehicle })).toBeVisible();
  const submit = seller.getByRole("button", { name: "Submit Listing", exact: true });
  await expect(submit).toBeDisabled();
  await expect(seller.getByText(/full legal name.*SMS.*seller agreement/)).toBeVisible();
  await seller.getByRole("button", { name: "Register to Sell" }).click();
  await expect(seller).toHaveURL(/\/account\/profile\?draft=[a-f0-9]{24}#register-to-sell$/);
  const draftId = new URL(seller.url()).searchParams.get("draft");
  await requestCode(seller, "+12025550127", "Private Seller");
  await verifyPhone(seller);
  await completeSellerRegistration(seller);
  await seller.getByRole("link", { name: "Return to Draft" }).click();
  await expect(seller).toHaveURL(`/submit-listing?draft=${draftId}`);
  await expect(seller.getByText("Listing preview · Not submitted").filter({ visible: true })).toBeVisible();
  await expect(seller.getByRole("heading", { name: vehicle })).toBeVisible();
  await expect(seller.getByText("Annual oil service documented.").filter({ visible: true })).toBeVisible();
  await expect(seller.getByText("Photos (1)").filter({ visible: true })).toBeVisible();
  await expect(seller.getByRole("button", { name: "Register to Sell" })).toHaveCount(0);
  await expect(submit).toBeEnabled();
}

async function confirmBid(page: Page, amount: number) {
  await page.getByLabel("Your Bid", { exact: true }).fill(String(amount));
  await page.getByRole("button", { name: "Review Bid", exact: true }).click();
  await page.getByRole("button", { name: `Confirm Bid of $${amount.toLocaleString("en-US")}` }).click();
}

test("seller submission through auction close and buyer/seller handoff", async ({ browser, request }) => {
  await withEmptyDatabase(browser, [], async database => {
    const repositories = createNativeRepositories(database);
    const hashedPassword = await bcrypt.hash(password, 4);
    const createUser = async (name: string, email: string) => {
      const user = await repositories.users.create({ name, email, hashedPassword, emailVerified: new Date() });
      return { id: user.id, email };
    };
    const seller = await createUser("Browser Seller", "seller@example.test");
    const admin = await createUser("Browser Admin", "admin@example.test");
    const first = await createUser("First Bidder", "first@example.test");
    const winner = await createUser("Winning Bidder", "winner@example.test");
    await database.collection("User").updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "ADMIN" } });
    // Seed the ownership entry that the real upload API would register after Cloudinary returns.
    await repositories.assets.register({
      id: "browser-fixture", userId: seller.id, listingId: null, kind: "PHOTO",
      url: photo, bytes: pixel.length, format: "png",
    });

    const [sellerPage, adminPage, firstPage, winnerPage] = await Promise.all(
      [seller, admin, first, winner].map(({ email }) => signIn(browser, email)),
    );
    await test.step("Buyer saves a search before any matching vehicle is listed", async () => {
      await firstPage.getByRole("searchbox").fill("Porsche Cayman");
      await expect(firstPage.getByRole("heading", { name: "No Auctions Found" })).toBeVisible();
      await firstPage.getByRole("button", { name: "Save Search" }).click();
      await expect(firstPage.getByText(/Search saved/)).toBeVisible();
      await firstPage.reload();
      await expect(firstPage.getByRole("button", { name: "Remove Search" })).toBeVisible();
    });
    await test.step("Seller registers from preview and returns to the private Draft", async () => {
      await prepareListing(sellerPage);
      expect(await database.collection("Listing").countDocuments()).toBe(0);
    });
    const listingPath = await test.step("Seller recovers a committed Submission after losing the response and changing phones", async () => {
      let committed: string | undefined;
      await sellerPage.route("**/api/new-listing", async route => {
        const response = await route.fetch();
        expect(response.status()).toBe(201);
        committed = (await response.json()).id;
        const record = await repositories.marketplaceRegistrations.find(seller.id);
        const changed = await repositories.marketplaceRegistrations.saveDetails(seller.id, record!.revision, "Private Seller", "+12025550128");
        expect(changed?.phone).toBe("+12025550128");
        await route.abort();
      }, { times: 1 });
      await sellerPage.getByRole("button", { name: "Submit Listing", exact: true }).click();
      await sellerPage.getByRole("button", { name: "Retry Submission" }).click();
      await expect(sellerPage).toHaveURL(`/listing/${committed}`);
      await expect(sellerPage.getByText("Awaiting review", { exact: true })).toBeVisible();
      expect(await database.collection("Listing").countDocuments()).toBe(1);
      return new URL(sellerPage.url()).pathname;
    });
    const id = new ObjectId(listingPath.split("/").pop());
    const listings = database.collection<{ auctionEndsAt: Date }>("Listing");

    await test.step("Seller opens private feedback from a Review notification and submits a Correction", async () => {
      const feedback = "Please include the date of the last service.";
      await adminPage.goto(`/admin/listings/${id}`);
      await adminPage.getByRole("textbox", { name: /Feedback \(required/ }).fill(feedback);
      await adminPage.getByRole("button", { name: "Request Changes" }).click();
      await expect(adminPage.getByText("Changes requested · Upcoming", { exact: true })).toBeVisible();

      await sellerPage.goto("/account/notifications");
      await expect(sellerPage.getByText(feedback)).toHaveCount(0);
      await sellerPage.getByText("Email Preferences", { exact: true }).filter({ visible: true }).click();
      await expect(sellerPage.getByRole("checkbox", { name: "Email me when my listing is reviewed" })).toBeChecked();
      await sellerPage.getByRole("link", { name: "View Feedback" }).click();
      await expect(sellerPage).toHaveURL(`${listingPath}#listing-review`);
      await expect(sellerPage.getByText(feedback, { exact: true })).toBeVisible();

      // A seller following the email on another device must sign in before seeing feedback.
      const returning = await signIn(browser, seller.email, `${listingPath}#listing-review`);
      await expect(returning.getByText(feedback, { exact: true }).filter({ visible: true })).toBeVisible();
      await returning.context().close();

      await sellerPage.getByRole("link", { name: "Edit Listing" }).click();
      await sellerPage.getByRole("textbox", { name: "Service history" }).fill("Annual oil service, last completed in September 2026.");
      await sellerPage.getByRole("button", { name: "Save & Submit for Review" }).click();
      await expect(sellerPage.getByText("Awaiting review", { exact: true })).toBeVisible();
    });

    await test.step("Seller opens auction setup from the Approval notification and starts bidding", async () => {
      await adminPage.goto(`/admin/listings/${id}`);
      const approval = adminPage.waitForResponse((response) =>
        new URL(response.url()).pathname === `/api/admin/listings/${id}/review` &&
        response.request().method() === "POST",
      );
      await adminPage.getByRole("button", { name: "Approve Listing" }).click();
      expect((await approval).status(), "Admin approval response").toBe(200);
      await expect(adminPage.getByText("Approved · Upcoming", { exact: true })).toBeVisible();
      await sellerPage.goto("/account/notifications");
      await sellerPage.getByRole("link", { name: "Start Auction" }).click();
      await expect(sellerPage).toHaveURL(`${listingPath}#start-auction`);
      await expect(sellerPage.getByRole("heading", { name: "Auction Settings" })).toBeInViewport();
      await sellerPage.getByLabel("End Time").fill(new Date(Date.now() + 600_000).toISOString().slice(0, 16));
      await sellerPage.getByLabel("Starting Bid").fill("10000");
      await sellerPage.getByLabel("Bid Increment").fill("500");
      await sellerPage.getByLabel("Schedule for Later").check();
      await sellerPage.getByLabel("Start Time").fill(new Date(Date.now() + 300_000).toISOString().slice(0, 16));
      const scheduled = sellerPage.waitForResponse(response => response.url().endsWith("/api/auction-start"));
      await sellerPage.getByRole("button", { name: "Schedule Auction" }).click();
      expect((await scheduled).status()).toBe(201);
      await expect(sellerPage.getByRole("button", { name: "Reschedule Auction" })).toBeVisible();
      await firstPage.getByRole("link", { name: "Saved searches" }).click();
      await expect(firstPage.getByText("New saved search match")).toBeVisible();
      const searches = firstPage.getByRole("region", { name: "Saved Searches" });
      await expect(searches.getByRole("link", { name: "Porsche Cayman" })).toHaveAttribute("href", "/?status=upcoming&q=Porsche+Cayman#auctions");
      await searches.getByRole("button", { name: "Remove Porsche Cayman" }).click();
      await expect(searches.getByRole("button")).toHaveCount(0);
      await firstPage.getByRole("link", { name: "View Listing", exact: true }).click();
      await expect(firstPage).toHaveURL(listingPath);
      await expect(firstPage.getByRole("region", { name: "Auction schedule" })).toContainText("Bidding opens");
      await expect(firstPage.getByText(/Opens in /).filter({ visible: true })).toBeVisible();
      await expect(firstPage.getByLabel("Your Bid", { exact: true })).toHaveCount(0);
      const publicListing = await request.get(listingPath);
      expect(publicListing.ok()).toBe(true);
      expect(await publicListing.text()).not.toMatch(privateRegistration);
      await startRegistration(firstPage, "+12025550123");
      await firstPage.getByRole("button", { name: "Edit Details" }).click();
      await expect(firstPage.getByRole("textbox", { name: "Mobile number" })).toHaveAccessibleDescription(/pauses new bids and listing submissions/i);
      await firstPage.getByRole("textbox", { name: "Full legal name" }).fill("Private Bidder");
      await firstPage.getByRole("button", { name: "Save Details" }).click();
      await expect(firstPage.getByText(/Private Bidder · ••• 0123/)).toBeVisible();
      await finishRegistration(firstPage, listingPath);
      await expect(firstPage.getByText("Private Bidder")).toHaveCount(0);
      await expect(firstPage.getByLabel("Your Bid", { exact: true })).toHaveCount(0);
      await firstPage.goto("/account/profile#register-to-sell");
      await expect(firstPage.getByRole("heading", { name: "Bidder Registration Complete" })).toBeVisible();
      await expect(firstPage.getByRole("button", { name: "Send Code" })).toHaveCount(0);
      await completeSellerRegistration(firstPage);
      await expect(firstPage.getByRole("heading", { name: "Bidder Registration Complete" })).toBeVisible();
      await sellerPage.getByRole("button", { name: "Cancel Schedule" }).click();
      await sellerPage.getByRole("button", { name: "Confirm Cancellation" }).click();
      await expect(sellerPage.getByLabel("Start Immediately")).toBeChecked();
      await expect(sellerPage.getByRole("region", { name: "Auction schedule" })).toHaveCount(0);
      await sellerPage.getByLabel("End Time").fill(new Date(Date.now() + 600_000).toISOString().slice(0, 16));
      await sellerPage.getByLabel("Starting Bid").fill("10000");
      await sellerPage.getByLabel("Bid Increment").fill("500");
      const started = sellerPage.waitForResponse((response) => response.url().endsWith("/api/auction-start"));
      await sellerPage.getByRole("button", { name: "Start an Auction" }).click();
      expect((await started).status()).toBe(201);
    });

    await test.step("Admin features a live auction and restores the automatic homepage choice", async () => {
      const original = await database.collection("Listing").findOne({ _id: id });
      if (!original) throw new Error("Missing live auction");
      const newer = new ObjectId();
      await database.collection("Listing").insertOne({
        ...original, _id: newer, model: "Boxster", createdAt: new Date(),
      });
      await adminPage.goto("/admin");
      await adminPage.getByRole("link", { name: "Featured auctions" }).click();
      const hero = adminPage.getByText("Current homepage hero");
      const toggle = adminPage.getByRole("switch", { name: vehicle });
      await expect(hero).toContainText("Boxster");
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect(hero).toContainText("Cayman");
      await firstPage.goto("/");
      await expect(firstPage.getByRole("article", { name: /Featured vehicle: 2021 Porsche Cayman/i })).toBeVisible();
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect(hero).toContainText("Boxster");
      await firstPage.goto(`/listing/${newer}`);
      await expect(firstPage.getByLabel("Your Bid", { exact: true })).toBeEnabled();
      await adminPage.goto(`/listing/${newer}`);
      await startRegistration(adminPage, "+12025550125");
      await listings.updateOne({ _id: newer }, { $set: { auctionEndsAt: new Date(Date.now() - 1000) } });
      await finishRegistration(adminPage, `/listing/${newer}`);
      await expect(adminPage.getByRole("button", { name: "Review Bid" })).toHaveCount(0);
      await listings.deleteOne({ _id: newer });
    });

    await test.step("Seller sees the listing title above the photo on mobile", async () => {
      const viewport = sellerPage.viewportSize()!;
      await sellerPage.setViewportSize({ width: 412, height: 915 });
      await sellerPage.goto("/");
      const inventory = sellerPage.getByRole("region", { name: "Inventory" });
      const card = inventory.getByRole("listitem").filter({ hasText: vehicle });
      const title = card.getByRole("heading", { name: vehicle });
      await expect(title).toBeVisible();
      const photo = card.locator("img");
      await expect(photo).toBeVisible();
      const headingBox = (await title.boundingBox())!;
      expect(headingBox.y + headingBox.height).toBeLessThanOrEqual((await photo.boundingBox())!.y);
      await sellerPage.setViewportSize(viewport);
    });

    await test.step("First bidder retries a committed bid after losing the response", async () => {
      await firstPage.goto(listingPath);
      await winnerPage.goto(listingPath);
      await expect(winnerPage.getByLabel("Your Bid", { exact: true })).toBeDisabled();
      const rejected = await winnerPage.request.post("/api/place-bid", {
        data: { listingId: id.toHexString(), bidAmount: 10000 }, headers: { "Idempotency-Key": "before-registration-0001" },
      });
      expect(rejected.status()).toBe(403);
      expect(await rejected.json()).toMatchObject({ error: expect.stringContaining("registration") });
      await startRegistration(winnerPage, "+12025550124");
      const keys: (string | undefined)[] = [];
      let committed: AcceptedBidResponse | undefined;
      let replay: AcceptedBidResponse | undefined;
      await firstPage.route("**/api/place-bid", async (route) => {
        keys.push(route.request().headers()["idempotency-key"]);
        const response = await route.fetch();
        if (keys.length === 1) {
          if (response.ok()) committed = await response.json();
          // A phone change in another tab must leave the retry action available.
          const record = await repositories.marketplaceRegistrations.find(first.id);
          await repositories.marketplaceRegistrations.saveDetails(first.id, record!.revision, "Private Buyer", "+12025550126");
          await route.abort();
        } else {
          if (response.ok()) replay = await response.json();
          await route.fulfill({ response });
        }
      });
      await confirmBid(firstPage, 10_000);
      await expect(firstPage.getByRole("button", { name: "Retry Same Bid" })).toBeVisible();
      await firstPage.getByRole("button", { name: "Retry Same Bid" }).click();
      await expect(firstPage.getByText("Your bid of $10,000 was accepted.")).toBeVisible();
      expect(keys[0]).toBeTruthy();
      expect(keys).toEqual([keys[0], keys[0]]);
      expect(committed?.bid.amount).toBe(10_000);
      expect(replay).toEqual(committed);
      expect(await database.collection("Bid").countDocuments({ listingId: id })).toBe(1);
    });

    await test.step("Second bidder outbids and extends the auction in the final two minutes", async () => {
      const nearEnd = new Date(Date.now() + 90_000);
      await listings.updateOne({ _id: id }, { $set: { auctionEndsAt: nearEnd } });
      await finishRegistration(winnerPage, listingPath);
      await expect(winnerPage.getByLabel("Your Bid", { exact: true })).toHaveAttribute("placeholder", "10,500");
      const accepted = winnerPage.waitForResponse((response) => response.url().endsWith("/api/place-bid"));
      await confirmBid(winnerPage, 10_500);
      const response = await accepted;
      expect(response.status()).toBe(201);
      const bid: AcceptedBidResponse = await response.json();
      expect(Date.parse(bid.auctionEndsAt)).toBe(Date.parse(bid.bid.createdAt) + 120_000);
      expect(Date.parse(bid.auctionEndsAt)).toBeGreaterThan(nearEnd.getTime());
      expect((await listings.findOne({ _id: id }))?.auctionEndsAt.toISOString()).toBe(bid.auctionEndsAt);
      await expect(winnerPage.getByText("You’re leading")).toBeVisible();
    });

    await test.step("Seller compares accepted bids and bidders while the buyer sees only their own listings", async () => {
      await sellerPage.goto("/account/listings");
      await sellerPage.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Seller Analytics" }).click();
      await expect(sellerPage.getByRole("button", { name: "Bids 2", exact: true })).toBeVisible();
      const viewport = sellerPage.viewportSize()!;
      await sellerPage.setViewportSize({ width: 375, height: 845 });
      const bidders = sellerPage.getByRole("button", { name: "Bidders 2", exact: true });
      await bidders.click();
      await expect(bidders).toHaveAttribute("aria-pressed", "true");
      await expect(sellerPage.getByRole("link", { name: vehicle })).toHaveAttribute("href", listingPath);
      await expect(sellerPage.getByRole("button", { name: "Watchers 0" })).toBeVisible();
      const watch = await firstPage.request.post("/api/update-watchlist", { data: { listingId: id.toHexString(), watching: true } });
      expect(watch.ok()).toBe(true);
      await sellerPage.getByRole("button", { name: "Refresh analytics" }).click();
      await expect(sellerPage.getByRole("button", { name: "Watchers 1" })).toBeVisible();
      expect(await sellerPage.content()).not.toMatch(privateRegistration);
      await expect(bidders).toHaveAttribute("aria-pressed", "true");
      await sellerPage.setViewportSize(viewport);
      await firstPage.goto("/account/analytics");
      await expect(firstPage.getByRole("heading", { name: "No Listings Yet" })).toBeVisible();
      await expect(firstPage.getByText(vehicle)).toHaveCount(0);
    });

    await test.step("Finalization records a win and exposes the sale to both parties", async () => {
      await listings.updateOne({ _id: id }, { $set: { auctionEndsAt: new Date(Date.now() - 1_000) } });
      const response = await request.get("/api/cron/finalize-auctions", {
        headers: { Authorization: "Bearer browser-test-cron-secret" },
      });
      expect(response.ok()).toBe(true);
      expect(await response.json()).toMatchObject({ finalized: 1, failed: 0 });
      await winnerPage.reload();
      // The streamed page can briefly contain a hidden copy of the result.
      await expect(winnerPage.getByText(/sold to Winning Bidder/i).filter({ visible: true })).toBeVisible();
      await winnerPage.goto("/account/shipments");
      await expect(winnerPage.getByText(/auction won/i).filter({ visible: true })).toBeVisible();
      await expect(winnerPage.getByRole("heading", { name: vehicle })).toBeVisible();
      expect(await winnerPage.content()).not.toMatch(privateRegistration);
      await sellerPage.goto("/account/shipments");
      await sellerPage.getByRole("tab", { name: /sales/i }).click();
      await expect(sellerPage.getByText(/Private Buyer|12025550124/)).toHaveCount(0);
      await expect(sellerPage.getByText(/sold at auction/i).filter({ visible: true })).toBeVisible();
      await expect(sellerPage.getByRole("heading", { name: vehicle })).toBeVisible();
    });

    await test.step("Buyer reports a pickup problem privately and an independent admin resolves it", async () => {
      const description = "The seller missed our agreed pickup time.";
      const note = "Internal call record for support.";
      const resolution = "Both parties agreed to a new pickup time.";
      await winnerPage.setViewportSize({ width: 375, height: 812 });
      await winnerPage.getByRole("button", { name: "Report a Problem" }).click();
      await winnerPage.getByLabel("Problem category").selectOption("pickup");
      await winnerPage.getByLabel("What happened?").fill(description);
      await winnerPage.getByRole("button", { name: "Submit Report" }).click();
      await expect(winnerPage.getByText("Submitted", { exact: true })).toBeVisible();
      const outsider = await firstPage.request.post(`/api/listing/${id}/reports`, { data: { number: 1, category: "pickup", description } });
      expect(outsider.status()).toBe(404);
      await sellerPage.reload();
      await expect(sellerPage.getByRole("button", { name: "Report a Problem" })).toBeVisible();
      expect(await sellerPage.content()).not.toContain(description);

      await adminPage.goto("/admin");
      await adminPage.getByRole("link", { name: "Problem reports" }).click();
      await expect(adminPage.getByText(description)).toBeVisible();
      await adminPage.getByRole("button", { name: "Start Review" }).click();
      await expect(adminPage.getByText("In review", { exact: true })).toBeVisible();
      await adminPage.getByRole("button", { name: "Add Internal Note" }).click();
      await adminPage.getByLabel(/Internal note/).fill(note);
      await adminPage.getByRole("button", { name: "Save Note" }).click();
      await expect(adminPage.getByText(note)).toBeVisible();
      await adminPage.getByRole("button", { name: "Resolve Report" }).click();
      await adminPage.getByLabel(/Resolution · Visible/).fill(resolution);
      await adminPage.getByRole("button", { name: "Confirm Resolution" }).click();
      await expect(adminPage.getByText("No active reports on this page.")).toBeVisible();
      await adminPage.getByRole("link", { name: "Resolved" }).click();
      await expect(adminPage.getByText(resolution)).toBeVisible();
      await expect(adminPage.getByText(note)).toBeVisible();

      await winnerPage.goto("/account/notifications");
      await expect(winnerPage.getByRole("heading", { name: /Your problem report was resolved/ })).toBeVisible();
      const inbox = await winnerPage.content();
      for (const text of [description, note, resolution]) expect(inbox).not.toContain(text);
      await winnerPage.getByRole("link", { name: "View Resolution" }).click();
      await expect(winnerPage).toHaveURL(`/account/shipments#report-${id}-1`);
      const responseText = winnerPage.getByRole("region", { name: "Private problem reports" }).getByText(resolution);
      await expect(responseText).toBeInViewport();
      await expect.poll(async () => (await repositories.notifications.list(winner.id, false, null))
        .find(item => item.kind === "report")?.readAt).toBeInstanceOf(Date);
      expect(await winnerPage.content()).not.toContain(note);
      await expect(winnerPage.getByRole("button", { name: "Report a Problem" })).toBeVisible();
      await sellerPage.reload();
      await expect(sellerPage.getByRole("button", { name: "Report a Problem" })).toBeVisible();
      expect(await sellerPage.content()).not.toContain(resolution);
      await sellerPage.goto("/account/notifications");
      await expect(sellerPage.getByRole("link", { name: "View Resolution" })).toHaveCount(0);
    });
  });
});

test("a watched auction opens at zero with strict validators and no real-time updates", async ({ browser, request }) => {
  // Exercise the real HTTP writers with all three strict schema changes.
  await withEmptyDatabase(browser, ["User", "Listing", "Notification"], async database => {
    const repositories = createNativeRepositories(database);
    const hashedPassword = await bcrypt.hash(password, 4);
    const [seller, watcher] = await Promise.all(["seller", "watcher"].map(name =>
      repositories.users.create({ name, email: name + "@example.test", hashedPassword, emailVerified: new Date() }),
    ));
    const { id } = await repositories.listingAuthoring.create(seller.id, listingSchema.parse({
      make: "Porsche", model: "Cayman", year: 2021, miles: 24000, location: "Boston, MA",
      description: "A well-maintained Cayman with a documented ownership history.",
      transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean",
      serviceHistory: "Annual oil service documented.", modifications: "None known.", knownFlaws: "None known.",
      images: [photo],
    }), new Date());
    await database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: { reviewStatus: "APPROVED" } });
    const [sellerPage, buyerPage] = await Promise.all([signIn(browser, seller.email!), signIn(browser, watcher.email!)]);
    await buyerPage.setViewportSize({ width: 390, height: 844 });
    expect((await buyerPage.request.post("/api/update-watchlist", { data: { listingId: id, watching: true } })).ok()).toBe(true);
    // The API accepts second precision, so the test needn't wait a whole minute.
    const startTime = Date.now() + 10000;
    const scheduled = await sellerPage.request.post("/api/auction-start", {
      data: { listingId: id, startingBid: 10000, bidIncrement: 500, startTime, endTime: startTime + 7200000 },
    });
    expect(scheduled.status()).toBe(201);
    const batch = await request.get("/api/cron/start-auctions", { headers: { Authorization: "Bearer browser-test-cron-secret" } });
    expect(await batch.json()).toMatchObject({ opened: 0, reminded: 1, failed: 0 });
    await buyerPage.goto(`/listing/${id}`);
    await expect(buyerPage.getByText(/Opens in /).filter({ visible: true })).toBeVisible();
    await expect(buyerPage.getByLabel("Your Bid", { exact: true })).toHaveCount(0);
    await expect(buyerPage.getByLabel("Your Bid", { exact: true }).filter({ visible: true })).toBeVisible({ timeout: 20000 });
    expect(await repositories.notifications.list(watcher.id, true, null)).toMatchObject([
      { title: "A watched auction is live" }, { title: "Bidding opens soon" },
    ]);
  });
});
