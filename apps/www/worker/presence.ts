import { PresencePacket } from "@sanguine.build/client/drawing";
import { type InferOutput, parseJson, pipe, safeParse, string } from "valibot";

import { presence as limits, seats } from "./limits.ts";

const Packet = pipe(string(), parseJson(), PresencePacket);

type Sample = InferOutput<typeof Packet>["sample"];

type Delivery = {
  readonly capturedAt: number;
  readonly sample: Sample;
  readonly sequence: number;
  readonly writer: string;
  readonly tab: string;
  readonly expires: number;
  readonly ended: boolean;
};

type Send = (text: string) => boolean;

function viewer(connection: string, opened: number, send: Send, everyMs: number) {
  const tabs = new Map<string, ReturnType<typeof follow>>();

  function follow() {
    let next = 0;
    let clear: Delivery | undefined;
    let move: Delivery | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function flush(): void {
      timer = undefined;
      const now = Date.now();
      const item = clear ?? move;

      if (item === undefined) {
        return;
      }

      const { tab, capturedAt, sample, writer, sequence, expires, ended } = item;
      const stale = now >= expires || now - capturedAt >= limits.staleMs;

      if (stale || now >= next) {
        const elapsed = capturedAt - opened;

        if (!stale) {
          next = now + everyMs;
        }

        if (stale || send(JSON.stringify({ connection, tab, writer, sequence, elapsed, sample }))) {
          if (sample === null) {
            clear = undefined;
          } else {
            move = undefined;
          }

          if (ended) {
            tabs.delete(tab);

            if (move) {
              tabs.set(move.tab, own);
              next = 0;
            }
          }
        }
      }

      if (clear || move) {
        next = Math.min(next, now + everyMs);
        timer = setTimeout(flush, Math.max(0, next - now));
      }
    }

    const own = {
      offer(item: Delivery): void {
        if (item.sample === null) {
          clear = clear?.ended ? clear : item;
          move = undefined;
        } else {
          move = item;
        }

        if (timer === undefined) {
          flush();
        }
      },
      hasMove: (tab: string): boolean => move?.tab === tab,
      canTakeMove: (): boolean => clear?.ended === true && move === undefined,
      close: (): void => clearTimeout(timer),
    };

    return own;
  }

  function waitingPlace(tab: string) {
    const all = [...tabs.values()];
    const waiting = all.find((one) => one.hasMove(tab));

    return waiting ?? (tabs.size < seats.most ? undefined : all.find((one) => one.canTakeMove()));
  }

  return {
    offer(item: Delivery) {
      if (item.capturedAt < opened || item.tab === connection) {
        return;
      }

      const known = tabs.get(item.tab) ?? waitingPlace(item.tab);

      if (known) {
        known.offer(item);
      } else if (!item.ended && tabs.size < seats.most) {
        const fresh = follow();

        tabs.set(item.tab, fresh);
        fresh.offer(item);
      }
    },
    close() {
      for (const slot of tabs.values()) {
        slot.close();
      }

      tabs.clear();
    },
  };
}

type TrailPoint = readonly [number, number];

const trail = { tolerance: 0.75, most: 48 };

function simplify(points: ReadonlyArray<TrailPoint>, tolerance: number): ReadonlyArray<TrailPoint> {
  if (points.length <= 2) {
    return points;
  }

  const keep = new Set<number>([0, points.length - 1]);
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  const limit = tolerance * tolerance;

  while (stack.length > 0) {
    const [first, last] = stack.pop() ?? [0, 0];
    const start = points[first];
    const end = points[last];

    if (start === undefined || end === undefined) {
      continue;
    }

    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const squared = dx * dx + dy * dy;
    let best = -1;
    let at = -1;

    for (let index = first + 1; index < last; index += 1) {
      const point = points[index];

      if (point === undefined) {
        continue;
      }

      const px = point[0] - start[0];
      const py = point[1] - start[1];
      const along = squared === 0 ? 0 : Math.min(1, Math.max(0, (px * dx + py * dy) / squared));
      const away = (px - along * dx) ** 2 + (py - along * dy) ** 2;

      if (away > best) {
        best = away;
        at = index;
      }
    }

    if (at >= 0 && best > limit) {
      keep.add(at);
      stack.push([first, at], [at, last]);
    }
  }

  return points.filter((_, index) => keep.has(index));
}

