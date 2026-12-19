export interface ApiErrorPayload {
  error: string;
  /** The refusal's reason, only where the route marks it for its client to act on. */
  code?: string;
}
