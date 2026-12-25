import { openCore } from "@sanguine.build/core";
import { coreUrl as usualUrl } from "@sanguine.build/core/url";
import { instance, parse } from "valibot";

import type { Clock, Listener, Socket, Tab } from "../client.ts";
import type { ClosedTabs } from "../page.ts";
import { openDevice } from "./device.ts";

export { openDevice } from "./device.ts";

export type TabOptions = {
  /** The exact address of the canvas on its server. It can be relative to the page. */
  readonly url: string | URL;
  /** Keeps the unsent edits of this canvas apart from those of every other one on this origin. */
  readonly id: string;
  readonly report: (problem: Error) => void;
  /** Where `core.wasm` is, when it is not beside our code. */
  readonly coreUrl?: string | URL;
};

const clock: Clock = {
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
};

const loadCore = (url: string | URL): Promise<WebAssembly.Module> =>
  WebAssembly.compileStreaming(fetch(url)).catch((cause: unknown) => {
    throw new Error(`core.wasm did not load from ${url}. Give its address as coreUrl.`, { cause });
  });

function socketUrl(url: string | URL): URL {
  const full = new URL(url, globalThis.location.href);

  full.protocol = full.protocol.replace(/^http/u, "ws");

  return full;
}

function connectTo(url: URL, { opened, received, closed }: Listener): Socket {
  const socket = new WebSocket(url);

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
}

/**
 * Everything that `openPage` and `openOn` need of a browser. When the browser keeps nothing for
 * this page, it rejects with an error whose name is `DeviceUnavailable`.
 * `openPage` and `openOn` reject with the name `KeptUnreadable` when the device keeps work of this page
 * that this version cannot read. It stays there as it is.
 */
export async function openTab(
  options: TabOptions,
): Promise<Tab & { readonly closedTabs: ClosedTabs }> {
  const { id, report, coreUrl = usualUrl } = options;
  const url = socketUrl(options.url);
  const kept = await openDevice(id);
  const module = await loadCore(coreUrl);

  return {
    ...kept,
    ...{ clock, report, random: Math.random },
    openCore: () => openCore(module),
    connect: (listener) => connectTo(url, listener),
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
  };
}