function compact(points: ReadonlyArray<TrailPoint>): ReadonlyArray<TrailPoint> {
  if (points.length <= 2) {
    return points;
  }

  let tolerance = trail.tolerance;

  while (true) {
    const kept = simplify(points, tolerance);

    if (kept.length <= trail.most) {
      return kept;
    }

    tolerance *= 1.5;
  }
}

const encoder = new TextEncoder();

/** Cursors and unfinished strokes. Nothing here is stored, and each time is relative to its stream. */
export function openPresence() {
  const streams = new Map<
    ReturnType<typeof viewer>,
    { writer: string; send: Send; told: string }
  >();

  const leaving = new Map<string, number>();
  let again: ReturnType<typeof setTimeout> | undefined;

  function tellHere(): void {
    const now = Date.now();

    for (const [writer, until] of leaving) {
      if (until <= now) {
        leaving.delete(writer);
      }
    }

    const writers = [...streams.values()].map(({ writer }) => writer);
    const text = JSON.stringify({ here: [...new Set([...writers, ...leaving.keys()])].sort() });
    let wait = leaving.size > 0 ? Math.min(...leaving.values()) - now : Infinity;

    for (const one of streams.values()) {
      if (one.told !== text) {
        if (one.send(text)) {
          one.told = text;
        } else {
          wait = Math.min(wait, limits.goneMs);
        }
      }
    }

    clearTimeout(again);

    if (streams.size > 0 && wait < Infinity) {
      again = setTimeout(tellHere, Math.min(wait, limits.goneMs));
    }
  }

  return (writer: string, send: Send, expires = Infinity, everyMs = limits.everyMs) => {
    const opened = Date.now();
    const tab = crypto.randomUUID();
    const own = viewer(tab, opened, send, everyMs);
    let debt = opened;
    let last = -1;
    let sequence = 0;

    function tell(sample: Sample, capturedAt: number, ended = false): void {
      sequence += 1;

      const item = {
        tab,
        writer,
        sequence,
        capturedAt,
        sample,
        ended,
        expires: ended ? Infinity : expires,
      };

      for (const stream of streams.keys()) {
        stream.offer(item);
      }
    }

    send(JSON.stringify({ joined: tab }));

    streams.set(own, { writer, send, told: "" });
    tellHere();

    return {
      receive: (text: string): boolean => {
        const now = Date.now();

        if (!streams.has(own) || now >= expires || debt - now >= limits.everyMs * limits.burst) {
          return false;
        }

        debt = Math.max(now, debt) + limits.everyMs;

        if (text.length > limits.bytes || encoder.encode(text).length > limits.bytes) {
          return false;
        }

        const { success, output } = safeParse(Packet, text);

        if (!success || output.connection !== tab || output.elapsed <= last) {
          return true;
        }

        const capturedAt = opened + output.elapsed;

        if (capturedAt <= now && now - capturedAt < limits.staleMs) {
          last = output.elapsed;

          const sample =
            output.sample === null
              ? null
              : {
                  ...output.sample,
                  trail: compact(output.sample.trail).map(([x, y]): [number, number] => [x, y]),
                };

          tell(sample, capturedAt);
        }

        return true;
      },
      leave: (): void => {
        if (streams.delete(own)) {
          leaving.set(writer, Date.now() + limits.goneMs);
          tellHere();
          own.close();
          tell(null, Math.max(Date.now(), opened + last), true);
        }
      },
    };
  };
}
