// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ patch: vi.fn(), post: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, patch: mocks.patch, post: mocks.post } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next-cloudinary", () => ({ CldImage: () => <span>Photo</span> }));
import ListingEditor from "./ListingEditor";
import { makeSellerListing as makeListing } from "@/app/test/auction-fixtures";
import { expectDescribedVehicleFields } from "@/app/test/vehicle-field-limits";
import { ApiRequestError } from "@/app/hooks/api-client";
const listing = makeListing({ status: "UPCOMING", reviewStatus: "CHANGES_REQUESTED", reviewRevision: 3, images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"], transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", serviceHistory: "History unknown", modifications: "None known", knownFlaws: "Rust on fenders" });
const cloudinary = (name: string) => `https://res.cloudinary.com/demo/image/upload/${name}`;
type Uploaded = { data: { url: string } };
/** Upload requests the test holds open, in the order they were sent. */
let heldUploads: PromiseWithResolvers<Uploaded>[] = [];
let holdUploads = false;
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => {
  vi.clearAllMocks();
  heldUploads = []; holdUploads = false;
  mocks.patch.mockResolvedValue({ data: { saved: true, reviewStatus: "PENDING", reviewRevision: 4 } });
  mocks.post.mockImplementation(async (url: string, body: FormData) => {
    if (url !== "/api/uploads") throw new Error(`Unexpected POST ${url}`);
    if (!holdUploads) return { data: { url: cloudinary((body.get("file") as File).name) } };
    const held = Promise.withResolvers<Uploaded>();
    heldUploads.push(held);
    return held.promise;
  });
});

/** Chooses files through the real upload button named `button`. */
async function upload(button: string, ...names: string[]) {
  const input = screen.getByRole("button", { name: button }).previousElementSibling as HTMLInputElement;
  await act(async () => fireEvent.change(input, { target: { files: names.map((name) => new File(["bytes"], name)) } }));
}

async function finishUpload(name: string) {
  await act(async () => heldUploads.shift()!.resolve({ data: { url: cloudinary(name) } }));
}

