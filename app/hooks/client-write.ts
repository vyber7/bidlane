"use client";

import { api, ApiRequestError, getApiErrorCode, getApiErrorMessage } from "./api-client";
import { useState, useSyncExternalStore } from "react";
import { classifyFailedWrite } from "./failed-write";

/** One user-initiated write that changes state. */
export interface WriteRequest {
  method: "post" | "patch";
  url: string;
  body: Record<string, unknown>;
  /**
   * Where the write's key goes: a header, or a body field where the route
   * already takes one. Null when the body itself identifies the write, such as
   * a Submission naming the Draft revision it publishes.
   */
  key: { header: string } | { field: string } | null;
}

export type WriteState<T> =
  | { status: "idle" }
  /** `replaying` when the write in flight is a retry of an uncertain write. */
  | { status: "sending"; replaying: boolean }
  | { status: "settled"; result: T }
  /**
   * Definitely not committed. `code` is the HTTP status; `conflict` when the
   * server refused it because what it changes has moved on since it was loaded.
   * `reason` is the refusal's code, when the route sends one for its client to act on.
   */
  | { status: "rejected"; code: number; conflict: boolean; message: string; reason?: string }
  /** Might have committed. `code` is undefined when no response arrived. */
  | { status: "uncertain"; code: number | undefined; message: string };

/**
 * Whether a form shows its retry state: the write is uncertain, or its retry is
 * in flight. Until it leaves this state the form offers only the same write again.
 */
export function awaitingRetry(state: WriteState<unknown>): boolean {
  return state.status === "uncertain" || (state.status === "sending" && state.replaying);
}

/** What a form says when a write is uncertain, such as "your bid was accepted" and "bid". */
export function uncertainWriteMessage(outcome: string, write: string): string {
  return `We couldn’t confirm whether ${outcome}. Retry the same ${write} to check its result.`;
}

/**
 * The uncertain-write protocol for one form's user-initiated writes. It holds
 * one write in flight or uncertain at a time, attaches the write's key, and
 * sorts a failure into rejected (did not commit) or uncertain (might have
 * committed). An uncertain write is kept, with its exact request and key, until
 * a retry settles it or the user abandons it. Forms render from `state` and
 * never touch keys or status codes.
 */
export class ClientWrite<T> {
  private current: WriteState<T> = { status: "idle" };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: { failureMessage: string }) {}

  get state(): WriteState<T> {
    return this.current;
  }

  /** Listens for state changes, for `useSyncExternalStore`. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(state: WriteState<T>) {
    this.current = state;
    for (const listener of this.listeners) listener();
  }

  /** The uncertain write's request and key, kept until a retry settles it. */
  private pending: { request: WriteRequest; key: string } | null = null;

  private inFlight: Promise<WriteState<T>> | null = null;

  /**
   * Sends a new write with a fresh key. Refused while another write is in
   * flight or uncertain: settle it first, so writes never race each other.
   */
  async send(request: WriteRequest): Promise<WriteState<T>> {
    if (this.inFlight || this.pending) throw new Error("Settle the pending write before sending another.");
    // Snapshot the request so a replay sends exactly what was attempted, even after the form changes.
    return this.attempt({ request: structuredClone(request), key: crypto.randomUUID() }, false);
  }

  /**
   * Settles whatever this write holds, such as before a newer write is sent:
   * resends an uncertain write with its original request and key, or waits for
   * a write in flight. Resolves to the state the caller should act on.
   */
  async retry(): Promise<WriteState<T>> {
    if (this.inFlight) return this.inFlight;
    if (!this.pending) return this.state;
    return this.attempt(this.pending, true);
  }

  /** Forgets the write. Only after a rejection, or when the user abandons an uncertain write. */
  discard() {
    if (this.inFlight) throw new Error("A write in flight cannot be discarded.");
    this.pending = null;
    this.update({ status: "idle" });
  }

  private attempt(attempt: { request: WriteRequest; key: string }, replaying: boolean): Promise<WriteState<T>> {
    const work = this.run(attempt, replaying);
    this.inFlight = work;
    return work;
  }

  private async run(attempt: { request: WriteRequest; key: string }, replaying: boolean): Promise<WriteState<T>> {
    const { request, key } = attempt;
    this.update({ status: "sending", replaying });
    const body = structuredClone(request.body);
    let next: WriteState<T>;
    try {
      const response = request.key === null ? await api[request.method]<T>(request.url, body)
        : "header" in request.key ? await api[request.method]<T>(request.url, body, { headers: { [request.key.header]: key } })
        : await api[request.method]<T>(request.url, { ...body, [request.key.field]: key });
      this.pending = null;
      next = { status: "settled", result: response.data };
    } catch (error) {
      const code = error instanceof ApiRequestError ? error.response?.status : undefined;
      const message = getApiErrorMessage(error, this.options.failureMessage);
      if (code !== undefined && classifyFailedWrite(code, { replaying }) === "rejected") {
        this.pending = null;
        const reason = getApiErrorCode(error);
        next = { status: "rejected", code, conflict: code === 409, message, ...(reason && { reason }) };
      } else {
        this.pending = attempt;
        next = { status: "uncertain", code, message };
      }
    }
    // Free the write before listeners hear the outcome, so they may send the next one.
    this.inFlight = null;
    this.update(next);
    return next;
  }
}

/**
 * One form's client write and its current state. The write lives as long as
 * the form, so an uncertain write survives re-renders until it is settled.
 */
export function useClientWrite<T>(options: { failureMessage: string }) {
  const [write] = useState(() => new ClientWrite<T>(options));
  const state = useSyncExternalStore(write.subscribe, () => write.state, () => write.state);
  return [state, write] as const;
}
