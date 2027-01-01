import type { Clock, Kept, Listener, Socket } from "@sanguine.build/client";
import { type LiveCanvas, openOn, openPasses } from "@sanguine.build/client/inside";
import { openCore } from "@sanguine.build/core";
import module from "@sanguine.build/core/core.wasm";
import { instance, is } from "valibot";

import { Drawing } from "./drawing.ts";
import type { ServerSocket } from "./platform.ts";

type Options = {
  readonly openRoom: () => Promise<ServerSocket>;
  readonly getPass: () => Promise<string>;
  readonly report: (error: Error) => void;
};

export type OpenedDrawing = LiveCanvas<typeof Drawing>;

const clock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);

      stopped.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    }),
};

function connectTo(
  openRoom: Options["openRoom"],
  report: Options["report"],
  { opened, received, closed }: Listener,
): Socket {
  let room: ServerSocket | undefined;
  let isOver = false;

  const open = async () => {
    const socket = await openRoom();

    if (isOver) {
      socket.close();

      return;
    }

    room = socket;
    socket.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (is(instance(ArrayBuffer), data)) {
        received(new Uint8Array(data));
      }
    });
    socket.addEventListener("close", closed);
    opened();
  };

  open().catch((cause: unknown) => {
    report(new Error("the owner's page cannot reach the drawing", { cause }));
    closed();
  });

  return {
    send: (message) => {
      room?.send(new Uint8Array(message));
    },
    close: () => {
      isOver = true;
      room?.close();
    },
  };
}

/** The drawing as a page has it, but inside the Worker. What it has not saved ends with it. */
export async function openDrawing({ openRoom, getPass, report }: Options): Promise<OpenedDrawing> {
  let kept: Kept | undefined;

  return openOn(Drawing, Drawing.name, {
    ...{ clock, report, random: Math.random },
    openCore: () => openCore(module),
    newName: () => crypto.getRandomValues(new Uint8Array(16)),
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
    device: {
      load: async () => kept,
      keep: async (next) => {
        kept = next;
      },
    },
    passes: openPasses({ clock, getPass, report, random: Math.random }),
    connect: (listener) => connectTo(openRoom, report, listener),
  });
}
