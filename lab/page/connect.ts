import { openPage, type Page } from "@sanguine.build/client/page";
import { openCore } from "@sanguine.build/core";
import { instance, parse } from "valibot";

import type { openDevice } from "./device.ts";
import { newSilence } from "./silence.ts";

const { protocol, host } = globalThis.location;

export type Opened = {
  client: Page;
  /** Since the page opened, an attempt to connect has failed, and no server has answered. */
  isSilent: () => boolean;
};

export async function openCanvas(
  path: string,
  kept: Awaited<ReturnType<typeof openDevice>>,
  report: (problem: Error) => void,
  draw: () => void,
): Promise<Opened> {
  const module = await WebAssembly.compileStreaming(fetch("/core.wasm"));

  const listen = newSilence();

  const now: { client: Page | undefined; isSilent: boolean } = {
    client: undefined,
    isSilent: false,
  };

  const hear = () => {
    if (now.client !== undefined) {
      now.isSilent = listen(now.client.picture());
    }
  };

  const client = await openPage(
    {
      openCore: () => openCore(module),
      ...kept,
      clock: {
        sleep: (ms, stopped) =>
          new Promise((resolve) => {
            const timer = setTimeout(resolve, ms);

            stopped.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          }),
      },
      connect: ({ opened, received, closed }) => {
        const socket = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}${path}`);

        socket.binaryType = "arraybuffer";
        socket.addEventListener("open", opened);
        socket.addEventListener("close", closed);
        socket.addEventListener("message", ({ data }) => {
          received(new Uint8Array(parse(instance(ArrayBuffer), data)));
        });

        return {
          send: (message) => {
            socket.send(new Uint8Array(message));
          },
          close: () => {
            socket.close();
          },
        };
      },
      digest: async (content) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
      random: Math.random,
      report,
    },
    () => {
      hear();
      requestAnimationFrame(draw);
    },
  );

  now.client = client;
  hear();

  return { client, isSilent: () => now.isSilent };
}
