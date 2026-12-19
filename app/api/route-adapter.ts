import getCurrentUser from "@/server/queries/getCurrentUser";
import { bodyRefusals, MAX_JSON_BODY_BYTES, readJsonObject } from "@/app/api/request-body";
import { logger } from "@/server/platform/logger";
import type { z } from "@/domain/schemas/zod";
import type { CurrentUser } from "@/domain/types";
import type { ApiErrorPayload } from "@/domain/types/api";

// The route adapter: every route handler is built with `route(...)`. It owns
// the sign-in policy, request parsing, mapping a command's typed refusals to
// HTTP and logging unexpected failures, so it is the one place that turns an
// outcome or an error into an HTTP response. Commands stay free of HTTP.

/**
 * Who may call a route.
 * - none: anyone; the user is not looked up.
 * - user: a signed-in user.
 * - verified: a signed-in user with a verified email.
 * - admin: a signed-in administrator. The role is read from the database on
 *   every request, so revoked access never survives in a session.
 * - scheduled-job: a scheduled job presenting `Authorization: Bearer $CRON_SECRET`.
 */
export type SignInPolicy = "none" | "user" | "verified" | "admin" | "scheduled-job";

/** How a refusal is answered: its status, its message and any headers, such as Retry-After. */
export type RefusalHttp = readonly [status: number, message: string, headers?: Record<string, string>];

/** The shared sign-in responses. Routes and refusal tables use these instead of their own wording. */
export const signInRequired: RefusalHttp = [401, "Please sign in to continue."];
export const emailVerificationRequired: RefusalHttp = [403, "Verify your email in Account → Profile to continue."];
export const administratorRequired: RefusalHttp = [403, "Admin access required."];
export const scheduledJobSecretRequired: RefusalHttp = [401, "Unauthorized"];

/** A command's result: success, or a refusal naming its reason. */
export type Outcome = { ok: true } | { ok: false; reason: string };
type Refusal<O> = Extract<O, { ok: false }>;
type RefusalReason<O> = Refusal<O> extends { reason: infer R extends string } ? R : never;
type Success<O> = Extract<O, { ok: true }>;

/**
 * Maps every refusal reason a command can report to its HTTP status and
 * message. A reason whose message depends on the refusal's details maps to a
 * function. The table must name every reason, so adding one to a command
 * fails type-checking until the route decides how to answer it.
 */
export type RefusalTable<O> = {
  [K in RefusalReason<O>]:
    | RefusalHttp
    | ((refusal: Refusal<O> & { reason: K }) => RefusalHttp);
};

type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;
type SignedInUser<P extends SignInPolicy> = P extends "user" | "verified" | "admin" ? CurrentUser : undefined;

export interface BodyOptions<S extends z.ZodType | undefined = z.ZodType | undefined> {
  /** Validates the parsed JSON object. Without it the command gets the object as is. */
  schema?: S;
  /** The largest body accepted, in bytes. Defaults to 256 KiB. */
  maxBytes?: number;
}

type BodyOf<B> = B extends BodyOptions<infer S> ? (S extends z.ZodType ? z.output<S> : Record<string, unknown>) : undefined;

/** What the adapter hands a route's command once the request is accepted. */
export interface RouteRequest<P extends SignInPolicy, Params, Body, Query, Headers> {
  request: Request;
  user: SignedInUser<P>;
  params: Params;
  body: Body;
  query: Query;
  headers: Headers;
}

export interface RouteConfig<
  P extends SignInPolicy,
  ParamsSchema extends z.ZodType | undefined,
  B extends BodyOptions | undefined,
  QuerySchema extends z.ZodType | undefined,
  HeadersSchema extends z.ZodType | undefined,
  O extends Outcome,
> {
  signIn: P;
  /** Validates the dynamic route segments. */
  params?: ParamsSchema;
  /** Reads the body as a bounded JSON object, optionally validated. Omit for routes without a JSON body. */
  body?: B;
  /** Validates the search parameters, given as an object of their first values. */
  query?: QuerySchema;
  /** Validates the request headers, given as an object keyed by lower-case name. */
  headers?: HeadersSchema;
  /** Calls the command. Unexpected failures should throw; expected ones are refusals. */
  run: (request: RouteRequest<P, Parsed<ParamsSchema>, BodyOf<B>, Parsed<QuerySchema>, Parsed<HeadersSchema>>) => Promise<O>;
  /** Answers every refusal reason the command can report. */
  refusals: RefusalTable<O>;
  /**
   * Refusal reasons the client acts on, beyond showing the message. Their
   * responses carry the reason as `code`; every other refusal sends only its message.
   */
  codes?: readonly RefusalReason<O>[];
  /** Builds the success response. */
  respond: (success: Success<O>, request: RouteRequest<P, Parsed<ParamsSchema>, BodyOf<B>, Parsed<QuerySchema>, Parsed<HeadersSchema>>) => Response;
  /** Logged with the error, then answered with the message and a 500. */
  failure: {
    event: string;
    message: string;
    /**
     * Logs a warning with only the error's type and no context. Only for routes
     * whose errors may carry personal data or secrets; ADR 0001 names them.
     */
    private?: boolean;
    /** Extra log fields. Fields of the request that were not parsed yet are undefined. */
    context?: (request: Partial<RouteRequest<P, Parsed<ParamsSchema>, BodyOf<B>, Parsed<QuerySchema>, Parsed<HeadersSchema>>>) => Record<string, unknown>;
  };
}

