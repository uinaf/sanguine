import { looseObject, parseJson, pipe, safeParse, string, uuid } from "valibot";

import type { Point } from "../editor/ink.ts";
import type { Color, Presence as Pointer } from "../editor/surface.ts";
import { presence as limits } from "./limits.ts";
import { PresenceDelivery, type Sample } from "./protocol.ts";

export type Peer = {
  /** One open page. The same writer can have several. */
  readonly tab: string;
  readonly writer: string;
  readonly at: Point;
  readonly color: Color;
  /** The unfinished stroke, and empty once its saved mark is on the drawing. */
  readonly trail: ReadonlyArray<Point>;
};

type Seen = {
  readonly sequence: number;
  readonly until: number;
  readonly peer: Peer | null;
  readonly stroke: string | null;
  readonly trailUntil: number;
  readonly over: string | null;
};

const Message = pipe(string(), parseJson(), PresenceDelivery);
const Ink = pipe(string(), parseJson(), looseObject({}));
const Tagged = pipe(string(), parseJson(), looseObject({ stroke: pipe(string(), uuid()) }));

const pointOf = ([x, y]: readonly [number, number]): Point => ({ x, y });

const tenth = (value: number): number => Math.round(value * 10) / 10;

/** The stroke whose preview became this ink. */
export function strokeOf(ink: string): string | undefined {
  const result = safeParse(Tagged, ink);

  return result.success ? result.output.stroke : undefined;
}

/**
 * `none`: no connection, and no peers. `look`: sees the others and sends nothing of this person. `draw`:
 * both.
 */
export type Allowed = "none" | "look" | "draw";

type Options = {
  readonly url: URL;
  readonly onChange: () => void;
  readonly isDrawn: (writer: string, stroke: string) => boolean;
};

