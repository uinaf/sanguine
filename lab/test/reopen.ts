import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import type { Page } from "playwright";

import { evidence } from "./people.ts";

function followLocks(): void {
  const records = new Set<string>();
  const request = navigator.locks.request.bind(navigator.locks);

  navigator.locks.request = function <T>(
    name: string,
    ...args: [LockGrantedCallback<T>] | [LockOptions, LockGrantedCallback<T>]
  ) {
    if (args.length === 1) {
      return request(name, args[0]);
    }

    const [how, use] = args;

    if (how.ifAvailable || !name.startsWith("sanguine tab ")) {
      return request(name, how, use);
    }

    records.add(name);
    const record = [...records].indexOf(name) + 1;
    const note = (what: string) => console.debug(`lock ${Date.now()} ${what} R${record}`);

    note(how.signal ? "resume" : "new");

    const result = request(name, how, (lock) => {
      note(lock ? "granted" : "busy");

      return use(lock);
    });

    void result.then(
      () => note("released"),
      () => note(how.signal?.aborted ? "timeout" : "failed"),
    );

    return result;
  };
}

export async function traceReopen(page: Page, name: string) {
  const start = Date.now();
  const lines: Array<string> = [];
  const clients = new Set<string>();
  let sockets = 0;

  function client(id: string): string {
    if (!id) {
      return "none";
    }

    clients.add(id);

    return `C${[...clients].indexOf(id) + 1}`;
  }

  page.on("console", (message) => {
    if (message.text() === "write pending" || message.text() === "write complete") {
      lines.push(`${Date.now() - start} ms ${message.text()}`);
    }

    const match = /^lock (\d+) ((?:new|resume|granted|busy|released|timeout|failed) R\d+)$/u.exec(
      message.text(),
    );

    if (match) {
      lines.push(`${Number(match[1]) - start} ms ${match[2]}`);
    }
  });
  page.on("websocket", (socket) => {
    const number = ++sockets;
    const note = (what: string) => lines.push(`${Date.now() - start} ms socket ${number} ${what}`);

    socket.on("framesent", ({ payload }) => {
      const message = decodeClientMessage(new Uint8Array(Buffer.from(payload)));

      if (message.ok && message.value.kind.case === "hello") {
        note(`hello ${client(message.value.kind.value.clientId)}`);
      }
    });
    socket.on("framereceived", ({ payload }) => {
      const message = decodeServerMessage(new Uint8Array(Buffer.from(payload)));

      if (message.ok && message.value.kind.case === "welcome") {
        note(`welcome ${client(message.value.kind.value.clientId)}`);
      }
    });
    socket.on("close", () => note("closed"));
  });
  await page.evaluate(followLocks);

  return {
    lines,
    save: async () => {
      const folder = join(evidence, name.replaceAll(/[^a-z0-9]+/gu, "-"));

      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "wire.txt"), `${lines.join("\n")}\n`);
    },
  };
}

export function holdThroughReload(): void {
  const key = "sanguine lab";
  const last = sessionStorage.getItem(key);

  if (last === null) {
    let first = true;

    globalThis.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(first ? url : "/offline");
        first = false;
      }
    };

    return;
  }

  const held = Promise.withResolvers<void>();
  globalThis.WebSocket = class extends WebSocket {
    constructor(url: string | URL) {
      super(url);

      if (sessionStorage.getItem(key) !== last) {
        held.resolve();
      }
    }
  };
  void navigator.locks.request(`sanguine tab ${last}`, () => held.promise);
}
