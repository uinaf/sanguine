import { setTimeout as sleep } from "node:timers/promises";

import { type Client, type Device, type Kept, openClient } from "@sanguine.build/client";
import { decodeServerMessage } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";
import { expect, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { newCore, plainFields } from "../../packages/core/test/words.ts";
import { type Lab, later } from "./lab.ts";

export type TabDevice = Device & { kept: Kept | undefined };

export type Tab = {
  client: Client;
  device: TabDevice;
  shows: () => Record<string, ReturnType<typeof plainFields>[1]>;
  isLive: (limitMs?: number) => Promise<void>;
  dials: () => number;
  /** The first and the last position of each message with entries. */
  loads: ReadonlyArray<readonly [first: number, last: number]>;
};

export function newDevice(kept?: Kept): TabDevice {
  const device: TabDevice = {
    kept,
    load: async () => device.kept,
    keep: async (next) => {
      device.kept = next;
    },
  };

  return device;
}

/** The shipped client on a real socket, without a browser. */
export async function openTab(lab: Lab, device = newDevice(), port = lab.port): Promise<Tab> {
  const loads: Array<readonly [number, number]> = [];
  let dials = 0;

  const client = await openClient(
    {
      ...{ openCore: newCore, device },
      clock: {
        now: () => performance.now(),
        sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
      },
      connect: (listener) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/canvas`, {
          origin: `http://127.0.0.1:${lab.port}`,
        });

        dials += 1;
        socket.binaryType = "arraybuffer";
        socket.on("open", listener.opened);
        socket.on("error", () => {});
        socket.on("close", listener.closed);
        socket.on("message", (data) => {
          const bytes = new Uint8Array(parse(instance(ArrayBuffer), data));
          const message = decodeServerMessage(bytes);

          if (message.ok && message.value.kind.case === "entries") {
            const { after, entries } = message.value.kind.value;

            loads.push([after + 1, after + entries.length]);
          }

          listener.received(bytes);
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
      newName: () => crypto.getRandomValues(new Uint8Array(16)),
      report: () => {},
    },
    () => {},
  );

  later(client.close);

  return {
    ...{ client, device, loads },
    dials: () => dials,
    shows: () => Object.fromEntries([...client.picture().objects.values()].map(plainFields)),
    isLive: (limitMs = 1000) =>
      vi.waitFor(
        () => {
          expect(client.picture().connection).toBe("live");
        },
        { timeout: limitMs },
      ),
  };
}
