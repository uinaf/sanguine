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

  function follow(tab: string) {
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

      const { capturedAt, sample, writer, sequence, expires, ended } = item;
      const stale = now >= expires || now - capturedAt >= limits.staleMs;

      if (stale || now >= next) {
        const elapsed = capturedAt - opened;

        if (!stale) {
          next = now + limits.everyMs;
        }

        if (stale || send(JSON.stringify({ connection, tab, writer, sequence, elapsed, sample }))) {
          if (ended) {
            tabs.delete(tab);
          }

          if (sample === null) {
            clear = undefined;
          } else {
            move = undefined;
          }
        }
      }

      if (clear || move) {
        timer = setTimeout(flush, Math.max(0, next - now));
      }
    }

    return {
      offer(item: Delivery) {
        if (item.sample === null) {
          clear = item;
          move = undefined;
        } else {
          move = item;
        }

        if (timer === undefined) {
          flush();
        }
      },
      ended: () => clear?.ended,
      close: () => clearTimeout(timer),
    };
  }

  return {
    offer(item: Delivery) {
      if (item.capturedAt < opened || item.tab === connection) {
        return;
      }

      const known = tabs.get(item.tab);

      if (known) {
        known.offer(item);
      } else if (!item.ended) {
        if (tabs.size >= seats.most) {
          for (const [tab, old] of tabs) {
            if (old.ended()) {
              old.close();
              tabs.delete(tab);
              break;
            }
          }
        }

        const fresh = follow(item.tab);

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
          tell(null, Date.now(), true);
        }
      },
    };
  };
}
