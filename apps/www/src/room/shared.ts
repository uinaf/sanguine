import type { Sender } from "@sanguine.build/proto/v1";
import type { Clock } from "@sanguine.build/room";

export const canvasId = "demo";

export type Request = { port: MessagePort } & ({ module: WebAssembly.Module } | { sender: Sender });

export const clock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) =>
    new Promise((resolve) => {
      const timer = setTimeout(done, ms);

      function done() {
        clearTimeout(timer);
        stopped.removeEventListener("abort", done);
        resolve();
      }

      if (stopped.aborted) {
        done();
      } else {
        stopped.addEventListener("abort", done);
      }
    }),
};
