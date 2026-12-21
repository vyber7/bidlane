// The browser's client for BidLane's own API routes, built on fetch. A request
// resolves with the parsed body for a 2xx answer and otherwise rejects with an
// ApiRequestError, which says whether a response arrived and what it said.

/** What came back from an API route. */
export interface ApiResponse<T> {
  /** The body: parsed JSON, the text when it is not JSON, or "" when empty. */
  data: T;
}

export interface ApiRequestOptions {
  headers?: Record<string, string>;
}

/** A body to send: FormData as multipart, anything else as JSON. */
type RequestBody = FormData | Record<string, unknown>;

/**
 * A request that did not succeed. `response` is set when the server answered
 * with a non-2xx status, and absent when no complete response arrived, such as
 * a network failure, so the request might still have reached the server.
 */
export class ApiRequestError extends Error {
  override readonly name = "ApiRequestError";

  constructor(
    message: string,
    readonly response?: { readonly status: number; readonly data: unknown },
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

async function send<T>(method: string, url: string, body?: RequestBody, options: ApiRequestOptions = {}): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  let data: unknown;
  try {
    response = await fetch(url, { method, headers, body: payload });
    data = parseBody(await response.text());
  } catch (cause) {
    throw new ApiRequestError("The request did not complete.", undefined, { cause });
  }
  if (!response.ok) {
    throw new ApiRequestError(`Request failed with status code ${response.status}`, { status: response.status, data });
  }
  return { data: data as T };
}

function parseBody(text: string): unknown {
  if (!text) return "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export const api = {
  get: <T = unknown>(url: string, options?: ApiRequestOptions) => send<T>("GET", url, undefined, options),
  post: <T = unknown>(url: string, body?: RequestBody, options?: ApiRequestOptions) => send<T>("POST", url, body, options),
  patch: <T = unknown>(url: string, body?: RequestBody, options?: ApiRequestOptions) => send<T>("PATCH", url, body, options),
  delete: <T = unknown>(url: string, body?: RequestBody, options?: ApiRequestOptions) => send<T>("DELETE", url, body, options),
};

/**
 * The server's public error message from a failed API request, or `fallback`.
 * Only a non-empty string `error` field in a response body is shown, so network
 * failures and unexpected bodies never expose internal details.
 */
/** The refusal code a route sends when its client acts on that refusal. */
export function getApiErrorCode(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  const body = error.response?.data;
  if (typeof body !== "object" || body === null || !("code" in body)) return undefined;
  return typeof body.code === "string" && body.code ? body.code : undefined;
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiRequestError)) return fallback;

  const body = error.response?.data;
  if (
    typeof body === "object" && body !== null && !Array.isArray(body) &&
    "error" in body && typeof body.error === "string" && body.error.trim()
  ) {
    return body.error;
  }
  return fallback;
}
