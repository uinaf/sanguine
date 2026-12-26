import { number, safeParse } from "valibot";

import type { Turns } from "../passes.ts";

const name = "sanguine/pass";

/** One line for all tabs of this origin, or nothing in a browser that cannot do that. */
export function openTurns(): Turns | undefined {
  if (!("locks" in navigator) || !("BroadcastChannel" in globalThis)) {
    return undefined;
  }

  const { locks } = navigator;
  const channel = new BroadcastChannel(name);

  return {
    take: (stopped) =>
      new Promise((resolve) => {
        const held = () =>
          new Promise<void>((end) => {
            resolve(end);
          });

        locks.request(name, { signal: stopped }, held).catch(() => {
          resolve(() => {});
        });
      }),
    tell: (pauseMs) => {
      channel.postMessage(pauseMs);
    },
    hear: (listener) => {
      channel.addEventListener("message", ({ data }) => {
        const { output, success } = safeParse(number(), data);

        if (success) {
          listener(output);
        }
      });
    },
    close: () => {
      channel.close();
    },
  };
}
