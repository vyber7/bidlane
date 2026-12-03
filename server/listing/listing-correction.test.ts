import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listingSchema } from "@/domain/schemas/listing";

type StoredListing = Record<string, unknown> & { id: string; userId: string; status: string; reviewRevision: number; images: string[] };
const store = vi.hoisted(() => ({ listings: new Map<string, StoredListing>(), assets: new Set<string>(), beforeSave: undefined as (() => unknown) | undefined }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({
    assets: {
      findOwned: async ({ userId, urls }: { userId: string; urls: string[] }) =>
        urls.filter((url) => store.assets.has(`${userId}:${url}`)).map((url) => ({ url })),
    },
    listingAuthoring: {
      find: async (id: string) => structuredClone(store.listings.get(id) ?? null),
      // Mirrors the guarded save: only the seller's Upcoming Listing at the loaded
      // revision changes, recording the Correction with the revision it produces.
      saveCorrection: async (id: string, userId: string, revision: number, changes: Record<string, unknown>) => {
        await store.beforeSave?.();
        const listing = store.listings.get(id);
        if (!listing || listing.userId !== userId || listing.status !== "UPCOMING" || listing.reviewRevision !== revision) return { count: 0 };
        store.listings.set(id, { ...listing, ...structuredClone(changes) });
        return { count: 1 };
      },
    },
  }),
}));
import { correctListing, type Correction } from "./listing-correction";

const listingId = "abcdef0123456789abcdef01";
const seller = "seller";
const target = { listingId, sellerId: seller };
const photo = (name: string) => `https://res.cloudinary.com/demo/image/upload/listing-${listingId}/${name}.jpg`;
const record = { label: "Service receipt", url: "https://res.cloudinary.com/demo/image/upload/receipt.pdf" };
const details = { year: 2020, make: "Porsche", model: "911", miles: 100, location: "New York", description: "Updated description", reservePrice: null, vin: "", vehicleRecords: [], transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", serviceHistory: "Unknown", modifications: "None known", knownFlaws: "Paint chips", images: [photo("car")] };
const saved = (): StoredListing => ({ ...details, id: listingId, userId: seller, status: "UPCOMING", reviewStatus: "APPROVED", reviewNote: "Looks good", reviewRevision: 3, images: [photo("car")], coverImage: photo("car"), vehicleRecords: null, vin: null });
/** A Correction as the PATCH route hands it over: already validated. */
const correctionKey = "correction-key-0001";
const correction = (data: Record<string, unknown> = {}, rest: Partial<Correction> = {}): Correction =>
  ({ revision: 3, data: listingSchema.parse({ ...details, ...data }), correctionKey, ...rest });
const listing = () => store.listings.get(listingId)!;
const own = (...urls: string[]) => urls.forEach((url) => store.assets.add(`${seller}:${url}`));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "demo");
  store.listings.clear(); store.assets.clear(); store.beforeSave = undefined;
  store.listings.set(listingId, saved());
});
afterEach(() => vi.unstubAllEnvs());

describe("a Correction", () => {
  it("saves the corrected details and returns the Listing to Awaiting review", async () => {
    const outcome = await correctListing(target, correction({ model: "911 Turbo" }));
    expect(outcome).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
    expect(listing()).toMatchObject({ model: "911 Turbo", reviewStatus: "PENDING", reviewNote: null, reviewRevision: 4 });
  });
  it("saves photos, the cover photo and vehicle records in the same request", async () => {
    own(photo("second"), record.url);
    const images = [photo("car"), photo("second")];
    await correctListing(target, correction({ images, vin: " wp0ab2997ys123456 ", vehicleRecords: [record] }, { coverImage: photo("second") }));
    expect(listing()).toMatchObject({ images, coverImage: photo("second"), vin: "WP0AB2997YS123456", vehicleRecords: [record], reviewStatus: "PENDING" });
  });
  it("keeps saved records when the corrected details leave them out", async () => {
    store.listings.set(listingId, { ...saved(), vehicleRecords: [record] });
    const withoutRecords = listingSchema.parse(details);
    delete withoutRecords.vehicleRecords;
    await correctListing(target, { revision: 3, data: withoutRecords, correctionKey });
    expect(listing().vehicleRecords).toEqual([record]);
  });
  it("falls back to the first photo when the chosen cover is no longer in the gallery", async () => {
    await correctListing(target, correction({}, { coverImage: photo("gone") }));
    expect(listing().coverImage).toBe(photo("car"));
  });
  it("keeps a saved photo the ledger never registered", async () => {
    await correctListing(target, correction({ make: "Ruf" }));
    expect(listing().make).toBe("Ruf");
  });
});

