import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { type Client, type Device, type Kept, openClient } from "@sanguine.build/client";
import { array, instance, number, object, parse } from "valibot";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { create, newCore, plainFields, readEntries, set } from "../../packages/core/test/words.ts";
import { edit as editOf, openEdits } from "../../packages/client/test/harness.ts";

const undo: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const step of undo.splice(0).toReversed()) {
    await step();
  }
});

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");

  await once(probe, "listening");

  const { port } = parse(object({ port: number() }), probe.address());

  probe.close();
  await once(probe, "close");

  return port;
}

type Lab = { port: number; storage: string; start: () => Promise<ChildProcess> };

async function newLab(): Promise<Lab> {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-server-"));
  const port = await freePort();

  undo.push(() => rm(storage, { recursive: true, force: true }));

  const start = async (): Promise<ChildProcess> => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], {
      stdio: ["pipe", "inherit", "inherit"],
      env: {
        ...process.env,
        SANGUINE_CHECKOUT: "test",
        SANGUINE_PORT: String(port),
        SANGUINE_STORAGE: storage,
      },
    });

    undo.push(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
    });
    await vi.waitFor(() => fetch(`http://127.0.0.1:${port}/health`), {
      timeout: 15_000,
      interval: 50,
    });

    return child;
  };

  return { port, storage, start };
}

function storedIn({ storage }: Lab): Array<string> {
  const database = new DatabaseSync(join(storage, "lab.db"), { readOnly: true });

  try {
    const rows = parse(
      array(object({ entry: instance(Uint8Array) })),
      database.prepare("SELECT entry FROM entry ORDER BY position").all(),
    );

    return readEntries(rows.map(({ entry }) => entry)).map(
      ({ clientId, editNumber }) => `${clientId}/${editNumber}`,
    );
  } finally {
    database.close();
  }
}

type Tab = {
  client: Client;
  device: Device & { kept: Kept | undefined };
  shows: () => Record<string, ReturnType<typeof plainFields>[1]>;
};

async function openTab(
  lab: Lab,
  onChange: (tab: Omit<Tab, "shows">) => void = () => {},
): Promise<Tab> {
  const device: Tab["device"] = {
    kept: undefined,
    load: async () => device.kept,
    keep: async (kept) => {
      device.kept = kept;
    },
  };

  const opened: Array<Client> = [];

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
    () => {
      for (const client of opened) {
        onChange({ client, device });
      }
    },
  );

  opened.push(client);
  undo.push(client.close);
  await vi.waitFor(() => {
    expect(client.picture().connection).toBe("live");
  });

  return {
    ...{ client, device },
    shows: () => Object.fromEntries(client.picture().objects.map(plainFields)),
  };
}

test("a move reaches the other tab, is stored before it says saved, and survives kill -9", async () => {
  const lab = await newLab();
  const server = await lab.start();
  const early: Array<string> = [];

  const ann = await openTab(lab, ({ client, device }) => {
    const clientId = device.kept?.clientId ?? "";

    for (const number of [1, 2, 3]) {
      if (
        editOf(client, number)?.state === "saved" &&
        !storedIn(lab).includes(`${clientId}/${number}`)
      ) {
        early.push(`edit ${number} says saved, and the file does not have it`);
      }
    }
  });

  const bob = await openTab(lab);

  await ann.client.change([create("card", { x: 0, y: 0 })]);
  await ann.client.change([set("card", "x", 640), set("card", "y", 320)]);
  await vi.waitFor(() => {
    expect(bob.shows()).toEqual({ card: { x: 640, y: 320 } });
  });
  await vi.waitFor(() => {
    expect(editOf(ann.client, 2)).toEqual({ state: "saved", position: 2 });
  });
  expect(early).toEqual([]);

  server.kill("SIGKILL");
  await once(server, "exit");
  await vi.waitFor(() => {
    expect(ann.client.picture().connection).toBe("offline");
  });
  await ann.client.change([set("card", "x", 1280)]);
  expect(ann.shows()).toEqual({ card: { x: 1280, y: 320 } });
  expect(editOf(ann.client, 3)).toEqual({ state: "open" });
  await lab.start();

  const late = await openTab(lab);

  await vi.waitFor(() => {
    expect(late.shows()).toEqual({ card: { x: 1280, y: 320 } });
    expect(bob.shows()).toEqual({ card: { x: 1280, y: 320 } });
    expect(editOf(ann.client, 3)).toEqual({ state: "saved", position: 3 });
  });
  expect(early).toEqual([]);
  expect(storedIn(lab)).toHaveLength(3);
}, 60_000);

test("kill -9 at any moment loses no edit and saves none twice", async () => {
  const lab = await newLab();
  let server = await lab.start();
  const ann = await openTab(lab);
  const count = 60;

  await ann.client.change([create("card", { x: 0 })]);

  for (let edit = 1; edit <= count; edit += 1) {
    await ann.client.change([set("card", "x", edit)]);

    if (edit % 12 === 0) {
      await sleep(edit % 5);
      server.kill("SIGKILL");
      await once(server, "exit");
      server = await lab.start();
    }
  }

  await vi.waitFor(
    () => {
      expect(openEdits(ann.client)).toEqual([]);
    },
    { timeout: 20_000 },
  );

  const clientId = ann.device.kept?.clientId;

  expect(storedIn(lab)).toEqual(
    Array.from({ length: count + 1 }, (_, index) => `${clientId}/${index + 1}`),
  );
  expect(ann.shows()).toEqual({ card: { x: count } });
}, 90_000);

test("a text message closes its connection, and the server goes on", async () => {
  const lab = await newLab();

  await lab.start();

  const origin = `http://127.0.0.1:${lab.port}`;
  const socket = new WebSocket(`ws://127.0.0.1:${lab.port}/canvas`, { origin });

  await new Promise((resolve) => {
    socket.once("open", () => {
      socket.send("hello");
    });
    socket.once("close", resolve);
  });
  expect(
    await fetch(`${origin}/health`).then(
      () => "it answers",
      () => "it is gone",
    ),
  ).toBe("it answers");
}, 30_000);

test("another site cannot open the canvas", async () => {
  const lab = await newLab();

  await lab.start();

  const socket = new WebSocket(`ws://127.0.0.1:${lab.port}/canvas`, {
    origin: "https://example.com",
  });

  const result = await new Promise((resolve) => {
    socket.once("open", () => {
      resolve("another site is connected");
    });
    socket.once("error", ({ message }) => {
      resolve(message);
    });
  });

  socket.on("error", () => {});
  socket.terminate();
  expect(result).toBe("socket hang up");
}, 30_000);
