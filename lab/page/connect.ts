import { openPage } from "@sanguine.build/client/page";
import { openCore } from "@sanguine.build/core";
import { instance, parse } from "valibot";

import type { openDevice } from "./device.ts";

const { protocol, host } = globalThis.location;

export async function openCanvas(
  path: string,
  kept: Awaited<ReturnType<typeof openDevice>>,
  report: (problem: Error) => void,
  onChange: () => void,
) {
  const module = await WebAssembly.compileStreaming(fetch("/core.wasm"));

  return openPage(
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
    onChange,
  );
}
