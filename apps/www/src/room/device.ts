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

import { decode, type Mark } from "@sanguine.build/client/editor";

const name = "sanguine-personal";
const key = pipe(string(), uuid());

const gestureOf = (edit: string) => edit.slice(0, 24);

const history = (isInk: (ink: string) => boolean) =>
  strictObject({
    edits: array(
      strictObject({
        key,
        target: nullable(key),
        ink: pipe(string(), check(isInk)),
      }),
    ),
    cursor: pipe(number(), integer()),
  });

type Drawing = InferOutput<ReturnType<typeof history>>;

type Edit = Drawing["edits"][number];

function asGroup(changes: ReadonlyArray<Pick<Edit, "target" | "ink">>): Array<Edit> {
  const first = crypto.randomUUID();

  return changes.map(({ target, ink }, at) => ({
    key: changes.length === 1 ? first : `${gestureOf(first)}${at.toString(16).padStart(12, "0")}`,
    target,
    ink,
  }));
}

function append(drawing: Drawing, edits: ReadonlyArray<Edit>): Drawing {
  return {
    edits: [...drawing.edits.slice(0, drawing.cursor), ...edits],
    cursor: drawing.cursor + edits.length,
  };
}

type Change = (drawing: Drawing, skipped?: ReadonlyArray<Change>) => Drawing;

type Queue = { changes: Array<Change>; failure?: { error: unknown } };

class Conflict extends Error {
  static is(error: unknown): error is Conflict {
    return Error.isError(error) && error.constructor === Conflict;
  }
}

function replay({ edits, cursor }: Drawing) {
  const marks = new Map<string, Edit>();

  for (const edit of edits.slice(0, cursor)) {
    const id = edit.target ?? edit.key;

    if (edit.target === null ? !edit.ink || marks.has(id) : !marks.has(id)) {
      throw new Error("Invalid stroke history");
    }

    if (edit.ink) {
      marks.set(id, edit);
    } else {
      marks.delete(id);
    }
  }

  return marks;
}

