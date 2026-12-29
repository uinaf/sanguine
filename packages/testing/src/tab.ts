import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

import type { Kept, Tab } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";
import { WebSocket } from "ws";

let core: Promise<WebAssembly.Module> | undefined;

const loadCore = async (): Promise<WebAssembly.Module> =>
  WebAssembly.compile(
    await readFile(new URL(import.meta.resolve("@sanguine.build/core/core.wasm"))),
  );

/**
 * What a page has of a local server, without a browser. `findPage` gives the address of the page, and
 * is asked before each connection. What it could not send ends with it.
 */
export function newTab(findPage: () => string, canvas: string, cookie?: string): Tab {
  let kept: Kept | undefined;

  return {
    openCore: async () => {
      core ??= loadCore();

      return openCore(await core);
    },
    device: {
      load: async () => kept,
      keep: async (next) => {
        kept = next;
      },
    },
    clock: {
      now: () => performance.now(),
      sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
    },
    connect: ({ opened, answered, received, closed }) => {
      const page = findPage();

      const socket = new WebSocket(
        `${page.replace(/^http/u, "ws")}/sanguine/canvas/${encodeURIComponent(canvas)}`,
        { origin: page, ...(cookie && { headers: { cookie } }) },
      );

      socket.binaryType = "arraybuffer";
      socket.on("open", opened);
      socket.on("message", (data, isBinary) => {
        if (!isBinary && String(data) === quietAnswer) {
          answered();

          return;
        }

        received(new Uint8Array(parse(instance(ArrayBuffer), data)));
      });
      socket.on("error", () => {});
      socket.on("close", closed);

      return {
        send: (message) => {
          socket.send(message);
        },
        ask: () => {
          socket.send(quietQuestion);
        },
        close: () => {
          socket.close();
        },
      };
    },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
    random: Math.random,
    newName: () => crypto.getRandomValues(new Uint8Array(16)),
    report: (problem) => {
      throw problem;
    },
  };
}
