import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DEFAULT_VEHICLE_IMAGE } from "@/domain/listing/listing-display";
import ReviewQueue from "./page";

vi.mock("@/server/listing/listing-review", () => ({
  getReviewQueue: async () => ({
    ok: true,
    listings: [
      { id: "cover", coverImage: "cover.jpg", images: ["other.jpg"] },
      { id: "gallery", coverImage: null, images: ["gallery.jpg"] },
      { id: "missing", coverImage: null, images: [] },
    ].map((listing) => ({
      ...listing, year: 2020, make: "Porsche", model: "911", user: { name: "Seller" },
      reviewStatus: "PENDING", createdAt: new Date("2026-10-10"),
    })),
  }),
}));
vi.mock("next-cloudinary", () => ({
  CldImage: ({ src }: { src: string }) => <span data-photo={src} />,
}));

it("shows the cover, first gallery photo or default vehicle image in the review queue", async () => {
  const html = renderToStaticMarkup(await ReviewQueue({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('data-photo="cover.jpg"');
  expect(html).not.toContain("other.jpg");
  expect(html).toContain('data-photo="gallery.jpg"');
  expect(decodeURIComponent(html)).toContain(DEFAULT_VEHICLE_IMAGE);
});
