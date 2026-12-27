import type { Kept, Listener, Socket } from "@sanguine.build/client";
import type { EditResult, OpenCanvas } from "@sanguine.build/client/canvas";
import { openOn, startRun, type LiveCanvas } from "@sanguine.build/client/inside";
import { openCore } from "@sanguine.build/core";
import type { AnyCanvas } from "@sanguine.build/core/define";
import coreUrl from "@sanguine.build/core/core.wasm?url";
import type { ClaimingJournal, Owner } from "@sanguine.build/journal";
import type { Sender } from "@sanguine.build/proto/v1";
import { expose } from "comlink";
import init from "sql.js";
import wasm from "sql.js/dist/sql-wasm.wasm?url";

import { replay } from "./receipt.ts";
import { canvasId, clock, type Request } from "./shared.ts";
import { stores } from "./sqlite.ts";
import workerUrl from "./worker.ts?worker&url";

function connectClient<C extends AnyCanvas>(
  definition: C,
  module: WebAssembly.Module,
  sender: Sender,
  connect: (sender: Sender, listener: Listener) => Socket,
) {
  let record: Kept | undefined;

  return openOn(definition, canvasId, {
    openCore: () => openCore(module),
    clock: { ...clock, now: () => performance.now() },
    device: {
      load: async () => record,
      keep: async (kept) => {
        record = structuredClone(kept);
      },
    },
    connect: (listener) => connect(sender, listener),
    digest: async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice())),
    newName: () => crypto.getRandomValues(new Uint8Array(16)),
    random: Math.random,
    report: (error) => reportError(error),
  });
}

function waitFor<C extends AnyCanvas>(canvas: LiveCanvas<C>, ready: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    const unsubscribe = canvas.subscribe(check);

    const timer = setTimeout(() => {
      unsubscribe();
      reject(
        new Error(`The room did not catch up: ${canvas.saveState().why ?? "waiting for edits"}`),
      );
    }, 15_000);

    function check() {
      if (ready()) {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      }
    }

    check();
  });
}

export async function openRoom<C extends AnyCanvas>(
  definition: C,
  initialize: (setup: LiveCanvas<C>) => Promise<EditResult<unknown>>,
) {
  const [sql, module, script] = await Promise.all([
    init({ locateFile: () => wasm }),
    WebAssembly.compileStreaming(fetch(coreUrl)),
    fetch(workerUrl).then(async (response) => {
      if (!response.ok) {
        throw new Error(`Cannot load the room worker: ${response.status}`);
      }

      return response.blob();
    }),
  ]);

  const url = import.meta.hot === undefined ? URL.createObjectURL(script) : workerUrl;
  let db = new sql.Database();
  let owner: Owner | undefined;

  function start() {
    const { journal, clients } = stores(db);
    const worker = new Worker(url, { type: "module" });
    const sockets = new Set<() => void>();
    let paused = false;
    const waiting = new Set<() => void>();

    function channel(sender?: Sender) {
      const { port1, port2 } = new MessageChannel();

      const message: Request =
        sender === undefined ? { port: port2, module } : { port: port2, sender };

      worker.postMessage(message, [port2]);

      return port1;
    }

    const storage = channel();

    const claim: ClaimingJournal["claim"] = async (...args) => {
      const result = await journal.claim(...args);

      if (result.tag === "claimed") {
        owner = { canvas: canvasId, history: result.history, fence: result.fence };
      }

      return result;
    };

    expose({ ...journal, ...clients, claim }, storage);

    return {
      journal,
      connect(sender: Sender, listener: Listener): Socket {
        const port = channel(sender);

        function close() {
          if (sockets.delete(close)) {
            waiting.delete(listener.opened);
            port.postMessage(null);
            port.close();
            listener.closed();
          }
        }

        sockets.add(close);
        port.onmessage = ({ data }: MessageEvent<Uint8Array | null>) => {
          if (data === null) {
            close();
          } else {
            listener.received(data);
          }
        };

        if (paused) {
          waiting.add(listener.opened);
        } else {
          queueMicrotask(listener.opened);
        }

        return { send: (message) => port.postMessage(message), close };
      },
      pause() {
        paused = true;

        for (const close of sockets) {
          close();
        }
      },
      resume() {
        paused = false;

        for (const open of waiting) {
          open();
        }

        waiting.clear();
      },
      terminate() {
        worker.terminate();
        storage.close();

        for (const close of sockets) {
          close();
        }
      },
    };
  }

  let room = start();
  const connect = (sender: Sender, listener: Listener) => room.connect(sender, listener);
  const visitor = { id: "You" };

  function stop() {
    room.terminate();
    db.close();
    URL.revokeObjectURL(url);
  }

  async function prepare() {
    await using setup = await connectClient(definition, module, { id: "Setup" }, connect);
    await waitFor(setup, () => setup.saveState().why === null);
    const initial = await initialize(setup);

    if (initial.status !== "saved") {
      throw new Error(initial.message);
    }
  }

  const canvas = await prepare()
    .then(() => connectClient(definition, module, visitor, connect))
    .catch((error: unknown) => {
      stop();
      throw error;
    });

  async function close() {
    stop();
    await canvas[Symbol.asyncDispose]();
  }

  try {
    await waitFor(canvas, () => canvas.saveState().why === null);
  } catch (error) {
    await close();
    throw error;
  }

  async function entries() {
    if (owner === undefined) {
      throw new Error("The room has no history");
    }

    const { history, canvas } = owner;
    const copy = new sql.Database(db.export());

    try {
      const { journal } = stores(copy);
      const log: Array<Uint8Array> = [];

      for (;;) {
        const read = await journal.read({ canvas, log: "", history }, log.length);

        if (read.tag !== "entries") {
          throw new Error(`Cannot read the canvas: ${read.tag}`);
        }

        log.push(...read.entries.map(({ entry }) => entry));

        if (log.length === read.head) {
          return log;
        }
      }
    } finally {
      copy.close();
    }
  }

  return {
    canvas,
    close,
    entries,
    receipt: async () => replay(module, await entries()),
    pause: () => room.pause(),
    async resume() {
      room.resume();
      await waitFor(
        canvas,
        () => canvas.saveState().why === null && canvas.saveState().waiting === 0,
      );
    },
    async run(
      options: { name: string; plannedObjects: number },
      script: (agent: OpenCanvas<C>) => Promise<void>,
    ) {
      await using agent = await connectClient(
        definition,
        module,
        { id: "Planner", agent: { personId: visitor.id } },
        connect,
      );

      await waitFor(agent, () => agent.saveState().why === null);

      const run = await startRun(agent, options);

      try {
        await script(run.canvas);
      } catch (error) {
        await run.end("failed");
        throw error;
      }

      await run.end("finished");
      await waitFor(canvas, () =>
        canvas.runs().some(({ number, state }) => number === run.number && state.case === "ended"),
      );
    },
    async restart() {
      room.terminate();

      if (owner !== undefined) {
        await room.journal.giveBack(owner, true);
      }

      const bytes = db.export();
      db.close();
      db = new sql.Database(bytes);
      room = start();
      await waitFor(canvas, () => canvas.saveState().why === null);
    },
  };
}
