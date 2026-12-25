import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { type Kept, openClient } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import { is, instance, number, object, parse } from "valibot";
import { onTestFinished } from "vite-plus/test";
import { WebSocket } from "ws";

import { readBuilt } from "../../../tools/built.ts";

const module = await WebAssembly.compile(await readBuilt("core"));

export function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-server-"));

  onTestFinished(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  return folder;
}

export async function freePort(): Promise<number> {
  const gate = createServer();
  const { promise, resolve } = Promise.withResolvers<void>();

  gate.listen(0, "127.0.0.1", resolve);
  await promise;

  const { port } = parse(object({ port: number() }), gate.address());
  const closed = Promise.withResolvers<void>();

  gate.close(() => {
    closed.resolve();
  });
  await closed.promise;

  return port;
}

export type Ended = { code: number | null; signal: string | null };

export function startApp(folder: string, ...args: ReadonlyArray<string>) {
  const child = spawn(
    process.execPath,
    ["--no-warnings", join(import.meta.dirname, "app.ts"), ...args],
    { cwd: folder, stdio: ["ignore", "pipe", "pipe"] },
  );

  const texts = { output: "", problems: "" };
  const ended = Promise.withResolvers<Ended>();
  const ready = Promise.withResolvers<void>();

  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    texts.output += text;

    if (texts.output.includes("Ctrl+C")) {
      ready.resolve();
    }
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    texts.problems += text;
  });
  child.once("close", (code, signal) => {
    ended.resolve({ code, signal });
    ready.reject(new Error(`the server ended: ${texts.problems}`));
  });
  ready.promise.catch(() => {});
  onTestFinished(() => {
    child.kill("SIGKILL");
  });

  return {
    ...{ texts, ended: ended.promise, ready: ready.promise },
    kill: (signal: NodeJS.Signals) => {
      child.kill(signal);
    },
  };
}

export type Asking = {
  readonly port: number;
  readonly path?: string;
  readonly address?: string;
  readonly host?: string;
  readonly origin?: string;
};

/** Asks with exactly these headers, as no browser would let a page do. */
export async function ask({ port, path = "/", address = "127.0.0.1", host, origin }: Asking) {
  const answered = Promise.withResolvers<{ status: number | undefined; text: string }>();

  const asked = request(
    {
      ...{ host: address, port, path, agent: false },
      headers: {
        host: host ?? `localhost:${port}`,
        ...(origin === undefined ? null : { origin }),
      },
    },
    (response) => {
      let text = "";

      response.setEncoding("utf8").on("data", (part: string) => {
        text += part;
      });
      response.once("end", () => {
        answered.resolve({ status: response.statusCode, text });
      });
    },
  );

  asked.once("error", answered.reject);
  asked.end();

  return answered.promise;
}

export function knock({ port, path = "/sanguine/canvas/plan", host, origin }: Asking): WebSocket {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
    headers: {
      host: host ?? `localhost:${port}`,
      ...(origin === undefined ? null : { origin }),
    },
  });

  onTestFinished(() => {
    socket.terminate();
  });

  return socket;
}

/** What a socket gets that asks to come in. */
export async function comeIn(asking: Asking): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();

  knock(asking)
    .once("open", () => {
      resolve("open");
    })
    .once("unexpected-response", (_, { statusCode }) => {
      resolve(`refused with ${statusCode}`);
    })
    .once("error", ({ message }) => {
      resolve(message);
    });

  return promise;
}

/** The client that we ship, on the WebSocket that a page would use. */
export async function openTab(port: number) {
  let kept: Kept | undefined;

  const client = await openClient(
    {
      openCore: () => openCore(module),
      device: {
        load: async () => kept,
        keep: async (next) => {
          kept = next;
        },
      },
      clock: {
        sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
      },
      connect: ({ opened, received, closed }) => {
        const socket = knock({ port, origin: `http://localhost:${port}` });

        socket.binaryType = "arraybuffer";
        socket.on("open", opened);
        socket.on("message", (data) => {
          if (is(instance(ArrayBuffer), data)) {
            received(new Uint8Array(data));
          }
        });
        socket.on("error", () => {});
        socket.on("close", closed);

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
      random: Math.random,
      report: (problem) => {
        throw problem;
      },
    },
    () => {},
  );

  onTestFinished(() => client.close());

  return client;
}
