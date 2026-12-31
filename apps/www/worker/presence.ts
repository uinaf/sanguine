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

function viewer(connection: string, opened: number, send: Send) {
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
          next = now + limits.everyMs;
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
        next = Math.min(next, now + limits.everyMs);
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

const encoder = new TextEncoder();

/** Cursors and unfinished strokes. Nothing here is stored, and each time is relative to its stream. */
export function openPresence() {
  const streams = new Set<ReturnType<typeof viewer>>();

  return (writer: string, send: Send, expires = Infinity) => {
    const opened = Date.now();
    const tab = crypto.randomUUID();
    const own = viewer(tab, opened, send);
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

      for (const stream of streams) {
        stream.offer(item);
      }
    }

    streams.add(own);
    send(JSON.stringify({ joined: tab }));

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
          tell(output.sample, capturedAt);
        }

        return true;
      },
      leave: (): void => {
        if (streams.delete(own)) {
          own.close();
          tell(null, Math.max(Date.now(), opened + last), true);
        }
      },
    };
  };
}