export function openPresence({ url, onChange, isDrawn }: Options) {
  const seen = new Map<string, Seen>();
  const closed = new AbortController();
  let peers: ReadonlyArray<Peer> = [];
  let socket: WebSocket | undefined;
  let allowed: Allowed = "none";
  let connecting = 0;
  let joined: { readonly connection: string; readonly at: number } | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryMs = limits.firstRetryMs;
  let latest: Sample = null;
  let captured: number | undefined;
  let mustClear = false;
  let stroke: string | null = null;
  let saving: string | null = null;

  function tell(): void {
    peers = [...seen.values()].flatMap(({ peer }) => (peer === null ? [] : [peer]));
    onChange();
  }

  function withoutTrail(one: Seen): Seen {
    return { ...one, stroke: null, peer: one.peer && { ...one.peer, trail: [] } };
  }

  function settle(one: Seen): Seen {
    return one.stroke !== null && one.peer !== null && isDrawn(one.peer.writer, one.stroke)
      ? { ...withoutTrail(one), over: one.stroke }
      : one;
  }

  function receive(data: string): void {
    const message = safeParse(Message, data);

    if (!message.success) {
      return;
    }

    if ("joined" in message.output) {
      joined ??= { connection: message.output.joined, at: performance.now() };
      retryMs = limits.firstRetryMs;

      return;
    }

    const { connection, tab, writer, sequence, elapsed, sample } = message.output;
    const now = performance.now();
    const until = Math.min(now, connecting + elapsed) + limits.staleMs;
    const before = seen.get(tab);

    if (connection !== joined?.connection || until <= now || sequence <= (before?.sequence ?? 0)) {
      return;
    }

    const over = before?.over ?? null;
    const next = { sequence, until, over, stroke: null, trailUntil: 0 };

    if (sample === null) {
      seen.set(tab, { ...next, peer: null });
      tell();

      return;
    }

    const { at, color } = sample;
    const peer = { tab, writer, at: pointOf(at), color, trail: [] };

    if (sample.stroke !== null && sample.stroke !== over) {
      const { stroke: unfinished, trail } = sample;

      seen.set(
        tab,
        settle({
          ...next,
          stroke: unfinished,
          trailUntil: until,
          peer: { ...peer, trail: trail.map(pointOf) },
        }),
      );
    } else if (sample.stroke === null && before?.peer && before.stroke !== null) {
      const { stroke: unsaved, trailUntil } = before;
      const { color: drawn, trail } = before.peer;

      seen.set(tab, {
        ...{ ...next, stroke: unsaved, trailUntil },
        peer: { ...peer, color: drawn, trail },
      });
    } else {
      seen.set(tab, { ...next, peer });
    }

    tell();
  }

  function forgetOld(now: number): void {
    let isChanged = false;

    for (const [tab, one] of seen) {
      if (now >= one.until) {
        seen.delete(tab);
        isChanged = true;
      } else if (one.stroke !== null && now >= one.trailUntil) {
        seen.set(tab, withoutTrail(one));
        isChanged = true;
      }
    }

    if (isChanged) {
      tell();
    }
  }

  function tick(): void {
    const now = performance.now();

    forgetOld(now);

    if (
      joined === undefined ||
      captured === undefined ||
      socket?.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount >= limits.maxBytes
    ) {
      return;
    }

    if (captured >= joined.at && now - captured < limits.staleMs) {
      const { connection, at } = joined;

      socket.send(
        JSON.stringify({ connection, elapsed: captured - at, sample: mustClear ? null : latest }),
      );
    }

    captured = mustClear && latest !== null ? now : undefined;
    mustClear = false;
  }

  function connect(): void {
    const own = new WebSocket(url);

    socket = own;
    connecting = performance.now();
    joined = undefined;
    captured = undefined;
    mustClear = false;

    own.addEventListener("message", ({ data }) => {
      if (own === socket && !closed.signal.aborted) {
        receive(String(data));
      }
    });

    own.addEventListener("close", () => {
      if (own !== socket || closed.signal.aborted) {
        return;
      }

      joined = undefined;

      if (seen.size > 0) {
        seen.clear();
        tell();
      }

      retry = setTimeout(connect, retryMs);
      retryMs = Math.min(limits.longestRetryMs, retryMs * 2);
    });
  }

  function clear(): void {
    mustClear = true;
    captured = performance.now();
  }

  function show(pointer: Pointer | null): void {
    if (allowed !== "draw") {
      return;
    }

    const isDrawing = pointer !== null && pointer.drawing && pointer.tool === "pen";
    const trail = stroke === null || latest === null ? [] : latest.trail;

    if (!isDrawing && stroke !== null) {
      if (stroke !== saving) {
        clear();
      }

      stroke = null;
    }

    if (pointer === null) {
      latest = null;

      if (saving === null) {
        clear();
      } else {
        captured = undefined;
      }

      return;
    }

    const at: [number, number] = [tenth(pointer.at.x), tenth(pointer.at.y)];

    if (isDrawing) {
      stroke ??= crypto.randomUUID();
    }

    latest = {
      ...{ at, stroke, color: pointer.color },
      trail: isDrawing ? [...trail, at].slice(-limits.maxPoints) : [],
    };
    captured = performance.now();
  }

  function disconnect(): void {
    const last = socket;

    socket = undefined;
    joined = undefined;
    clearTimeout(retry);
    last?.close();

    if (seen.size > 0) {
      seen.clear();
      tell();
    }
  }

  function allow(next: Allowed): void {
    const before = allowed;

    if (next === before || closed.signal.aborted) {
      return;
    }

    allowed = next;

    if (before === "draw") {
      [latest, stroke, saving] = [null, null, null];
      clear();
    }

    if (next === "none") {
      disconnect();
    } else if (before === "none") {
      connect();
    }
  }

  const timer = setInterval(tick, limits.sampleMs);

  return {
    peers: (): ReadonlyArray<Peer> => peers,
    allow,
    show,
    tag(ink: string): string {
      const read = safeParse(Ink, ink);

      if (stroke === null || !read.success) {
        return ink;
      }

      saving = stroke;

      return JSON.stringify({ ...read.output, stroke });
    },
    answered(ink: string, isSaved: boolean): void {
      const ended = strokeOf(ink);

      if (ended === undefined || ended !== saving) {
        return;
      }

      saving = null;

      if (stroke === null && (!isSaved || latest === null)) {
        clear();
      }
    },
    reconcile(): void {
      let isChanged = false;

      for (const [tab, one] of seen) {
        const next = settle(one);

        if (next !== one) {
          seen.set(tab, next);
          isChanged = true;
        }
      }

      if (isChanged) {
        tell();
      }
    },
    close(): void {
      closed.abort();
      clearInterval(timer);
      clearTimeout(retry);
      socket?.close();
      seen.clear();
      peers = [];
    },
  };
}

export type Presence = ReturnType<typeof openPresence>;
