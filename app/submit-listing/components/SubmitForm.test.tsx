// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SubmitForm from "./SubmitForm";
import { emptyDraftPayload, type ListingDraftDTO } from "@/domain/schemas/listing-draft";
import { expectDescribedVehicleFields } from "@/app/test/vehicle-field-limits";
import { ApiRequestError } from "@/app/hooks/api-client";

const mocks = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post, patch: mocks.patch } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next-cloudinary", () => ({
  CldImage: ({ alt, src }: { alt: string; src: string }) => <span role="img" aria-label={alt} data-src={src} />,

}));

const cloudinary = (name: string) => `https://res.cloudinary.com/demo/image/upload/${name}`;
type Uploaded = { data: { url: string } };
/** Upload requests the test holds open, in the order they were sent. */
let heldUploads: PromiseWithResolvers<Uploaded>[] = [];
let holdUploads = false;

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/submit-listing");
  heldUploads = []; holdUploads = false;
  mocks.post.mockImplementation(async (url, body) => {
    if (url === "/api/uploads") {
      if (!holdUploads) return { data: { url: cloudinary((body.get("file") as File).name) } };
      const held = Promise.withResolvers<Uploaded>();
      heldUploads.push(held);
      return held.promise;
    }
    return { data: url === "/api/listing-drafts" ? { id: body.id, revision: 1, payload: body.payload, updatedAt: new Date().toISOString(), publishedListingId: null } : { id: "new-listing" } };
  });
  mocks.patch.mockImplementation(async (url, body) => ({ data: { id: url.split("/").at(-1), revision: body.revision + 1, payload: body.payload, updatedAt: new Date().toISOString(), publishedListingId: null } }));
});
afterEach(cleanup);

async function next(name: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name })));
}

/** Chooses files through the real upload button named `button`. */
async function upload(button: string, ...names: string[]) {
  const input = screen.getByRole("button", { name: button }).previousElementSibling as HTMLInputElement;
  await act(async () => fireEvent.change(input, { target: { files: names.map((name) => new File(["bytes"], name)) } }));
}

async function finishUpload(name: string) {
  await act(async () => heldUploads.shift()!.resolve({ data: { url: cloudinary(name) } }));
}

function fillDetails() {
  for (const [label, value] of [["Make", "Porsche"], ["Model", "911"], ["Year", "2020"], ["Mileage", "42000"], ["Location", "Miami, FL"], ["Description", "One-owner enthusiast vehicle."]]) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
  }
  for (const [label, value] of [["Transmission", "Manual"], ["Drivetrain", "Rear-wheel drive"], ["Title status", "Unknown"]]) {
    fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value } });
  }
}

const registered = [] as const;
const emailOnly = ["legal-name", "phone", "seller-agreement"] as const;
const reviewedDraft: ListingDraftDTO = {
  id: "abcdef0123456789abcdef01",
  revision: 4,
  updatedAt: "2026-12-01T00:00:00Z",
  publishedListingId: null,
  payload: {
    ...emptyDraftPayload,
    step: 3,
    images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"],
    details: {
      ...emptyDraftPayload.details,
      make: "Porsche", model: "911", year: "2020", miles: "42000", location: "Miami, FL",
      description: "One-owner enthusiast vehicle.",
      transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Unknown",
      serviceHistory: "History unknown", modifications: "None known", knownFlaws: "None known",
    },
  },
};

