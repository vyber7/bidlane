import { bodyRefusals, isJsonObject, readBoundedBody } from "@/app/api/request-body";
import { logger } from "@/server/platform/logger";
import { route } from "@/app/api/route-adapter";

const MAX_REPORT_BYTES = 16 * 1024;
const MAX_REPORTS_PER_REQUEST = 10;

/** Keep only origin and path: query strings can carry reset and verification tokens. */
function withoutQuery(value: unknown) {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch {
    // Keywords such as "inline" or "eval" are not URLs.
    return value.slice(0, 40);
  }
}

function text(value: unknown, max = 120) {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

/**
 * Normalize both report shapes: the legacy report-uri body ({ "csp-report": {...} },
 * kebab-case keys) and the Reporting API batch ([{ type, body }], camelCase keys).
 */
function violations(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((report) => isJsonObject(report) && report.type === "csp-violation" && isJsonObject(report.body))
      .map((report) => {
        const body = report.body as Record<string, unknown>;
        return {
          directive: text(body.effectiveDirective),
          blocked: withoutQuery(body.blockedURL),
          document: withoutQuery(body.documentURL),
          source: withoutQuery(body.sourceFile),
          line: typeof body.lineNumber === "number" ? body.lineNumber : undefined,
          disposition: text(body.disposition, 20),
        };
      });
  }
  if (isJsonObject(payload) && isJsonObject(payload["csp-report"])) {
    const body = payload["csp-report"];
    return [{
      directive: text(body["effective-directive"] ?? body["violated-directive"]),
      blocked: withoutQuery(body["blocked-uri"]),
      document: withoutQuery(body["document-uri"]),
      source: withoutQuery(body["source-file"]),
      line: typeof body["line-number"] === "number" ? body["line-number"] : undefined,
      disposition: text(body.disposition, 20),
    }];
  }
  return [];
}

type CspReportOutcome = { ok: true } | { ok: false; reason: "invalid" | "too-large" };

async function collectReports(request: Request): Promise<CspReportOutcome> {
  // Reports can be a batch array, so the adapter's JSON-object body doesn't fit.
  const body = await readBoundedBody(request, MAX_REPORT_BYTES);
  if (!body.ok) return body;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(body.bytes));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const reports = violations(payload);
  if (!reports.length) return { ok: false, reason: "invalid" };
  for (const report of reports.slice(0, MAX_REPORTS_PER_REQUEST)) logger.warn("csp.violation", report);
  return { ok: true };
}

/** Collects Content Security Policy violations from browsers into the logs. */
export const POST = route({
  signIn: "none",
  run: ({ request }) => collectReports(request),
  refusals: { invalid: [400, "Invalid CSP report"], "too-large": bodyRefusals["too-large"] },
  respond: () => new Response(null, { status: 204 }),
  failure: { event: "csp.report_failed", message: "Unable to record the report" },
});