/** What Next.js passes a route handler; routes without dynamic segments may be called without it. */
export type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };

/** Answers with the shared JSON error payload. Only routes that speak another party's protocol call this themselves. */
export function refusalResponse([status, message, headers]: RefusalHttp, code?: string): Response {
  return Response.json((code ? { error: message, code } : { error: message }) satisfies ApiErrorPayload, { status, headers });
}

class InvalidInput {
  constructor(readonly message: string) {}
}

function validate<S extends z.ZodType | undefined>(schema: S, value: unknown): Parsed<S> {
  if (!schema) return undefined as Parsed<S>;
  const result = schema.safeParse(value);
  if (!result.success) throw new InvalidInput(result.error.issues[0].message);
  return result.data as Parsed<S>;
}

async function admit(policy: SignInPolicy, request: Request): Promise<{ user?: CurrentUser; refused?: RefusalHttp }> {
  if (policy === "none") return {};
  if (policy === "scheduled-job") {
    const secret = process.env.CRON_SECRET;
    return secret && request.headers.get("authorization") === `Bearer ${secret}` ? {} : { refused: scheduledJobSecretRequired };
  }
  const user = await getCurrentUser();
  if (!user) return { refused: signInRequired };
  if (policy === "verified" && !user.emailVerified) return { refused: emailVerificationRequired };
  if (policy === "admin" && user.role !== "ADMIN") return { refused: administratorRequired };
  return { user };
}

/** Builds a route handler from a sign-in policy, request schemas, a command and its refusal table. */
export function route<
  P extends SignInPolicy,
  O extends Outcome,
  ParamsSchema extends z.ZodType | undefined = undefined,
  B extends BodyOptions | undefined = undefined,
  QuerySchema extends z.ZodType | undefined = undefined,
  HeadersSchema extends z.ZodType | undefined = undefined,
>(config: RouteConfig<P, ParamsSchema, B, QuerySchema, HeadersSchema, O>) {
  type Accepted = RouteRequest<P, Parsed<ParamsSchema>, BodyOf<B>, Parsed<QuerySchema>, Parsed<HeadersSchema>>;
  const refusals = config.refusals as Record<string, RefusalHttp | ((refusal: Refusal<O>) => RefusalHttp)>;
  const codes = new Set<string>(config.codes);

  return async function handler(request: Request, context?: RouteContext): Promise<Response> {
    const accepted: Partial<Accepted> = { request };
    try {
      const { user, refused } = await admit(config.signIn, request);
      if (refused) return refusalResponse(refused);
      accepted.user = user as Accepted["user"];
      accepted.params = validate(config.params, await context?.params);
      if (config.body) {
        const read = await readJsonObject(request, config.body.maxBytes ?? MAX_JSON_BODY_BYTES);
        if (!read.ok) return refusalResponse(bodyRefusals[read.reason]);
        const { object } = read;
        accepted.body = (config.body.schema ? validate(config.body.schema, object) : object) as Accepted["body"];
      }
      if (config.query) accepted.query = validate(config.query, Object.fromEntries(new URL(request.url).searchParams));
      if (config.headers) accepted.headers = validate(config.headers, Object.fromEntries(request.headers));

      const outcome = await config.run(accepted as Accepted);
      if (outcome.ok) return config.respond(outcome as Success<O>, accepted as Accepted);
      const answer = refusals[outcome.reason];
      const http = typeof answer === "function" ? answer(outcome as Refusal<O>) : answer;
      return refusalResponse(http, codes.has(outcome.reason) ? outcome.reason : undefined);
    } catch (error) {
      if (error instanceof InvalidInput) return refusalResponse([400, error.message]);
      const { event, message, private: withoutDetails, context: logContext } = config.failure;
      if (withoutDetails) logger.warn(event, { errorType: error instanceof Error ? error.name : "unknown" });
      else logger.error(event, error, logContext?.(accepted));
      return refusalResponse([500, message]);
    }
  };
}
