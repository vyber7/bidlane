import { agreements } from "../domain/account/marketplace-registration";
import { expect, test, type Page } from "@playwright/test";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { listingSchema } from "../domain/schemas/listing";
import { createNativeRepositories } from "../prisma/native/repositories";
import { completeSellerRegistration, password, photo, requestCode, signIn, verifyPhone, withEmptyDatabase } from "./support";

const cron = { Authorization: "Bearer browser-test-cron-secret" };
const vehicle = "2021 Porsche Cayman";
const buyerProblem = "The payment I sent was reversed by my bank.";
const sellerProblem = "The buyer has not returned the signed bill of sale.";
const resolution = "BidLane has closed this sale. The seller may relist the vehicle.";
const reason = "Bank confirmed a chargeback on the full purchase price.";

async function openSales(page: Page) {
  await page.goto("/account/shipments");
  await page.getByRole("tab", { name: /sales/i }).click();
}

async function confirmSteps(page: Page, role: "buyer" | "seller") {
  for (const step of ["payment", "paperwork", "pickup"]) {
    const box = page.getByRole("checkbox", { name: `Confirm ${step} as ${role}` });
    // The checkbox reflects the saved Confirmation, so wait for the server rather than using check().
    await box.click();
    await expect(box).toBeChecked();
    await expect(box).toBeEnabled();
  }
}

async function fileReport(page: Page, category: string, description: string) {
  await page.getByRole("button", { name: "Report a Problem" }).click();
  await page.getByLabel("Problem category").selectOption(category);
  await page.getByLabel("What happened?").fill(description);
  await page.getByRole("button", { name: "Submit Report" }).click();
  await expect(page.getByText(description)).toBeVisible();
}

