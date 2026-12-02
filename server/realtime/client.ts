"use client";

import { useEffect, useEffectEvent } from "react";
import { createPusherBrowserTransport } from "./pusher-browser-transport";
import type { ChannelKind, RealtimeChannel, RealtimeEventName, RealtimePayload } from "./catalog";

/** The signal that a subscription is (re)established and missed events should be recovered. */
export const subscriptionReady = Symbol("subscription-ready");
type Binding = string | typeof subscriptionReady;
type Listener = (payload: unknown) => void;

export interface RealtimeSubscription {
  bind(event: Binding, listener: Listener): void;
  unbind(event: Binding, listener: Listener): void;
}

export interface RealtimeClientTransport {
  /** Joins a channel. Each acquire is matched by one release. */
  acquire(channel: RealtimeChannel): RealtimeSubscription;
  release(channel: RealtimeChannel): void;
}

let installed: RealtimeClientTransport | null = null;
let pusherTransport: RealtimeClientTransport | null = null;

/** Replaces the transport, for tests. Returns a function that restores the default. */
export function installClientTransport(transport: RealtimeClientTransport) {
  installed = transport;
  return () => { if (installed === transport) installed = null; };
}

function transport() {
  if (installed) return installed;
  pusherTransport ??= createPusherBrowserTransport(subscriptionReady);
  return pusherTransport;
}

function bind(channel: RealtimeChannel, event: Binding, listener: Listener) {
  const subscription = transport().acquire(channel);
  subscription.bind(event, listener);
  return () => {
    subscription.unbind(event, listener);
    transport().release(channel);
  };
}

function useBinding(channel: RealtimeChannel | null, event: Binding, handler: Listener) {
  const onEvent = useEffectEvent(handler);
  const kind = channel?.kind;
  const key = channel?.key;
  const name = channel?.name;

  useEffect(() => {
    if (!kind || key === undefined || !name) return;
    return bind({ kind, key, name }, event, (payload) => onEvent(payload));
  }, [kind, key, name, event]);
}

/**
 * Runs `listener` for each `event` on `channel` outside React, for a store
 * shared by many components. Returns a function that stops listening.
 */
export function listenRealtime<K extends ChannelKind, E extends RealtimeEventName<K>>(
  channel: RealtimeChannel<K>,
  event: E,
  listener: (payload: RealtimePayload<K, E>) => void,
) {
  return bind(channel, event, listener as Listener);
}

/**
 * Runs `listener` whenever the subscription to `channel` is established, outside
 * React, so a shared store can catch up on missed events. Returns a function
 * that stops listening.
 */
export function listenRealtimeReady(channel: RealtimeChannel, listener: () => void) {
  return bind(channel, subscriptionReady, listener);
}

/** Runs `handler` for each `event` on `channel`. Pass a null channel to stay unsubscribed. */
export function useRealtimeEvent<K extends ChannelKind, E extends RealtimeEventName<K>>(
  channel: RealtimeChannel<K> | null,
  event: E,
  handler: (payload: RealtimePayload<K, E>) => void,
) {
  useBinding(channel, event, handler as Listener);
}

/** Runs `handler` whenever the subscription to `channel` is established, so the caller can catch up on missed events. */
export function useRealtimeReady(channel: RealtimeChannel | null, handler: () => void) {
  useBinding(channel, subscriptionReady, handler);
}
