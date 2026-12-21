// Loaded only by Playwright's server process. No test switches in the application.
const original = globalThis.fetch;
const destinations = new Map();
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "verify.twilio.com") return original(input, init);
  const form = new URLSearchParams(await new Request(input, init).text());
  if (url.pathname.endsWith("/Verifications")) {
    const sid = "VE" + crypto.randomUUID().replaceAll("-", "");
    const to = form.get("To");
    destinations.set(sid, to);
    return Response.json({ sid, to, status: "pending" });
  }
  const sid = form.get("VerificationSid");
  if (!destinations.has(sid)) return new Response(null, { status: 404 });
  return Response.json({ sid, to: destinations.get(sid), status: form.get("Code") === "123456" ? "approved" : "pending" });
};