test("an independent administrator declares a Failed handoff after a completed checklist", async ({ browser, request }) => {
  // Adopt every strict validator before any writer runs, as the rollout requires.
  await withEmptyDatabase(browser, "all", async database => {
    const repositories = createNativeRepositories(database);
    const hashedPassword = await bcrypt.hash(password, 4);
    const [seller, buyer, admin, viewer] = await Promise.all(
      [["Handoff Seller", "seller"], ["Handoff Buyer", "buyer"], ["Independent Admin", "admin"], ["Unrelated Viewer", "viewer"]]
        .map(([name, handle]) => repositories.users.create({
          name, email: `${handle}@example.test`, hashedPassword, emailVerified: new Date(),
        })),
    );
    await database.collection("User").updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "ADMIN" } });
    await database.collection<import("../prisma/native/marketplace-registration").Registration>("MarketplaceRegistration").insertOne({
      _id: buyer.id, revision: crypto.randomUUID(), legalName: "Private Buyer", phone: "+12025550123",
      phoneVerifiedAt: new Date(), bidderAgreementVersion: agreements.bidder.version, bidderAcceptedAt: new Date(),
    });
    const listings = database.collection("Listing");
    const approved = async (make: string, model: string, year: number) => {
      const { id } = await repositories.listingAuthoring.create(seller.id, listingSchema.parse({
        make, model, year, miles: 24000, location: "Boston, MA",
        description: "A well-maintained vehicle with a documented ownership history.",
        transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean",
        serviceHistory: "Annual oil service documented.", modifications: "None known.", knownFlaws: "None known.",
        images: [photo],
      }), new Date());
      await listings.updateOne({ _id: new ObjectId(id) }, { $set: { reviewStatus: "APPROVED" } });
      return id;
    };
    const id = await approved("Porsche", "Cayman", 2021);
    const unsoldId = await approved("Mazda", "MX-5", 2019);
    // Seed the ownership entry the upload API registers, so Relisting can reuse the photo.
    await repositories.assets.register({
      id: "failed-handoff-photo", userId: seller.id, listingId: id, kind: "PHOTO",
      url: photo, bytes: 68, format: "png",
    });

    const [sellerPage, buyerPage, adminPage, viewerPage] = await Promise.all(
      [seller, buyer, admin, viewer].map(user => signIn(browser, user.email!)),
    );

    await test.step("Auctions end Sold and Unsold through the real commands", async () => {
      for (const listingId of [id, unsoldId]) {
        const started = await sellerPage.request.post("/api/auction-start", {
          data: { listingId, startingBid: 10000, bidIncrement: 500, endTime: Date.now() + 3_600_000 },
        });
        expect(started.status()).toBe(201);
      }
      const bid = await buyerPage.request.post("/api/place-bid", {
        data: { listingId: id, bidAmount: 10000 }, headers: { "Idempotency-Key": "failed-handoff-bid-0001" },
      });
      expect(bid.status()).toBe(201);
      await listings.updateMany({}, { $set: { auctionEndsAt: new Date(Date.now() - 1_000) } });
      const finalized = await request.get("/api/cron/finalize-auctions", { headers: cron });
      expect(await finalized.json()).toMatchObject({ finalized: 2, failed: 0 });
    });

    await test.step("Before any failure, Sold stays ineligible for Relisting and Unsold stays eligible", async () => {
      await sellerPage.goto(`/listing/${id}`);
      await expect(sellerPage.getByText("Sold to Handoff Buyer", { exact: false }).filter({ visible: true })).toBeVisible();
      await expect(sellerPage.getByRole("button", { name: "Relist Vehicle" })).toHaveCount(0);
      await sellerPage.goto(`/listing/${unsoldId}`);
      await expect(sellerPage.getByRole("button", { name: "Relist Vehicle" }).filter({ visible: true })).toBeVisible();
    });

    await test.step("Buyer and seller record all six Confirmations", async () => {
      await buyerPage.goto("/account/shipments");
      await confirmSteps(buyerPage, "buyer");
      await openSales(sellerPage);
      await confirmSteps(sellerPage, "seller");
      await expect(sellerPage.getByText("Transaction complete", { exact: true })).toBeVisible();
      await adminPage.goto("/admin/analytics?days=30");
      const handoffs = adminPage.getByRole("region", { name: "Handoffs" });
      await expect(handoffs.getByText("1 of 1 handoff complete", { exact: true })).toBeVisible();
      await expect(handoffs.getByText(/1 of 1 completed handoff timed/)).toBeVisible();
      await expect(handoffs.getByText("0 of 1 handoff with at least one report")).toBeVisible();
    });

    const stalePage = await sellerPage.context().newPage();
    const completion = `/api/listing/${id}/completion`;
    await test.step("Both parties file independent Problem reports, and the seller leaves a page open", async () => {
      await fileReport(buyerPage, "payment", buyerProblem);
      await fileReport(sellerPage, "paperwork", sellerProblem);
      // Hold the open page at its current state, so its next edit is a stale request.
      await stalePage.route(`**${completion}`, route => route.request().method() === "GET" ? route.abort() : route.fallback());
      await openSales(stalePage);
      await expect(stalePage.getByRole("checkbox", { name: "Confirm payment as seller" })).toBeEnabled();
      // Open reports alone never make a Sold Auction eligible for Relisting.
      await sellerPage.goto(`/listing/${id}`);
      await expect(sellerPage.getByText("Sold to Handoff Buyer", { exact: false }).filter({ visible: true })).toBeVisible();
      await expect(sellerPage.getByRole("button", { name: "Relist Vehicle" })).toHaveCount(0);
      // Neither participant can declare a failure with a direct request.
      for (const [page, reporter] of [[buyerPage, buyer.id], [sellerPage, seller.id]] as const) {
        const direct = await page.request.patch("/api/admin/reports", { data: {
          id: `${id}:${reporter}:1`, revision: 0, action: "resolve-and-declare-failure", confirmed: true,
          resolution, category: "other", explanation: reason,
        } });
        expect(direct.status()).toBe(403);
      }
      expect((await listings.findOne({ _id: new ObjectId(id) }))?.handoffFailedAt ?? null).toBeNull();
    });

    await test.step("The administrator cancels, then confirms a Failed handoff on the buyer's report", async () => {
      await adminPage.goto("/admin/reports");
      const buyerCase = adminPage.getByRole("listitem").filter({ hasText: buyerProblem });
      await buyerCase.getByRole("button", { name: "Resolve and Declare Failed Handoff" }).click();
      await buyerCase.getByLabel(/Resolution · Visible to the reporter/).fill(resolution);
      await buyerCase.getByLabel(/Failure category/).selectOption({ label: "Payment reversal" });
      await buyerCase.getByLabel("Explanation").fill(reason);
      await buyerCase.getByRole("button", { name: "Review Declaration" }).click();
      const dialog = adminPage.getByRole("dialog", { name: `Declare a Failed Handoff for the ${vehicle}?` });
      await expect(dialog).toContainText("permanent");
      await expect(dialog).toContainText("relist the vehicle");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      expect((await listings.findOne({ _id: new ObjectId(id) }))?.handoffFailedAt ?? null).toBeNull();

      await buyerCase.getByRole("button", { name: "Review Declaration" }).click();
      const declared = adminPage.waitForResponse(response =>
        new URL(response.url()).pathname === "/api/admin/reports" && response.request().method() === "PATCH");
      await dialog.getByRole("button", { name: "Declare Failed Handoff" }).click();
      expect((await declared).status()).toBe(200);
      await expect(adminPage.getByText(buyerProblem)).toHaveCount(0);
      const sellerCase = adminPage.getByRole("listitem").filter({ hasText: sellerProblem });
      await expect(sellerCase.getByText("Failed handoff", { exact: true })).toBeVisible();
      await expect(sellerCase.getByRole("button", { name: "Resolve Report" })).toBeVisible();
      await expect(sellerCase.getByRole("button", { name: "Resolve and Declare Failed Handoff" })).toHaveCount(0);

      await adminPage.getByRole("link", { name: "Resolved" }).click();
      const decision = adminPage.getByRole("listitem").filter({ hasText: buyerProblem });
      await expect(decision.getByText(/Failed handoff declared · Independent Admin/)).toBeVisible();
      await expect(decision.getByText("Payment reversal", { exact: true })).toBeVisible();
      await expect(decision.getByText(reason)).toBeVisible();
      expect(await listings.findOne({ _id: new ObjectId(id) })).toMatchObject({
        result: "SOLD", handoffFailureCategory: "paymentReversal", completionReminderDueAt: null,
        paymentBuyerConfirmedAt: expect.any(Date), pickupSellerConfirmedAt: expect.any(Date),
      });
    });

    await test.step("A stale checklist edit is rejected and the page shows the Failed handoff", async () => {
      const edit = stalePage.waitForResponse(response =>
        new URL(response.url()).pathname === completion && response.request().method() === "PATCH");
      await stalePage.getByRole("checkbox", { name: "Confirm payment as seller" }).click();
      expect((await edit).status()).toBe(409);
      await expect(stalePage.getByText("Failed handoff", { exact: true })).toBeVisible();
      expect(await listings.findOne({ _id: new ObjectId(id) })).toMatchObject({ paymentSellerConfirmedAt: expect.any(Date) });
      await stalePage.close();
    });

    await test.step("Participants see the read-only Failed handoff and the right notices, without the private reason", async () => {
      await buyerPage.goto("/account/notifications");
      await expect(buyerPage.getByRole("heading", { name: "Failed handoff" })).toBeVisible();
      await expect(buyerPage.getByRole("heading", { name: /Your problem report was resolved/ })).toBeVisible();
      await buyerPage.getByRole("link", { name: "View Handoff" }).click();
      await expect(buyerPage).toHaveURL(`/account/shipments#transaction-${id}`);
      await expect(buyerPage.getByText("Failed handoff", { exact: true })).toBeVisible();
      await expect(buyerPage.getByRole("checkbox", { name: "Confirm pickup as buyer" })).toBeDisabled();
      await expect(buyerPage.getByRole("checkbox", { name: "Confirm pickup as buyer" })).toBeChecked();
      await expect(buyerPage.getByText(resolution)).toBeVisible();
      // Participants may still file a new report after a Failed handoff.
      await expect(buyerPage.getByRole("button", { name: "Report a Problem" })).toBeVisible();

      await sellerPage.goto("/account/notifications");
      await expect(sellerPage.getByRole("heading", { name: "Failed handoff" })).toBeVisible();
      await expect(sellerPage.getByRole("link", { name: "View Resolution" })).toHaveCount(0);
      await openSales(sellerPage);
      await expect(sellerPage.getByRole("tabpanel", { name: /sales/i }).getByText("Failed handoff", { exact: true })).toBeVisible();
      expect(await sellerPage.content()).not.toContain(resolution);
      // The Failure reason never reaches either participant's pages or the checklist API.
      for (const page of [buyerPage, sellerPage]) {
        const checklist = await page.request.get(completion);
        expect(await checklist.json()).toMatchObject({ failed: true });
        const views = [JSON.stringify(await checklist.json())];
        for (const path of ["/account/notifications", "/account/shipments", `/listing/${id}`]) {
          await page.goto(path);
          views.push(await page.content());
        }
        for (const html of views) for (const text of [reason, "Payment reversal", "paymentReversal"]) expect(html).not.toContain(text);
      }
    });

    await test.step("An unrelated viewer sees only the public Sold Result and is refused private routes", async () => {
      await viewerPage.goto(`/listing/${id}`);
      await expect(viewerPage.getByText("Sold to Handoff Buyer", { exact: false }).filter({ visible: true })).toBeVisible();
      const html = await viewerPage.content();
      for (const text of ["Failed handoff", "Handoff History", reason, resolution, "Payment reversal"]) expect(html).not.toContain(text);
      // Admin pages stream a loading state first, so a refusal arrives as the Not Found page.
      for (const path of ["/admin/reports?status=resolved", "/admin/analytics"]) {
        await viewerPage.goto(path);
        await expect(viewerPage.getByRole("heading", { name: "Page Not Found" })).toBeVisible();
        const html = await viewerPage.content();
        for (const text of [reason, resolution, buyerProblem, "Handoff failure rate", "Handoff completion rate", "Problem report rate"])
          expect(html).not.toContain(text);
      }
      expect((await viewerPage.request.get(completion)).status()).toBe(404);
      const direct = await viewerPage.request.patch("/api/admin/reports", { data: {
        id: `${id}:${seller.id}:1`, revision: 0, action: "resolve-and-declare-failure", confirmed: true,
        resolution, category: "other", explanation: reason,
      } });
      expect(direct.status()).toBe(403);
    });

    await test.step("Ordinary Resolution closes the seller's report without changing the declaration", async () => {
      // Compare only the Handoff: earlier pages can still record views on the Listing.
      const handoffFields = ["result", "highestBidderId", "handoffFailedAt", "handoffFailureCategory",
        "completionReminderDueAt", "completionReminderClaimedFor", ...["payment", "paperwork", "pickup"]
          .flatMap(step => [`${step}BuyerConfirmedAt`, `${step}SellerConfirmedAt`])];
      const handoff = async () => {
        const listing = await listings.findOne({ _id: new ObjectId(id) }, { projection: { _id: 0, ...Object.fromEntries(handoffFields.map(field => [field, 1])) } });
        expect(listing).toMatchObject({ handoffFailureCategory: "paymentReversal", paymentBuyerConfirmedAt: expect.any(Date) });
        return listing;
      };
      const before = await handoff();
      await adminPage.goto("/admin/reports");
      await adminPage.getByRole("button", { name: "Resolve Report" }).click();
      await adminPage.getByLabel(/Resolution · Visible/).fill("We have shared the paperwork guidance with both parties.");
      await adminPage.getByRole("button", { name: "Confirm Resolution" }).click();
      await expect(adminPage.getByText("No active reports on this page.")).toBeVisible();
      expect(await handoff()).toEqual(before);
      await sellerPage.goto("/account/notifications");
      await expect(sellerPage.getByRole("link", { name: "View Resolution" })).toBeVisible();
      expect(await database.collection("Notification").countDocuments({ eventKey: `handoff-failed:${id}` })).toBe(2);
    });

    await test.step("The seller relists through fresh Review while the original stays Sold", async () => {
      await sellerPage.goto(`/listing/${unsoldId}`);
      await expect(sellerPage.getByRole("button", { name: "Relist Vehicle" }).filter({ visible: true })).toBeVisible();
      await sellerPage.goto(`/listing/${id}`);
      await sellerPage.getByRole("button", { name: "Relist Vehicle" }).filter({ visible: true }).click();
      await expect(sellerPage).toHaveURL(/\/submit-listing\?draft=[a-f0-9]{24}$/);
      await expect(sellerPage.getByLabel("Model", { exact: true })).toHaveValue("Cayman");
      await sellerPage.getByRole("button", { name: /continue to condition/i }).click();
      await sellerPage.getByRole("button", { name: /continue to photos/i }).click();
      await expect(sellerPage.getByText(/1 \/ 20 photos/)).toBeVisible();
      await sellerPage.getByRole("button", { name: /preview listing/i }).click();
      const draftUrl = sellerPage.url();
      await sellerPage.getByRole("button", { name: "Register to Sell" }).click();
      await requestCode(sellerPage, "+12025550129", "Private Seller");
      await verifyPhone(sellerPage);
      await completeSellerRegistration(sellerPage);
      await sellerPage.getByRole("link", { name: "Return to Draft" }).click();
      await expect(sellerPage).toHaveURL(draftUrl);
      await expect(sellerPage.getByRole("heading", { name: "Relist Your Vehicle" })).toBeVisible();
      await expect(sellerPage.getByRole("link", { name: "original auction" })).toHaveAttribute("href", `/listing/${id}`);
      await expect(sellerPage.getByText("Listing preview · Not submitted").filter({ visible: true })).toBeVisible();
      await expect(sellerPage.getByText("Photos (1)").filter({ visible: true })).toBeVisible();
      await sellerPage.getByRole("button", { name: "Submit Listing", exact: true }).click();
      await expect(sellerPage).toHaveURL(/\/listing\/[a-f0-9]{24}$/);
      const successor = new URL(sellerPage.url()).pathname.split("/").pop()!;
      expect(successor).not.toBe(id);
      await expect(sellerPage.getByText("Awaiting review", { exact: true })).toBeVisible();
      await adminPage.goto(`/admin/listings/${successor}`);
      await adminPage.getByRole("button", { name: "Approve Listing" }).click();
      await expect(adminPage.getByText("Approved · Upcoming", { exact: true })).toBeVisible();
      const fresh = await listings.findOne({ _id: new ObjectId(successor) });
      for (const field of ["result", "highestBidderId", "handoffFailedAt"]) expect(fresh?.[field] ?? null).toBeNull();
      expect(fresh?.biddersIds ?? []).toEqual([]);
      expect(await listings.findOne({ _id: new ObjectId(id) })).toMatchObject({ result: "SOLD", handoffFailureCategory: "paymentReversal" });
    });

    await test.step("Administrator analytics count the failure separately from sell-through", async () => {
      await adminPage.goto("/admin/analytics");
      const handoffs = adminPage.getByRole("region", { name: "Handoffs" });
      await expect(handoffs.getByText("1 of 1 handoff failed")).toBeVisible();
      await expect(handoffs.getByText("0 of 1 handoff complete", { exact: true })).toBeVisible();
      await expect(handoffs.getByText("1 of 1 handoff with at least one report")).toBeVisible();
      await expect(handoffs.getByRole("row", { name: /Payment reversal/ })).toContainText("100%");
      await expect(handoffs.getByRole("row", { name: /Buyer failed to pay/ })).toContainText("0%");
      // The failure leaves sell-through unchanged: one Sold of two finalized Auctions.
      await expect(adminPage.getByText(/^1 of 2 .*sold$/).filter({ visible: true })).toBeVisible();
      expect(await adminPage.content()).not.toContain(reason);
    });
  });
});
