import {
  array,
  check,
  integer,
  nullable,
  number,
  parse,
  pipe,
  strictObject,
  string,
  uuid,
  type InferOutput,
} from "valibot";

import { decode } from "../drawing/ink.ts";
import type { Mark } from "./ink.ts";

const name = "sanguine-personal";
const key = pipe(string(), uuid());

const History = strictObject({
  edits: array(
    strictObject({
      key,
      target: nullable(key),
      ink: pipe(
        string(),
        check((ink) => ink === "" || !!decode(ink)),
      ),
    }),
  ),
  cursor: pipe(number(), integer()),
});

type Drawing = InferOutput<typeof History>;

type Change = (drawing: Drawing) => Drawing;

function replay({ edits, cursor }: Drawing) {
  const marks = new Map<string, Mark>();

  for (const edit of edits.slice(0, cursor)) {
    const id = edit.target ?? edit.key;

    if (edit.target === null ? !edit.ink || marks.has(id) : !marks.has(id)) {
      throw new Error("Invalid stroke history");
    }

    if (edit.ink) {
      marks.set(id, { id, ink: edit.ink, writer: "You" });
    } else {
      marks.delete(id);
    }
  }

  return marks;
}

function read(rows: Array<unknown>): Drawing {
  if (!rows.length) {
    return { edits: [], cursor: 0 };
  }

  const drawing = parse(History, rows[0]);
  const { cursor, edits } = drawing;

  if (
    cursor < 0 ||
    cursor > edits.length ||
    new Set(edits.map((e) => e.key)).size !== edits.length
  ) {
    throw new Error("Invalid drawing history");
  }

  replay({ edits, cursor: edits.length });

  return drawing;
}

function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drawing");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function transact(db: IDBDatabase, change?: Change) {
  return new Promise<Drawing>((resolve, reject) => {
    const tx = db.transaction("drawing", change ? "readwrite" : "readonly", {
      durability: "strict",
    });

    const store = tx.objectStore("drawing");
    const request = store.getAll("home");
    let result: Drawing;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Drawing transaction aborted"));
    request.onsuccess = () => {
      try {
        result = read(request.result);

        if (change) {
          result = change(result);
          store.put(result, "home");
        }
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}

export async function openDevice() {
  let db = await connect();
  const channel = new BroadcastChannel(name);
  const listeners = new Set<() => void>();
  const pending: Array<Change> = [];
  const unsaved: Array<Change> = [];
  const staleSteps = new WeakSet<Change>();
  let closed = false;
  let saved: Drawing;
  let shown: Drawing;
  let current: ReadonlyArray<Mark>;
  let tail = Promise.resolve();

  function render() {
    shown = saved;

    for (const change of pending) {
      try {
        shown = change(shown);
      } catch {}
    }

    current = [...replay(shown).values()];

    for (const notify of listeners) {
      try {
        notify();
      } catch (error) {
        reportError(error);
      }
    }
  }

  function schedule(change?: Change) {
    const work = tail.then(async () => {
      try {
        saved = await transact(db, change);

        if (change) {
          try {
            channel.postMessage(null);
          } catch (error) {
            reportError(error);
          }
        }
      } catch (error) {
        if (change) {
          saved = await transact(db).catch(() => saved);
        }

        throw error;
      } finally {
        if (change) {
          pending.shift();
        }

        if (saved) {
          render();
        }
      }
    });

    tail = work.catch(() => {});

    return work;
  }

  function refresh() {
    void schedule().catch(reportError);
  }

  function close() {
    closed = true;
    listeners.clear();
    window.removeEventListener("pageshow", refresh);
    channel.onmessage = null;
    void tail.then(() => {
      channel.close();
      db.close();
    });
  }

  channel.onmessage = refresh;
  window.addEventListener("pageshow", refresh);

  try {
    await schedule();
  } catch (error) {
    close();
    throw error;
  }

  async function submit(change: Change) {
    if (closed) {
      throw new Error("Drawing closed");
    }

    pending.push(change);
    const work = schedule(change);
    render();

    try {
      await work;
    } catch (error) {
      unsaved.push(change);
      throw error;
    }
  }

  const undoKey = ({ edits, cursor }: Drawing) => edits[cursor - 1]?.key;
  const redoKey = ({ edits, cursor }: Drawing) => edits[cursor]?.key;

  async function step(direction: -1 | 1) {
    const target = direction === -1 ? undoKey : redoKey;
    const expected = target(shown);

    if (expected) {
      const move: Change = (drawing) => {
        if (target(drawing) !== expected) {
          staleSteps.add(move);
          throw new Error("Drawing history changed in another tab");
        }

        return { ...drawing, cursor: drawing.cursor + direction };
      };

      await submit(move);
    }
  }

  return {
    staleStep: () => unsaved.length === 1 && unsaved.some((change) => staleSteps.has(change)),
    retry: async () => {
      if (closed) {
        throw new Error("Drawing closed");
      }

      if (!unsaved.length) {
        return;
      }

      const next = await connect();
      db.close();
      db = next;

      while (unsaved.length) {
        await schedule(unsaved[0]);
        unsaved.shift();
      }
    },
    discard() {
      unsaved.length = 0;
    },
    marks: (): ReadonlyArray<Mark> => current,
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    async save(target: string | null, ink: string) {
      if (ink && !decode(ink)) {
        throw new Error("Invalid ink");
      }

      const before = current.find((mark) => mark.id === target)?.ink;

      if (target !== null && !before) {
        throw new Error("Missing stroke");
      }

      if ((before ?? "") === ink) {
        return;
      }

      const edit = { key: crypto.randomUUID(), target, ink };
      await submit((drawing) => {
        if (target !== null && replay(drawing).get(target)?.ink !== before) {
          throw new Error("Stroke changed in another tab");
        }

        return {
          edits: [...drawing.edits.slice(0, drawing.cursor), edit],
          cursor: drawing.cursor + 1,
        };
      });
    },
    undo: () => step(-1),
    redo: () => step(1),
    canUndo: () => !!undoKey(shown),
    canRedo: () => !!redoKey(shown),
    close,
  };
}