describe("seller corrections", () => {
  it("renders every vehicle field with its described label and limits, as the Draft form does", () => {
    render(<ListingEditor listing={listing} />);
    expectDescribedVehicleFields();
  });

  it("links inline validation errors and focuses the first invalid control", async () => {
    const { container } = render(<ListingEditor listing={listing} />);
    container.querySelector("details")!.open = true;
    const make = screen.getByLabelText("Make");
    const description = screen.getByLabelText("Description");
    fireEvent.change(make, { target: { value: "" } });
    fireEvent.change(description, { target: { value: "" } });
    await act(async () => { fireEvent.submit(container.querySelector("form")!); });

    expect(make.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(make.getAttribute("aria-describedby")!)?.textContent).toContain("enter a make");
    expect(document.getElementById(description.getAttribute("aria-describedby")!)?.textContent).toContain("enter a description");
    expect(document.activeElement).toBe(make);
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("guards unsaved changes until they are reverted or successfully saved", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { container } = render(<>
      <a href="/account/listings">My listings</a>
      <ListingEditor listing={listing} />
    </>);
    const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
    const original = description.value;
    const canUnload = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(canUnload()).toBe(true);

    fireEvent.change(description, { target: { value: "My edit" } });
    expect(canUnload()).toBe(false);
    expect(fireEvent.click(screen.getByRole("link", { name: "My listings" }))).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();

    fireEvent.change(description, { target: { value: original } });
    expect(canUnload()).toBe(true);
    fireEvent.change(description, { target: { value: "Save my edit" } });
    await act(async () => { fireEvent.submit(container.querySelector("form")!); });
    expect(canUnload()).toBe(true);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("resubmits a complete corrected listing with its original revision", async () => {
    const { container } = render(<ListingEditor listing={listing} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Rust documented in the photos." } });
    await act(async () => { fireEvent.submit(container.querySelector("form")!); });
    expect(mocks.patch).toHaveBeenCalledWith(`/api/listing/${listing.id}`, expect.objectContaining({ revision: 3, data: expect.objectContaining({ description: "Rust documented in the photos.", knownFlaws: "Rust on fenders", images: listing.images }) }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("keeps unsaved corrections after an API conflict", async () => {
    mocks.patch.mockRejectedValue(new ApiRequestError("Request failed", { status: 409, data: { error: "This listing changed. Reload before editing again." } }));
    const { container } = render(<ListingEditor listing={listing} />);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "My correction" } });
    await act(async () => { fireEvent.submit(container.querySelector("form")!); });
    expect(screen.getByRole("alert", { hidden: true }).textContent).toContain("This listing changed.");
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("My correction");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe("Correction outcomes", () => {
  const submit = async (container: HTMLElement) => { await act(async () => { fireEvent.submit(container.querySelector("form")!); }); };

  it("shows the Listing's new Review state and saves the next Correction at the new revision", async () => {
    mocks.patch.mockResolvedValue({ data: { saved: true, reviewStatus: "PENDING", reviewRevision: 4 } });
    const { container } = render(<ListingEditor listing={listing} />);
    await submit(container);
    expect(screen.getByText(/^Saved\./).textContent).toBe("Saved. Review status: Awaiting review. Buyers can't see this listing until it is approved.");
    await submit(container);
    expect(mocks.patch).toHaveBeenLastCalledWith(`/api/listing/${listing.id}`, expect.objectContaining({ revision: 4 }));
  });

  it.each([
    "Listing not found.",
    "Only the seller can edit this listing.",
    "Listings cannot be edited after bidding opens.",
    "This listing changed. Reload before editing again.",
  ])("shows the refusal %s", async (error) => {
    mocks.patch.mockRejectedValue(new ApiRequestError("Request failed", { status: 409, data: { error } }));
    const { container } = render(<ListingEditor listing={listing} />);
    await submit(container);
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(screen.queryByText(/^Saved\./)).toBeNull();
  });

  it("replays an uncertain Correction exactly as it was sent, and its retry reports it saved", async () => {
    mocks.patch.mockRejectedValueOnce(new Error("Network Error"));
    const { container } = render(<ListingEditor listing={listing} />);
    const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: "Sent before the timeout" } });
    await submit(container);
    expect(screen.getByRole("alert").textContent).toBe("We couldn’t confirm whether your changes were saved. Retry the same save to check its result.");

    // Edits made since stay in the form, but neither a new save nor the retry sends them.
    fireEvent.change(description, { target: { value: "Edited afterwards" } });
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry Same Save" })); });
    const [first, retry] = mocks.patch.mock.calls;
    expect(retry).toEqual(first);
    expect(first[1]).toMatchObject({ revision: 3, correctionKey: expect.stringMatching(/^[a-zA-Z0-9_-]{16,128}$/), data: expect.objectContaining({ description: "Sent before the timeout" }) });
    expect(screen.getByText(/^Saved\./).textContent).toBe("Saved. Review status: Awaiting review. Buyers can't see this listing until it is approved.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(description.value).toBe("Edited afterwards");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  });

  it("lets the seller abandon an uncertain Correction, keeping their edits and reloading the Listing it might have changed", async () => {
    mocks.patch.mockRejectedValueOnce(new Error("Network Error"));
    const { container } = render(<ListingEditor listing={listing} />);
    const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: "Sent before the timeout" } });
    await submit(container);
    fireEvent.change(description, { target: { value: "Edited afterwards" } });

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard Unconfirmed Save" })); });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry Same Save" })).toBeNull();
    expect(description.value).toBe("Edited afterwards");

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save & Submit for Review" })); });
    const [abandoned, fresh] = mocks.patch.mock.calls;
    expect(fresh[1]).toMatchObject({ data: expect.objectContaining({ description: "Edited afterwards" }) });
    expect(fresh[1].correctionKey).not.toBe(abandoned[1].correctionKey);
  });
});

describe("a Listing that changes while the editor is open", () => {
  const approved = makeListing({ ...listing, reviewStatus: "APPROVED", reviewRevision: 5, description: "Approved text" });
  const submit = async (container: HTMLElement) => { await act(async () => { fireEvent.submit(container.querySelector("form")!); }); };
  const description = () => screen.getByLabelText("Description") as HTMLTextAreaElement;
  const changed = () => screen.queryByText(/^This listing changed since you started editing/);

  it("keeps the saved message while the refreshed Listing is still the saved one", async () => {
    const { container, rerender } = render(<ListingEditor listing={listing} />);
    await submit(container);
    rerender(<ListingEditor listing={makeListing({ ...listing, reviewStatus: "PENDING", reviewRevision: 4 })} />);
    expect(screen.getByText(/^Saved\./)).toBeDefined();
  });

  it("drops the saved message and edits the latest version once Review moves past it", async () => {
    const { container, rerender } = render(<ListingEditor listing={listing} />);
    fireEvent.change(description(), { target: { value: "Saved text" } });
    await submit(container);
    rerender(<ListingEditor listing={approved} />);
    expect(screen.queryByText(/^Saved\./)).toBeNull();
    expect(changed()).toBeNull();
    expect(description().value).toBe("Approved text");
    fireEvent.change(description(), { target: { value: "Next" } });
    await submit(container);
    expect(mocks.patch).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ revision: 5, data: expect.objectContaining({ description: "Next" }) }));
  });

  it("drops the saved message when the Review state changes without a new revision", async () => {
    const { container, rerender } = render(<ListingEditor listing={listing} />);
    await submit(container);
    rerender(<ListingEditor listing={{ ...approved, reviewRevision: 4 }} />);
    expect(screen.queryByText(/^Saved\./)).toBeNull();
  });

  it("keeps unsaved input and its old revision, and says so, so the save is refused instead of overwriting", async () => {
    const { container, rerender } = render(<ListingEditor listing={listing} />);
    fireEvent.change(description(), { target: { value: "Unsaved" } });
    rerender(<ListingEditor listing={{ ...approved, make: "Changed" }} />);
    expect(description().value).toBe("Unsaved");
    expect(changed()).not.toBeNull();
    await submit(container);
    expect(mocks.patch).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ revision: 3, data: expect.objectContaining({ description: "Unsaved", make: listing.make }) }));
  });

  it("loads the latest version once the unsaved input is reverted", () => {
    const { rerender } = render(<ListingEditor listing={listing} />);
    fireEvent.change(description(), { target: { value: "Unsaved" } });
    rerender(<ListingEditor listing={approved} />);
    fireEvent.change(description(), { target: { value: listing.description } });
    expect(changed()).toBeNull();
    expect(description().value).toBe("Approved text");
  });
});