describe("guided vehicle submission", () => {
  it("recovers the Listing from a lost Submission response after the seller makes more edits", async () => {
    vi.useFakeTimers();
    try {
      mocks.post.mockRejectedValueOnce(new Error("Connection lost after Submission committed"));
      mocks.post.mockResolvedValueOnce({ data: { id: "recovered-listing" } });
      const { rerender } = render(<SubmitForm missingSteps={registered} initialDraft={reviewedDraft} />);
      await next("Submit Listing");
      expect(screen.getByText("Unable to submit. Please try again.")).toBeDefined();
      rerender(<SubmitForm restricted missingSteps={["phone"]} initialDraft={reviewedDraft} />);
      expect(screen.getByRole("button", { name: "Register to Sell" })).toHaveProperty("disabled", true);

      await next("Edit Details");
      fireEvent.change(screen.getByLabelText("Model", { exact: true }), { target: { value: "911 Turbo" } });
      await act(async () => { vi.advanceTimersByTime(1500); });
      expect(mocks.patch).not.toHaveBeenCalled();

      await next("Retry Submission");
      expect(mocks.post).toHaveBeenLastCalledWith("/api/new-listing", { draftId: reviewedDraft.id, revision: 4 });
      expect(mocks.push).toHaveBeenCalledWith("/listing/recovered-listing");
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves unsaved edits and offers reload when Submission retry encounters a genuine revision conflict", async () => {
    const guidance = "This draft changed in another tab or device. Reload to see the latest saved version before editing again.";
    mocks.post.mockRejectedValueOnce(new Error("Connection lost"));
    mocks.post.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 409, data: { error: guidance } }));
    render(<SubmitForm missingSteps={registered} initialDraft={reviewedDraft} />);
    await next("Submit Listing");
    await next("Edit Details");
    fireEvent.change(screen.getByLabelText("Model", { exact: true }), { target: { value: "911 Turbo" } });

    await next("Retry Submission");
    expect(screen.getByRole("alert").textContent).toBe(guidance);
    expect(screen.getByRole("button", { name: "Reload Saved Draft" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Save Draft" })).toHaveProperty("disabled", true);
    expect(screen.getByLabelText("Model", { exact: true })).toHaveProperty("value", "911 Turbo");
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("blocks fractional mileage before leaving the details step", async () => {
    render(<SubmitForm missingSteps={emailOnly} />);
    fillDetails();
    fireEvent.change(screen.getByLabelText("Mileage"), { target: { value: "1.5" } });
    await next("Continue to Condition");
    expect(screen.getByText("Please enter a valid miles.")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Vehicle Details" })).toBeDefined();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("validates only the active step and requires explicit disclosures before photos", async () => {
    render(<SubmitForm missingSteps={emailOnly} />);
    await next("Continue to Condition");
    expect(screen.getByText("Please select a valid transmission.")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Vehicle Details" })).toBeDefined();
    fillDetails();
    await next("Continue to Condition");
    expect(screen.getByRole("heading", { name: "History & Condition" })).toBeDefined();
    await next("Continue to Photos");
    expect(screen.getByText("Please provide service history.")).toBeDefined();
    expect(screen.getByText("Please provide modifications.")).toBeDefined();
    expect(screen.getByText("Please provide known flaws.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Add Photos" })).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Service history"), { target: { value: "History unknown" } });
      fireEvent.change(screen.getByLabelText("Modifications"), { target: { value: "None known" } });
      fireEvent.change(screen.getByLabelText("Known flaws"), { target: { value: "None known" } });
    });
    expect(screen.queryByText("Please provide service history.")).toBeNull();
    expect(screen.queryByText("Please provide modifications.")).toBeNull();
    expect(screen.queryByText("Please provide known flaws.")).toBeNull();
    await next("Continue to Photos");
    expect(screen.getByRole("button", { name: "Add Photos" })).toBeDefined();
  });

  it("preserves edits, previews every disclosure, and submits the complete listing", async () => {
    render(<SubmitForm missingSteps={registered} />);
    fillDetails();
    fireEvent.change(screen.getByLabelText("VIN or chassis number (optional)"), { target: { value: "WP0AB2997YS123456" } });
    fireEvent.change(screen.getByLabelText("Reserve price in USD (optional)"), { target: { value: "1250000" } });
    await next("Continue to Condition");
    fireEvent.change(screen.getByLabelText("Service history"), { target: { value: "Oil service at 42,000 miles; receipts available." } });
    fireEvent.change(screen.getByLabelText("Modifications"), { target: { value: "None known" } });
    fireEvent.change(screen.getByLabelText("Known flaws"), { target: { value: "Stone chips on hood." } });
    await next("Continue to Photos");
    await upload("Add Photos", "car.jpg");
    await upload("Upload Vehicle Record", "car.jpg");
    fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } });
    await next("Preview Listing");
    let preview = screen.getByRole("article");
    expect(within(preview).getByText("WP0AB2997YS123456")).toBeDefined();
    expect(within(preview).getByText("42,000 miles")).toBeDefined();
    expect(within(preview).getByText("$1,250,000")).toBeDefined();
    expect(within(preview).getByRole("link", { name: /Service receipt/ })).toBeDefined();
    expect(within(preview).getByText("Manual")).toBeDefined();
    expect(within(preview).getByText("Rear-wheel drive")).toBeDefined();
    expect(within(preview).getByText("Unknown")).toBeDefined();
    expect(within(preview).getByText("Stone chips on hood.")).toBeDefined();
    await next("Edit Condition");
    expect(screen.getByLabelText("Known flaws")).toHaveProperty("value", "Stone chips on hood.");
    fireEvent.change(screen.getByLabelText("Known flaws"), { target: { value: "Stone chips on hood. Driver’s seat bolster wear." } });
    await next("Continue to Photos");
    await next("Preview Listing");
    preview = screen.getByRole("article");
    expect(within(preview).getByText("Stone chips on hood. Driver’s seat bolster wear.")).toBeDefined();
    await next("Submit Listing");
    const saved = mocks.post.mock.calls.find(([url]) => url === "/api/listing-drafts")![1];
    expect(saved.payload).toMatchObject({
      details: { vin: "WP0AB2997YS123456", transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Unknown", serviceHistory: "Oil service at 42,000 miles; receipts available.", modifications: "None known", knownFlaws: "Stone chips on hood. Driver’s seat bolster wear." },
      vehicleRecords: [{ label: "Service receipt", url: "https://res.cloudinary.com/demo/image/upload/car.jpg" }],
      images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"],
    });
    expect(mocks.post).toHaveBeenCalledWith("/api/new-listing", { draftId: saved.id, revision: 1 });
    expect(mocks.push).toHaveBeenCalledWith("/listing/new-listing");
  });
});