describe("a refused Correction", () => {
  // Who may correct, and when, is the Listing capabilities table's job. These
  // prove the operation asks it and reports each refusal without saving.
  it("is refused when the Listing no longer exists", async () => {
    store.listings.clear();
    expect(await correctListing(target, correction())).toEqual({ ok: false, reason: "not-found" });
  });
  it("is refused for anyone but the seller, even an administrator", async () => {
    expect(await correctListing({ listingId, sellerId: "admin" }, correction())).toEqual({ ok: false, reason: "not-seller" });
    expect(listing()).toEqual(saved());
  });
  it("is refused once bidding opens", async () => {
    store.listings.set(listingId, { ...saved(), status: "LIVE" });
    expect(await correctListing(target, correction())).toEqual({ ok: false, reason: "not-correctable" });
    expect(listing()).toEqual({ ...saved(), status: "LIVE" });
  });
  it("is refused as stale when sent from a page loaded at an older revision", async () => {
    expect(await correctListing(target, correction({}, { revision: 2 }))).toEqual({ ok: false, reason: "stale" });
    expect(listing()).toEqual(saved());
  });
  it("is refused as stale when a Review lands after the Listing was loaded", async () => {
    const reviewed = { ...saved(), reviewStatus: "CHANGES_REQUESTED", reviewNote: "Add the missing records.", reviewRevision: 4 };
    store.beforeSave = () => store.listings.set(listingId, reviewed);
    expect(await correctListing(target, correction())).toEqual({ ok: false, reason: "stale" });
    expect(listing()).toEqual(reviewed);
  });
  it.each([
    ["photos", { images: [photo("car"), photo("stranger")] }],
    ["records", { vehicleRecords: [record] }],
  ])("is refused for %s the seller did not upload", async (_, data) => {
    store.assets.add(`other:${photo("stranger")}`); store.assets.add(`other:${record.url}`);
    await expect(correctListing(target, correction(data))).resolves.toEqual({ ok: false, reason: "file-not-owned" });
    expect(listing()).toEqual(saved());
  });
});

describe("a retried Correction", () => {
  it("reports the original result when the first attempt committed but its response was lost", async () => {
    const sent = correction({ model: "911 Turbo" });
    await correctListing(target, sent);
    expect(await correctListing(target, sent)).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
    expect(listing()).toMatchObject({ model: "911 Turbo", reviewRevision: 4 });
  });
  it("is confirmed applied with the Listing's current Review state after a Review has moved it on", async () => {
    const sent = correction({ model: "911 Turbo" });
    await correctListing(target, sent);
    store.listings.set(listingId, { ...listing(), reviewStatus: "APPROVED", reviewRevision: 5 });
    expect(await correctListing(target, sent)).toEqual({ ok: true, reviewStatus: "APPROVED", reviewRevision: 5 });
    expect(listing()).toMatchObject({ reviewStatus: "APPROVED", reviewRevision: 5 });
  });
  it("is confirmed applied without saving after bidding has opened, while a new Correction is refused", async () => {
    // The Correction committed before bidding opened. Refusing its retry would
    // tell the seller live changes were lost; confirming it writes nothing.
    const sent = correction({ model: "911 Turbo" });
    await correctListing(target, sent);
    const live = { ...listing(), status: "LIVE", reviewStatus: "APPROVED", reviewRevision: 5 };
    store.listings.set(listingId, live);
    store.beforeSave = () => { throw new Error("A retry must not save"); };
    expect(await correctListing(target, sent)).toEqual({ ok: true, reviewStatus: "APPROVED", reviewRevision: 5 });
    expect(await correctListing(target, correction({ model: "911 GT3" }, { revision: 5, correctionKey: "correction-key-0002" })))
      .toEqual({ ok: false, reason: "not-correctable" });
    expect(listing()).toEqual(live);
  });
  it("reports the original result when a concurrent retry applies it first", async () => {
    const sent = correction({ model: "911 Turbo" });
    let first: Promise<unknown> | undefined;
    store.beforeSave = () => { store.beforeSave = undefined; return (first = correctListing(target, sent)); };
    expect(await correctListing(target, sent)).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
    await expect(first).resolves.toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
    expect(listing()).toMatchObject({ model: "911 Turbo", reviewRevision: 4 });
  });
  it("is refused as a reused key when the same key carries different changes", async () => {
    await correctListing(target, correction({ model: "911 Turbo" }));
    expect(await correctListing(target, correction({ model: "911 GT3" }))).toEqual({ ok: false, reason: "key-reused" });
    expect(listing()).toMatchObject({ model: "911 Turbo", reviewRevision: 4 });
  });
  it("with a different key at the replaced revision is still a stale conflict", async () => {
    await correctListing(target, correction({ model: "911 Turbo" }));
    expect(await correctListing(target, correction({ model: "911 GT3" }, { correctionKey: "correction-key-0002" }))).toEqual({ ok: false, reason: "stale" });
    expect(listing()).toMatchObject({ model: "911 Turbo", reviewRevision: 4 });
  });
  it("from another user with the seller's key is still refused", async () => {
    const sent = correction({ model: "911 Turbo" });
    await correctListing(target, sent);
    expect(await correctListing({ listingId, sellerId: "admin" }, sent)).toEqual({ ok: false, reason: "not-seller" });
  });
});