describe("seller photo management", () => {
  const photos = ["https://res.cloudinary.com/demo/image/upload/a.jpg", "https://res.cloudinary.com/demo/image/upload/b.jpg", "https://res.cloudinary.com/demo/image/upload/c.jpg"];
  const multiPhoto = makeListing({ ...listing, images: photos, coverImage: photos[1] });

  it("names each cover radio for its photo", () => {
    render(<ListingEditor listing={multiPhoto} />);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    for (const name of ["Use photo 1 as cover", "Use photo 2 as cover", "Use photo 3 as cover"]) {
      expect(screen.getByRole("radio", { name })).toBeDefined();
    }
    expect((screen.getByRole("radio", { name: "Use photo 2 as cover" }) as HTMLInputElement).checked).toBe(true);
  });

  it("restores a removed cover photo to its place when the seller undoes the removal", async () => {
    const { container } = render(<ListingEditor listing={multiPhoto} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 2" }));

    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByText("Photo 2 removed.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect((screen.getByRole("radio", { name: "Use photo 2 as cover" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await act(async () => { fireEvent.submit(container.querySelector("form")!); });
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      coverImage: photos[1],
      data: expect.objectContaining({ images: photos }),
    }));
  });

  it("brings up a numeric keypad for number fields", () => {
    render(<ListingEditor listing={listing} />);
    for (const label of ["Year", "Mileage", "Reserve price in USD (optional)"]) {
      expect(screen.getByLabelText(label).getAttribute("inputmode")).toBe("numeric");
    }
    const vin = screen.getByLabelText("VIN or chassis number (optional)");
    expect(vin.getAttribute("spellcheck")).toBe("false");
    expect(vin.getAttribute("autocomplete")).toBe("off");
  });
});

