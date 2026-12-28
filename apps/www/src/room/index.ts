import type { Kept, Listener, Socket } from "@sanguine.build/client";
import type { EditResult, OpenCanvas } from "@sanguine.build/client/canvas";
import { openOn, startRun, type LiveCanvas } from "@sanguine.build/client/inside";
import { type Core, openCore, StateCopy } from "@sanguine.build/core";
import type { AnyCanvas } from "@sanguine.build/core/define";
import coreUrl from "@sanguine.build/core/core.wasm?url";
import type { ClaimingJournal, Owner } from "@sanguine.build/journal";
import type { Sender } from "@sanguine.build/proto/v1";
import { expose } from "comlink";
import init from "sql.js";
import wasm from "sql.js/dist/sql-wasm.wasm?url";

import { readObjects, replay } from "./receipt.ts";
import { canvasId, clock, type Request } from "./shared.ts";
import { stores } from "./sqlite.ts";
import workerUrl from "./worker.ts?worker&url";

function connectClient<C extends AnyCanvas>(
  definition: C,
  module: WebAssembly.Module,
  sender: Sender,
  connect: (sender: Sender, listener: Listener) => Socket,
  opened?: (core: Core) => void,
) {
  let record: Kept | undefined;

  return openOn(definition, canvasId, {
    openCore: async () => {
      const core = await openCore(module);
      opened?.(core);

      return core;
    },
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

function waitFor<C extends AnyCanvas>(
  canvas: LiveCanvas<C>,
  stopped: AbortSignal,
  ready: () => boolean,
) {
  return new Promise<void>((resolve, reject) => {
    stopped.throwIfAborted();
    const unsubscribe = canvas.subscribe(check);
    stopped.addEventListener("abort", check);

    const timer = setTimeout(() => {
      clean();
      reject(
        new Error(`The room did not catch up: ${canvas.saveState().why ?? "waiting for edits"}`),
      );
    }, 15_000);

    function clean() {
      clearTimeout(timer);
      stopped.removeEventListener("abort", check);
      unsubscribe();
    }

    function check() {
      if (stopped.aborted) {
        clean();
        reject(stopped.reason);
      } else if (ready()) {
        clean();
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
  const lifetime = new AbortController();
  const stopped = lifetime.signal;
  let restarting: Promise<void> | undefined;
  let visitorCore: Core | undefined;

  function fail(cause: unknown) {
    if (!stopped.aborted) {
      lifetime.abort(
        new Error(`Room stopped. ${cause instanceof Error ? cause.message : String(cause)}`, {
          cause,
        }),
      );
      room.terminate();
    }
  }

  function start() {
    const { journal, clients } = stores(db);
    const worker = new Worker(url, { type: "module" });
    worker.onerror = (event) => fail(new Error(event.message || "The worker failed."));
    worker.onmessageerror = () => fail(new Error("The worker could not send a message."));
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
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
        storage.close();

        for (const close of sockets) {
          close();
        }
      },
    };
  }

  let room: ReturnType<typeof start>;

  try {
    room = start();
  } catch (error) {
    db.close();
    URL.revokeObjectURL(url);
    throw error;
  }

  const connect = (sender: Sender, listener: Listener) => {
    stopped.throwIfAborted();

    return room.connect(sender, listener);
  };

  const visitor = { id: "You" };

  let closed = false;

  function stop() {
    if (closed) {
      return;
    }

    closed = true;
    fail(new Error("The visit ended."));
    db.close();
    URL.revokeObjectURL(url);
  }

  async function prepare() {
    await using setup = await connectClient(definition, module, { id: "Setup" }, connect);
    await waitFor(setup, stopped, () => setup.saveState().why === null);
    const initial = await duringVisit(initialize(setup));

    if (initial.status !== "saved") {
      throw new Error(initial.message);
    }
  }

  const canvas = await prepare()
    .then(() =>
      connectClient(definition, module, visitor, connect, (core) => {
        visitorCore = core;
      }),
    )
    .catch((error: unknown) => {
      stop();
      throw error;
    });

  function duringVisit<T>(work: Promise<T>): Promise<T> {
    const done = Promise.withResolvers<T>();
    const abort = () => done.reject(stopped.reason);
    stopped.addEventListener("abort", abort, { once: true });

    if (stopped.aborted) {
      abort();
    }

    void work.then(done.resolve, done.reject);

    return done.promise.finally(() => stopped.removeEventListener("abort", abort));
  }

  let disposing: Promise<void> | undefined;
  const dispose = () => (disposing ??= Promise.resolve(canvas[Symbol.asyncDispose]()));
  stopped.addEventListener(
    "abort",
    () => {
      void dispose().catch(reportError);
    },
    { once: true },
  );

  async function close() {
    stop();
    await dispose();
  }

  try {
    await waitFor(canvas, stopped, () => canvas.saveState().why === null);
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

  async function replace() {
    stopped.throwIfAborted();
    room.terminate();

    if (owner !== undefined) {
      await room.journal.giveBack(owner, true);
    }

    stopped.throwIfAborted();
    const next = new sql.Database(db.export());
    db.close();
    db = next;
    room = start();
    await waitFor(canvas, stopped, () => canvas.saveState().why === null);
  }

  return {
    canvas,
    stopped,
    duringVisit,
    shown() {
      if (!visitorCore) {
        throw new Error("The visitor has no canvas");
      }

      return readObjects(visitorCore, StateCopy.shown);
    },
    close,
    entries,
    async receipt() {
      try {
        return await replay(module, await entries());
      } catch (cause) {
        throw new Error("Could not read the receipt. Saved edits are unchanged.", { cause });
      }
    },
    pause() {
      stopped.throwIfAborted();
      room.pause();
    },
    async resume() {
      stopped.throwIfAborted();
      room.resume();
      await waitFor(
        canvas,
        stopped,
        () => canvas.saveState().why === null && canvas.saveState().waiting === 0,
      );
    },
    async run(
      options: { name: string; plannedObjects: number },
      script: (agent: OpenCanvas<C>) => Promise<void>,
    ) {
      stopped.throwIfAborted();

      await using agent = await connectClient(
        definition,
        module,
        { id: "Planner", agent: { personId: visitor.id } },
        connect,
      );

      await waitFor(agent, stopped, () => agent.saveState().why === null);

      const run = await duringVisit(startRun(agent, options));

      try {
        await duringVisit(script(run.canvas));
      } catch (error) {
        if (!stopped.aborted) {
          await duringVisit(run.end("failed"));
        }

        throw error;
      }

      await duringVisit(run.end("finished"));
      await waitFor(canvas, stopped, () =>
        canvas.runs().some(({ number, state }) => number === run.number && state.case === "ended"),
      );
    },
    async restart() {
      stopped.throwIfAborted();
      restarting ??= Promise.resolve()
        .then(replace)
        .catch((error: unknown) => {
          fail(error);
          throw stopped.reason;
        })
        .finally(() => {
          restarting = undefined;
        });

      return restarting;
    },
  };
}
