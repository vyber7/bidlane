import { expect, it, vi } from "vitest";
const user = vi.hoisted(() => vi.fn());
vi.mock("@/server/queries/getCurrentUser", () => ({ default: user }));
import { POST } from "./route";
const send = (body: unknown) =>
  POST(new Request("http://localhost/api/admin/sanctions", { method: "POST", body: JSON.stringify(body) }));
it("requires administrators and rejects unconfirmed, blank and forged decisions", async () => {
  const lift = { action: "lift", decision: "a".repeat(24), grounds: "review", confirmed: true };
  user.mockResolvedValue({ role: "USER" });
  expect((await send(lift)).status).toBe(403);
  user.mockResolvedValue({ role: "ADMIN" });
  for (const invalid of [{ confirmed: false }, { grounds: " " }, { admin: "other" }]) {
    expect((await send({ ...lift, ...invalid })).status).toBe(400);
  }
});