describe("listing media in the Correction editor", () => {
  const photos = [cloudinary("a.jpg"), cloudinary("b.jpg"), cloudinary("c.jpg")];
  const twoRecords = [{ label: "Receipt", url: cloudinary("receipt.pdf") }, { label: "Title scan", url: cloudinary("title.pdf") }];
  const withMedia = makeListing({ ...listing, images: photos, coverImage: photos[1], vehicleRecords: twoRecords });
  const submit = async (container: HTMLElement) => { await act(async () => { fireEvent.submit(container.querySelector("form")!); }); };
  const coverRadio = (n: number) => screen.getByRole("radio", { name: `Use photo ${n} as cover` }) as HTMLInputElement;
  const chosenCover = () => screen.getAllByRole("radio").findIndex((radio) => (radio as HTMLInputElement).checked) + 1;
  const recordLabels = () => screen.queryAllByLabelText(/^Record \d+ name$/).map((input) => (input as HTMLInputElement).value);
  const undoOffered = () => screen.queryByRole("button", { name: "Undo" }) !== null;

  it("ends the photo-removal undo when the seller then chooses a cover, so undo never reverts that choice", async () => {
    const { container } = render(<ListingEditor listing={withMedia} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 3" }));
    expect(undoOffered()).toBe(true);
    fireEvent.click(coverRadio(1));
    expect(undoOffered()).toBe(false);
    expect(chosenCover()).toBe(1);
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      coverImage: photos[0], data: expect.objectContaining({ images: [photos[0], photos[1]] }),
    }));
  });

  it("keeps the chosen cover and every photo's place when the seller removes another photo", () => {
    render(<ListingEditor listing={withMedia} />);
    fireEvent.click(coverRadio(3));
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 1" }));
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(chosenCover()).toBe(2);
  });

  it("falls back to the first remaining photo when the cover is removed, and undo restores the photo and its cover role", async () => {
    const { container } = render(<ListingEditor listing={withMedia} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 2" }));
    expect(chosenCover()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(chosenCover()).toBe(2);
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ coverImage: photos[1], data: expect.objectContaining({ images: photos }) }));
  });

  it("keeps a record label edited while a record upload was in progress", async () => {
    render(<ListingEditor listing={withMedia} />);
    holdUploads = true;
    await upload("Upload Vehicle Record", "inspection.pdf");
    fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } });
    await finishUpload("inspection.pdf");
    expect(recordLabels()).toEqual(["Service receipt", "Title scan", "Vehicle record 3"]);
  });

  it("keeps a record removed while a record upload was in progress", async () => {
    render(<ListingEditor listing={withMedia} />);
    holdUploads = true;
    await upload("Upload Vehicle Record", "inspection.pdf");
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 1$/ }));
    await finishUpload("inspection.pdf");
    expect(recordLabels()).toEqual(["Title scan", "Vehicle record 2"]);
  });

  it("keeps a photo removed while a photo upload was in progress", async () => {
    const { container } = render(<ListingEditor listing={withMedia} />);
    holdUploads = true;
    await upload("Add Photos", "d.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 1" }));
    await finishUpload("d.jpg");
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ data: expect.objectContaining({ images: [photos[1], photos[2], cloudinary("d.jpg")] }) }));
  });

  it("ends a record-removal undo when the seller then edits a label, so undo never reverts that edit", () => {
    render(<ListingEditor listing={withMedia} />);
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 2$/ }));
    expect(screen.getByText("Title scan removed.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Service receipt" } });
    expect(undoOffered()).toBe(false);
    expect(recordLabels()).toEqual(["Service receipt"]);
  });

  it("restores exactly the removed record at its old position", () => {
    render(<ListingEditor listing={makeListing({ ...withMedia, vehicleRecords: [...twoRecords, { label: "Inspection", url: cloudinary("inspection.pdf") }] })} />);
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 2$/ }));
    fireEvent.change(screen.getByLabelText("Record 1 name"), { target: { value: "Receipt" } });
    fireEvent.click(screen.getByRole("button", { name: /^Remove\s*record 1$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(recordLabels()).toEqual(["Receipt", "Inspection"]);
  });

  it("drops a photo that is already in the gallery and refuses one past the photo limit", async () => {
    const full = Array.from({ length: 20 }, (_, i) => cloudinary(`${i}.jpg`));
    const { container } = render(<ListingEditor listing={makeListing({ ...withMedia, images: full, coverImage: full[0] })} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 20" }));
    holdUploads = true;
    await upload("Add Photos", "extra.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await finishUpload("extra.jpg");
    expect(screen.getAllByRole("radio")).toHaveLength(20);
    expect(screen.getByRole("alert").textContent).toBe("You can add up to 20 photos.");
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ data: expect.objectContaining({ images: full }) }));
  });

  it("sends the full media and the chosen cover at the loaded revision", async () => {
    const { container } = render(<ListingEditor listing={withMedia} />);
    await upload("Add Photos", "d.jpg");
    await upload("Upload Vehicle Record", "inspection.pdf");
    fireEvent.click(coverRadio(4));
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(`/api/listing/${withMedia.id}`, {
      revision: 3,
      correctionKey: expect.any(String),
      coverImage: cloudinary("d.jpg"),
      data: expect.objectContaining({
        images: [...photos, cloudinary("d.jpg")],
        vehicleRecords: [...twoRecords, { label: "Vehicle record 3", url: cloudinary("inspection.pdf") }],
      }),
    });
  });

  it("loads the media of a newer revision when nothing is unsaved", async () => {
    const { container, rerender } = render(<ListingEditor listing={withMedia} />);
    rerender(<ListingEditor listing={makeListing({ ...withMedia, reviewRevision: 5, images: [photos[2], photos[0]], coverImage: photos[0], vehicleRecords: [twoRecords[1]] })} />);
    expect(chosenCover()).toBe(2);
    expect(recordLabels()).toEqual(["Title scan"]);
    await submit(container);
    expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ revision: 5, coverImage: photos[0], data: expect.objectContaining({ images: [photos[2], photos[0]] }) }));
  });

  describe("while an upload is in progress", () => {
    const saveButton = () => screen.getByRole("button", { name: "Save & Submit for Review" });

    it("holds Save & Submit for Review with a reason until the upload finishes", async () => {
      const { container } = render(<ListingEditor listing={withMedia} />);
      holdUploads = true;
      await upload("Add Photos", "d.jpg");
      expect(saveButton()).toHaveProperty("disabled", true);
      const reason = document.getElementById(saveButton().getAttribute("aria-describedby") ?? "");
      expect(reason?.textContent).toMatch(/wait.*upload/i);
      expect(reason?.closest("[role=status], [aria-live]")).not.toBeNull();
      await submit(container);
      expect(mocks.patch).not.toHaveBeenCalled();

      await finishUpload("d.jpg");
      expect(saveButton()).toHaveProperty("disabled", false);
      await submit(container);
      expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ data: expect.objectContaining({ images: [...photos, cloudinary("d.jpg")] }) }));
    });

    it("makes saving available again when the upload fails", async () => {
      render(<ListingEditor listing={withMedia} />);
      holdUploads = true;
      await upload("Upload Vehicle Record", "inspection.pdf");
      expect(saveButton()).toHaveProperty("disabled", true);
      await act(async () => heldUploads.shift()!.reject(new Error("Connection lost")));
      expect(saveButton()).toHaveProperty("disabled", false);
      expect(saveButton().getAttribute("aria-describedby")).toBeNull();
    });

    it("keeps editing the loaded version when a newer revision arrives, so the upload is not lost", async () => {
      const { container, rerender } = render(<ListingEditor listing={withMedia} />);
      holdUploads = true;
      await upload("Add Photos", "d.jpg");
      rerender(<ListingEditor listing={makeListing({ ...withMedia, reviewRevision: 5, images: [photos[2]], coverImage: photos[2], vehicleRecords: [] })} />);
      expect(screen.getAllByRole("radio")).toHaveLength(3);
      expect(recordLabels()).toEqual(["Receipt", "Title scan"]);

      await finishUpload("d.jpg");
      expect(screen.getAllByRole("radio")).toHaveLength(4);
      expect(screen.getByText(/^This listing changed since you started editing/)).toBeDefined();
      await submit(container);
      expect(mocks.patch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ revision: 3, data: expect.objectContaining({ images: [...photos, cloudinary("d.jpg")] }) }));
    });
  });
});