function read(rows: Array<unknown>, known?: Drawing): Drawing {
  if (!rows.length) {
    return { edits: [], cursor: 0 };
  }

  const checkedInks = new Set(known?.edits.map((edit) => edit.ink));

  const drawing = parse(
    history((ink) => ink === "" || checkedInks.has(ink) || !!decode(ink)),
    rows[0],
  );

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

function transact(db: IDBDatabase, known?: Drawing, change?: Change) {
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
        result = read(request.result, known);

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
  let pending: Queue = { changes: [] };
  const unsaved: Array<Change> = [];
  const staleSteps = new WeakSet<Change>();
  let blocked: { error: unknown } | undefined;
  let retrying: Promise<void> | undefined;
  let beforeRollback: (() => void) | undefined;
  const previews = new WeakMap<Edit, { group: Change; before: Edit }>();
  let closed = false;
  let saved: Drawing;
  let shown: Drawing;
  let visible: Map<string, Edit>;
  let current: ReadonlyArray<Mark>;
  let tail = Promise.resolve();

  function render() {
    shown = saved;

    for (const change of pending.changes) {
      try {
        shown = change(shown);
      } catch {}
    }

    visible = replay(shown);
    current = Array.from(visible, ([id, { ink }]) => ({ id, ink, writer: "You" }));

    for (const notify of listeners) {
      try {
        notify();
      } catch (error) {
        reportError(error);
      }
    }
  }

  function schedule(change?: Change, queue?: Queue) {
    const work = tail.then(async () => {
      if (queue?.failure) {
        throw queue.failure.error;
      }

      try {
        saved = await transact(db, saved, change);

        if (change) {
          try {
            channel.postMessage(null);
          } catch (error) {
            reportError(error);
          }
        }
      } catch (error) {
        if (change) {
          saved = await transact(db, saved).catch(() => saved);
        }

        if (queue) {
          if (change && Conflict.is(error)) {
            unsaved.push(change);
          } else {
            blocked = { error };
            queue.failure = blocked;
            unsaved.push(...queue.changes);
            pending = { changes: [] };
          }

          try {
            beforeRollback?.();
          } catch (cause) {
            reportError(cause);
          }
        }

        throw error;
      } finally {
        queue?.changes.shift();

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
    beforeRollback = undefined;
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
    if (retrying) {
      await retrying.catch(() => {});
    }

    if (closed) {
      throw new Error("Drawing closed");
    }

    if (blocked) {
      unsaved.push(change);
      throw blocked.error;
    }

    pending.changes.push(change);
    const work = schedule(change, pending);
    render();

    await work;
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
          throw new Conflict("Drawing history changed in another tab");
        }

        const gesture = gestureOf(expected);
        let { cursor } = drawing;

        for (
          let next = target({ ...drawing, cursor });
          next !== undefined && gestureOf(next) === gesture;
          next = target({ ...drawing, cursor })
        ) {
          cursor += direction;
        }

        return { ...drawing, cursor };
      };

      await submit(move);
    }
  }

  function expectedKey(edit: Edit, skipped: ReadonlyArray<Change>) {
    let prior = edit;
    let link = previews.get(prior);

    while (link && skipped.includes(link.group)) {
      prior = link.before;
      link = previews.get(prior);
    }

    return prior.key;
  }

  async function write(changes: ReadonlyArray<{ target: string | null; ink: string }>) {
    const asked = changes.map(({ target, ink }) => {
      if (ink && !decode(ink)) {
        throw new Error("Invalid ink");
      }

      const before = target === null ? undefined : visible.get(target);

      if (target !== null && !before) {
        throw new Error("Missing stroke");
      }

      return { target, ink, before };
    });

    const changed = asked.filter(({ ink, before }) => (before?.ink ?? "") !== ink);

    if (!changed.length) {
      return;
    }

    const edits = asGroup(changed);

    const apply: Change = (drawing, skipped = unsaved) => {
      const marks = replay(
        changed.some(({ target }) => target !== null) ? drawing : { ...drawing, cursor: 0 },
      );

      if (
        changed.some(
          ({ target, before }) =>
            target !== null && (!before || marks.get(target)?.key !== expectedKey(before, skipped)),
        )
      ) {
        throw new Conflict("Stroke changed in another tab");
      }

      return append(drawing, edits);
    };

    if (edits.length > 1) {
      edits.forEach((edit, at) => {
        const before = changed[at]?.before;

        if (before) {
          previews.set(edit, { group: apply, before });
        }
      });
    }

    await submit(apply);
  }

  const device = {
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

      const conflicts: Array<Change> = [];
      let failure: Conflict | undefined;

      await schedule((drawing) => {
        let result = drawing;

        for (const change of unsaved) {
          try {
            result = change(result, conflicts);
          } catch (error) {
            if (!Conflict.is(error)) {
              throw error;
            }

            failure ??= error;
            conflicts.push(change);
          }
        }

        if (failure && conflicts.length === unsaved.length) {
          blocked = undefined;
          throw failure;
        }

        return result;
      });

      unsaved.splice(0, unsaved.length, ...conflicts);
      blocked = undefined;

      if (failure) {
        throw failure;
      }
    },
    discard() {
      unsaved.length = 0;
      blocked = undefined;
    },
    marks: (): ReadonlyArray<Mark> => current,
    onFailure(listener: () => void) {
      beforeRollback = listener;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    save: (target: string | null, ink: string) => write([{ target, ink }]),
    async saveAll(changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) {
      if (new Set(changes.map(({ id }) => id)).size !== changes.length) {
        throw new Error("A stroke is in this change twice");
      }

      await write(changes.map(({ id, ink }) => ({ target: id, ink })));
    },
    addAll(inks: ReadonlyArray<string>) {
      if (closed || inks.some((ink) => !decode(ink))) {
        const error = new Error(closed ? "Drawing closed" : "Invalid ink");

        return { ids: [], saved: Promise.reject(error) };
      }

      if (!inks.length) {
        return { ids: [], saved: Promise.resolve() };
      }

      const edits = asGroup(inks.map((ink) => ({ target: null, ink })));
      const ids = edits.map((edit) => edit.key);

      return { ids, saved: submit((drawing) => append(drawing, edits)) };
    },
    undo: () => step(-1),
    redo: () => step(1),
    canUndo: () => !!undoKey(shown),
    canRedo: () => !!redoKey(shown),
    close,
  };

  return {
    ...device,
    retry: () => {
      retrying ??= device
        .retry()
        .catch((error: unknown) => {
          if (blocked) {
            blocked = { error };
          }

          throw error;
        })
        .finally(() => {
          retrying = undefined;
        });

      return retrying;
    },
  };
}