describe("draft resume and exit", () => {
  it("shows only outstanding registration steps in the editor and preview", async () => {
    const { rerender } = render(<SubmitForm />);
    expect(screen.getByText(/full legal name.*verify your email.*SMS.*seller agreement/i)).toBeDefined();
    rerender(<SubmitForm key="returning" initialDraft={reviewedDraft} missingSteps={["seller-agreement"]} />);
    expect(screen.getByText(/accept the seller agreement/i)).toBeDefined();
    expect(screen.queryByText(/verify your email|full legal name|SMS/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Register to Sell" })).toBeDefined();
    const submit = screen.getByRole("button", { name: "Submit Listing" });
    expect(submit).toHaveProperty("disabled", true);
    rerender(<SubmitForm key="returning" initialDraft={reviewedDraft} missingSteps={["phone"]} />);
    expect(screen.getByText(/confirm your mobile number by SMS/)).toBeDefined();
    expect(screen.queryByText(/accept the seller agreement/i)).toBeNull();
    expect(submit).toHaveProperty("disabled", true);
    rerender(<SubmitForm key="returning" initialDraft={reviewedDraft} missingSteps={registered} />);
    expect(screen.queryByRole("button", { name: "Register to Sell" })).toBeNull();
    expect(submit).toHaveProperty("disabled", false);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("offers a way back to Profile when a stale preview is refused", async () => {
    const error = "Complete seller registration in Account → Profile before submitting a draft.";
    mocks.post.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 403, data: { error, code: "registration-required" } }));
    render(<SubmitForm missingSteps={registered} initialDraft={reviewedDraft} />);
    await next("Submit Listing");
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(screen.queryByRole("button", { name: "Retry Submission" })).toBeNull();
    await next("Review Profile");
    expect(mocks.push).toHaveBeenCalledWith(`/account/profile?draft=${reviewedDraft.id}#register-to-sell`);
  });

  it("keeps a selling restriction distinct from pending registration steps", async () => {
    const error = "Selling is restricted. See your profile for details.";
    mocks.post.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 403, data: { error } }));
    render(<SubmitForm missingSteps={registered} initialDraft={reviewedDraft} />);
    await next("Submit Listing");
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(screen.queryByRole("button", { name: "Review Profile" })).toBeNull();
  });

  it("offers registration during rollout while still requiring verified email", async () => {
    const { rerender } = render(<SubmitForm registrationRequired={false} initialDraft={reviewedDraft} />);
    const submit = screen.getByRole("button", { name: "Submit Listing" });
    expect(submit).toHaveProperty("disabled", true);
    rerender(<SubmitForm missingSteps={emailOnly} registrationRequired={false} initialDraft={reviewedDraft} />);
    expect(submit).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Register to Sell" })).toBeDefined();
  });

  it("saves the latest incomplete details before opening seller registration", async () => {
    render(<SubmitForm />);
    fireEvent.change(screen.getByLabelText("Make", { exact: true }), { target: { value: "Porsche" } });
    await next("Register to Sell");
    const draftId = new URL(window.location.href).searchParams.get("draft");
    expect(draftId).toMatch(/^[a-f0-9]{24}$/);
    expect(mocks.post).toHaveBeenCalledWith("/api/listing-drafts", expect.objectContaining({
      id: draftId, payload: expect.objectContaining({ details: expect.objectContaining({ make: "Porsche" }), step: 0 }),
    }));
    expect(mocks.push).toHaveBeenCalledWith(`/account/profile?draft=${draftId}#register-to-sell`);
  });

  it("stays in preview after an interrupted save and retries before leaving without submitting", async () => {
    const interrupted = Promise.withResolvers<never>();
    mocks.patch.mockReturnValueOnce(interrupted.promise);
    render(<SubmitForm missingSteps={emailOnly} initialDraft={reviewedDraft} />);
    await next("Edit Photos");
    await upload("Add More Photos", "rear.jpg");
    await next("Preview Listing");
    await next("Register to Sell");
    expect(screen.getByRole("button", { name: "Submit Listing" })).toBeDefined();
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => interrupted.reject(new Error("Connection lost")));
    expect(screen.getByRole("alert").textContent).toMatch(/confirm.*save.*retry/i);
    expect(screen.getByText("Photos (2)")).toBeDefined();
    expect(mocks.push).not.toHaveBeenCalled();
    await next("Register to Sell");
    expect(mocks.patch.mock.calls[1]).toEqual(mocks.patch.mock.calls[0]);
    expect(mocks.push).toHaveBeenCalledWith(`/account/profile?draft=${reviewedDraft.id}#register-to-sell`);
    expect(mocks.post).not.toHaveBeenCalledWith("/api/new-listing", expect.anything());
  });

  it("keeps draft saving available before email verification", async () => {
    render(<SubmitForm />);
    fireEvent.change(screen.getByLabelText("Make", { exact: true }), { target: { value: "Porsche" } });
    await next("Save Draft");
    expect(mocks.post).toHaveBeenCalledWith("/api/listing-drafts", expect.anything());
    expect(mocks.push).not.toHaveBeenCalled();
    await next("Save & Exit");
    expect(mocks.push).toHaveBeenCalledWith("/account/listings");
    expect(mocks.post.mock.calls.some(([url]) => url === "/api/new-listing")).toBe(false);
  });
  it("saves incomplete details and exits without submitting", async () => {
    render(<SubmitForm missingSteps={emailOnly} />);
    fireEvent.change(screen.getByLabelText("Make", { exact: true }), { target: { value: "Porsche" } });
    await next("Save & Exit");
    expect(mocks.post).toHaveBeenCalledWith("/api/listing-drafts", expect.objectContaining({ payload: expect.objectContaining({ details: expect.objectContaining({ make: "Porsche", model: "" }), step: 0 }) }));
    expect(mocks.post.mock.calls.some(([url]) => url === "/api/new-listing")).toBe(false);
    expect(mocks.push).toHaveBeenCalledWith("/account/listings");
  });
  it("restores saved photos, records, checklist, step, and unfinished inputs", async () => {
    const { emptyDraftPayload } = await import("@/domain/schemas/listing-draft");
    const initialDraft = {
      id: "abcdef0123456789abcdef01", revision: 4, updatedAt: new Date().toISOString(), publishedListingId: null,
      payload: { ...emptyDraftPayload, details: { ...emptyDraftPayload.details, make: "Porsche", year: "2020", knownFlaws: "Still writing this" }, images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"], vehicleRecords: [{ label: "Receipt", url: "https://res.cloudinary.com/demo/image/upload/receipt.pdf" }], photoChecklist: ["exterior" as const], step: 2 },
    };
    render(<SubmitForm initialDraft={initialDraft} missingSteps={emailOnly} />);
    expect(screen.getByRole("heading", { name: "Photos" })).toBeDefined();
    expect(screen.getByRole("checkbox", { name: /Exterior/ })).toHaveProperty("checked", true);
    expect(screen.getByLabelText("Record 1 name")).toHaveProperty("value", "Receipt");
    await next("Edit Condition");
    expect(screen.getByLabelText("Known flaws")).toHaveProperty("value", "Still writing this");
    await next("Edit Vehicle Details");
    expect(screen.getByLabelText("Make", { exact: true })).toHaveProperty("value", "Porsche");
  });

  it("lets the seller undo removing a photo", async () => {
    const { emptyDraftPayload } = await import("@/domain/schemas/listing-draft");
    const photos = ["https://res.cloudinary.com/demo/image/upload/a.jpg", "https://res.cloudinary.com/demo/image/upload/b.jpg"];
    render(<SubmitForm missingSteps={emailOnly} initialDraft={{
      id: "abcdef0123456789abcdef01", revision: 4, updatedAt: new Date().toISOString(), publishedListingId: null,
      payload: { ...emptyDraftPayload, images: photos, step: 2 },
    }} />);

    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(screen.queryByRole("img", { name: "Vehicle photo 2" })).toBeNull();
    expect(screen.getByText(/Photo 1 removed/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(screen.getAllByRole("img").map((image) => image.getAttribute("aria-label"))).toEqual(["Vehicle photo 1", "Vehicle photo 2"]);
    expect(screen.getByText("Cover photo")).toBeDefined();
    expect(screen.getByRole("button", { name: "Remove photo 2" })).toBeDefined();
  });

  it("renders every vehicle field with its described label and limits", () => {
    render(<SubmitForm missingSteps={emailOnly} />);
    expectDescribedVehicleFields();
  });

  it("brings up a numeric keypad for numbers and keeps autofill and spellcheck off identifying fields", () => {
    render(<SubmitForm missingSteps={emailOnly} />);
    for (const label of ["Year", "Mileage", "Reserve price in USD (optional)"]) {
      expect(screen.getByLabelText(label).getAttribute("inputmode")).toBe("numeric");
    }
    for (const label of ["Make", "Model", "Location", "VIN or chassis number (optional)"]) {
      const field = screen.getByLabelText(label, { exact: true });
      expect(field.getAttribute("autocomplete")).toBe("off");
      expect(field.getAttribute("spellcheck")).toBe("false");
    }
  });
});

describe("listing media in the Draft form", () => {
  const photoStep = (media: Partial<ListingDraftDTO["payload"]>): ListingDraftDTO => ({
    id: "abcdef0123456789abcdef01", revision: 4, updatedAt: new Date().toISOString(), publishedListingId: null,
    payload: { ...emptyDraftPayload, step: 2, ...media },
  });
  const photoOrder = () => screen.getAllByRole("img", { name: /^Vehicle photo/ }).map((image) => image.dataset.src!.split("/").at(-1));
  const recordLabels = () => screen.queryAllByLabelText(/^Record \d+ name$/).map((input) => (input as HTMLInputElement).value);

  it("keeps a record label edited while a record upload was in progress", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ vehicleRecords: [{ label: "Receipt", url: cloudinary("receipt.pdf") }] })} />);
    holdUploads = true;
    await upload("Upload Vehicle Record", "inspection.pdf");
    fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } });
    await finishUpload("inspection.pdf");
    expect(recordLabels()).toEqual(["Service receipt", "Vehicle record 2"]);
  });

  it("keeps a record removed while a record upload was in progress", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ vehicleRecords: [{ label: "Receipt", url: cloudinary("receipt.pdf") }, { label: "Title scan", url: cloudinary("title.pdf") }] })} />);
    holdUploads = true;
    await upload("Upload Vehicle Record", "inspection.pdf");
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 1$/ }));
    await finishUpload("inspection.pdf");
    expect(recordLabels()).toEqual(["Title scan", "Vehicle record 2"]);
  });

  it("keeps photos removed or reordered while a photo upload was in progress", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: [cloudinary("a.jpg"), cloudinary("b.jpg"), cloudinary("c.jpg")] })} />);
    holdUploads = true;
    await upload("Add More Photos", "d.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Earlier: photo 2" }));
    await finishUpload("d.jpg");
    expect(screen.getAllByRole("button", { name: /^Remove photo/ })).toHaveLength(3);
    expect(photoOrder()).toEqual(["c.jpg", "b.jpg", "d.jpg"]);
  });

  const threePhotos = [cloudinary("a.jpg"), cloudinary("b.jpg"), cloudinary("c.jpg")];
  const twoRecords = [{ label: "Receipt", url: cloudinary("receipt.pdf") }, { label: "Title scan", url: cloudinary("title.pdf") }];
  const undoOffered = () => screen.queryByRole("button", { name: "Undo" }) !== null;

  it.each([
    ["editing a record label", () => fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } })],
    ["reordering photos", () => fireEvent.click(screen.getByRole("button", { name: "Move Earlier: photo 2" }))],
    ["making a photo the cover", () => fireEvent.click(screen.getByRole("button", { name: "Make Cover: photo 2" }))],
    ["uploading a photo", () => upload("Add More Photos", "d.jpg")],
    ["uploading a record", () => upload("Upload Vehicle Record", "inspection.pdf")],
  ])("cancels a pending undo when %s", async (_, act) => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: threePhotos, vehicleRecords: twoRecords })} />);
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 2$/ }));
    expect(undoOffered()).toBe(true);
    await act();
    expect(undoOffered()).toBe(false);
    expect(recordLabels()).not.toContain("Title scan");
  });

  it("restores exactly the removed photo at its old position", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: threePhotos })} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 2" }));
    expect(photoOrder()).toEqual(["a.jpg", "c.jpg"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(photoOrder()).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(screen.getByText("Cover photo")).toBeDefined();
  });

  it("restores exactly the removed record at its old position", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ vehicleRecords: [...twoRecords, { label: "Inspection", url: cloudinary("inspection.pdf") }] })} />);
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 2$/ }));
    expect(screen.getByText(/Title scan removed/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(recordLabels()).toEqual(["Receipt", "Title scan", "Inspection"]);
  });

  it("restores the first photo as the cover when its removal is undone", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: threePhotos })} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(screen.getByRole("button", { name: "Make Cover: photo 2" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(photoOrder()).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(screen.queryByRole("button", { name: "Make Cover: photo 1" })).toBeNull();
  });

  it("drops a photo that is already in the gallery", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: threePhotos })} />);
    await upload("Add More Photos", "b.jpg", "d.jpg");
    expect(photoOrder()).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
  });

  it("refuses a photo past the photo limit", async () => {
    const full = Array.from({ length: 20 }, (_, i) => cloudinary(`${i}.jpg`));
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: full })} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 20" }));
    holdUploads = true;
    await upload("Add More Photos", "extra.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await finishUpload("extra.jpg");
    expect(photoOrder()).toHaveLength(20);
    expect(photoOrder()).not.toContain("extra.jpg");
    expect(screen.getByRole("alert").textContent).toBe("You can add up to 20 photos.");
  });

  it("refuses a record past the record limit", async () => {
    const full = Array.from({ length: 10 }, (_, i) => ({ label: `Record ${i}`, url: cloudinary(`${i}.pdf`) }));
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ vehicleRecords: full })} />);
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 10$/ }));
    holdUploads = true;
    await upload("Upload Vehicle Record", "extra.pdf");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await finishUpload("extra.pdf");
    expect(recordLabels()).toEqual(full.map(({ label }) => label));
    expect(screen.getByRole("alert").textContent).toBe("You can add up to 10 vehicle records.");
  });

  it("keeps the first photo as the cover", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={photoStep({ images: threePhotos })} />);
    const coverIsFirst = () => {
      expect(screen.getByText("Cover photo").closest("div")!.parentElement!.querySelector("[data-src]")!.getAttribute("data-src")).toBe(cloudinary(photoOrder()[0]!));
      expect(screen.queryByRole("button", { name: "Make Cover: photo 1" })).toBeNull();
    };
    fireEvent.click(screen.getByRole("button", { name: "Make Cover: photo 3" }));
    expect(photoOrder()).toEqual(["c.jpg", "a.jpg", "b.jpg"]);
    coverIsFirst();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(photoOrder()).toEqual(["a.jpg", "b.jpg"]);
    coverIsFirst();
    await next("Preview Listing");
    expect(screen.getByRole("img", { name: /cover photo$/ }).dataset.src).toBe(cloudinary("a.jpg"));
  });
});

