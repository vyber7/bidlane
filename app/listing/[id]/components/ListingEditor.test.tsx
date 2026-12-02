// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn() }));
vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  return { ...actual, default: { ...actual.default, patch: mocks.patch } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next-cloudinary", () => ({ CldImage: () => <span>Photo</span> }));
vi.mock("@/app/submit-listing/components/RecordUploads", () => ({ default: () => <span>Records</span> }));
import ListingEditor from "./ListingEditor";
import { makeSellerListing as makeListing } from "@/app/test/auction-fixtures";
const listing = makeListing({ status: "UPCOMING", reviewStatus: "CHANGES_REQUESTED", reviewRevision: 3, images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"], transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", serviceHistory: "History unknown", modifications: "None known", knownFlaws: "Rust on fenders" });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
beforeEach(() => { vi.clearAllMocks(); mocks.patch.mockResolvedValue({ data: { saved: true, reviewStatus: "PENDING", reviewRevision: 4 } }); });

describe("seller corrections", () => {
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
    mocks.patch.mockRejectedValue({ isAxiosError: true, response: { data: { error: "This listing changed. Reload before editing again." } } });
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
    mocks.patch.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { error } } });
    const { container } = render(<ListingEditor listing={listing} />);
    await submit(container);
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(screen.queryByText(/^Saved\./)).toBeNull();
  });

  it("asks the seller to retry after an unexpected failure", async () => {
    mocks.patch.mockRejectedValue(new Error("Network Error"));
    const { container } = render(<ListingEditor listing={listing} />);
    await submit(container);
    expect(screen.getByRole("alert").textContent).toBe("Could not save this listing. Please try again.");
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
    expect(screen.getByRole("status").textContent).toContain("Photo 2 removed");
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
