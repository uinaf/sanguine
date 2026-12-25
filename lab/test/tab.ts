import { setTimeout as sleep } from "node:timers/promises";

import { type Client, type Device, type Kept, openClient } from "@sanguine.build/client";
import { instance, parse } from "valibot";
import { expect, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { newCore, plainFields } from "../../packages/core/test/words.ts";
import { type Lab, later } from "./lab.ts";

export type Tab = {
  client: Client;
  device: Device & { kept: Kept | undefined };
  shows: () => Record<string, ReturnType<typeof plainFields>[1]>;
};

/** The shipped client without a page. */
export async function openTab(lab: Lab): Promise<Tab> {
  const device: Tab["device"] = {
    kept: undefined,
    load: async () => device.kept,
    keep: async (kept) => {
      device.kept = kept;
    },
  };

  const client = await openClient(
    {
      ...{ openCore: newCore, device },
      clock: {
        sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
      },
      connect: (listener) => {
        const socket = new WebSocket(`ws://127.0.0.1:${lab.port}/canvas`, {
          origin: `http://127.0.0.1:${lab.port}`,
        });

        socket.binaryType = "arraybuffer";
        socket.on("open", listener.opened);
        socket.on("error", () => {});
        socket.on("close", listener.closed);
        socket.on("message", (data) => {
          listener.received(new Uint8Array(parse(instance(ArrayBuffer), data)));
        });

        return {
          send: (message) => {
            socket.send(message);
          },
          close: () => {
            socket.close();
          },
        };
      },
      digest: async (content) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
      random: () => 0.05,
      report: () => {},
    },
    () => {},
  );

  later(client.close);
  await vi.waitFor(() => {
    expect(client.picture().connection).toBe("live");
  });

  return {
    ...{ client, device },
    shows: () => Object.fromEntries(client.picture().objects.map(plainFields)),
  };
}