/** Expects the button to be disabled and described by a visible reason inside a live region. */
function expectWaitingForUpload(name: string) {
  const button = screen.getByRole("button", { name });
  expect(button).toHaveProperty("disabled", true);
  const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(reason?.textContent).toMatch(/wait.*upload/i);
  expect(reason?.closest("[role=status], [aria-live]")).not.toBeNull();
}

describe("saving the Draft while an upload is in progress", () => {
  const onPhotoStep: ListingDraftDTO = {
    ...reviewedDraft,
    payload: { ...reviewedDraft.payload, step: 2, vehicleRecords: [{ label: "Receipt", url: cloudinary("receipt.pdf") }] },
  };

  it("waits for uploads and carries the Relisting warning through seller registration", async () => {
    render(<SubmitForm initialDraft={onPhotoStep} mediaSkipped />);
    holdUploads = true;
    await upload("Add More Photos", "new.jpg");
    expectWaitingForUpload("Register to Sell");
    await next("Register to Sell");
    expect(mocks.push).not.toHaveBeenCalled();
    await finishUpload("new.jpg");
    await next("Register to Sell");
    expect(mocks.patch).toHaveBeenCalledWith(`/api/listing-drafts/${onPhotoStep.id}`, expect.objectContaining({
      payload: expect.objectContaining({ step: 2, images: [cloudinary("car.jpg"), cloudinary("new.jpg")] }),
    }));
    expect(mocks.push).toHaveBeenCalledWith(`/account/profile?draft=${onPhotoStep.id}&mediaSkipped=1#register-to-sell`);
  });

  it("holds Save Draft and Save & Exit until the upload finishes, then saves the uploaded photo", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={onPhotoStep} />);
    holdUploads = true;
    await upload("Add More Photos", "d.jpg");
    expectWaitingForUpload("Save Draft");
    expectWaitingForUpload("Save & Exit");
    await next("Save Draft");
    expect(mocks.patch).not.toHaveBeenCalled();

    await finishUpload("d.jpg");
    expect(screen.getByRole("button", { name: "Save Draft" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Save & Exit" })).toHaveProperty("disabled", false);
    await next("Save Draft");
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      payload: expect.objectContaining({ images: [cloudinary("car.jpg"), cloudinary("d.jpg")] }),
    }));
  });

  it("makes saving available again when the upload fails", async () => {
    render(<SubmitForm missingSteps={emailOnly} initialDraft={onPhotoStep} />);
    holdUploads = true;
    await upload("Upload Vehicle Record", "inspection.pdf");
    expectWaitingForUpload("Save Draft");
    await act(async () => heldUploads.shift()!.reject(new Error("Connection lost")));
    expect(screen.getByRole("button", { name: "Save Draft" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Save Draft" }).getAttribute("aria-describedby")).toBeNull();
  });

  it("holds Submit Listing until an upload started on the photo step finishes", async () => {
    render(<SubmitForm missingSteps={registered} initialDraft={reviewedDraft} />);
    await next("Edit Photos");
    holdUploads = true;
    await upload("Add More Photos", "d.jpg");
    await next("Preview Listing");
    expectWaitingForUpload("Submit Listing");
    await next("Submit Listing");
    expect(mocks.post).not.toHaveBeenCalledWith("/api/new-listing", expect.anything());

    await finishUpload("d.jpg");
    await next("Submit Listing");
    expect(mocks.post).toHaveBeenCalledWith("/api/new-listing", expect.anything());
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      payload: expect.objectContaining({ images: [cloudinary("car.jpg"), cloudinary("d.jpg")] }),
    }));
  });

  it("autosaves only once the upload batch has finished", async () => {
    vi.useFakeTimers();
    try {
      render(<SubmitForm missingSteps={emailOnly} initialDraft={onPhotoStep} />);
      holdUploads = true;
      await upload("Add More Photos", "d.jpg", "e.jpg");
      fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } });
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(mocks.patch).not.toHaveBeenCalled();

      await finishUpload("d.jpg");
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(mocks.patch).not.toHaveBeenCalled();

      await finishUpload("e.jpg");
      await act(async () => { vi.advanceTimersByTime(1500); });
      expect(mocks.patch).toHaveBeenCalledOnce();
      expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        payload: expect.objectContaining({
          images: [cloudinary("car.jpg"), cloudinary("d.jpg"), cloudinary("e.jpg")],
          vehicleRecords: [{ label: "Service receipt", url: cloudinary("receipt.pdf") }],
        }),
      }));
    } finally {
      vi.useRealTimers();
    }
  });
});

it("keeps Save Draft available while a selling restriction blocks Submission", () => {
  render(<SubmitForm restricted missingSteps={registered} initialDraft={reviewedDraft} />);
  expect(screen.getByRole("button", { name: "Save Draft" })).toHaveProperty("disabled", false);
  expect(screen.getByRole("button", { name: "Submit Listing" })).toHaveProperty("disabled", true);
});
