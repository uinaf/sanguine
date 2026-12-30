import type { Mark } from "@sanguine.build/client/editor";

type Marks = ReadonlyArray<Mark>;

type InkChange = Pick<Mark, "id" | "ink">;

export type LocalDrawing = {
  readonly marks: () => Marks;
  readonly subscribe: (hear: () => void) => () => void;
  /** Without an `id` it adds a mark. Empty ink removes one. */
  readonly save: (id: string | null, ink: string) => void;
  /** Changes several marks as one step to undo. */
  readonly saveAll: (changes: ReadonlyArray<InkChange>) => void;
  /** Adds several marks as one step to undo, or none for empty ink. Gives the ids of the new marks. */
  readonly addAll: (inks: ReadonlyArray<string>) => ReadonlyArray<string>;
  readonly canUndo: () => boolean;
  readonly canRedo: () => boolean;
  readonly undo: () => void;
  readonly redo: () => void;
};

const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

function withInks(marks: Marks, changes: ReadonlyArray<InkChange>): Marks {
  const inks = new Map(changes.map(({ id, ink }) => [id, ink]));
  let isChanged = false;

  const next = marks.flatMap((mark) => {
    const ink = inks.get(mark.id);

    if (ink === undefined || ink === mark.ink) {
      return mark;
    }

    isChanged = true;

    return ink === "" ? [] : { ...mark, ink };
  });

  return isChanged ? next : marks;
}

/** A drawing that only this page has. */
export function newLocalDrawing(initial: Marks): LocalDrawing {
  let now = initial;
  let past: ReadonlyArray<Marks> = [];
  let future: ReadonlyArray<Marks> = [];
  const listeners = new Set<() => void>();

  function show(next: Marks): void {
    now = next;

    for (const hear of listeners) {
      hear();
    }
  }

  function step(next: Marks): void {
    if (next !== now) {
      past = [...past, now];
      future = [];
      show(next);
    }
  }

  function addAll(inks: ReadonlyArray<string>): ReadonlyArray<string> {
    if (inks.length === 0 || inks.includes("")) {
      return [];
    }

    const added = inks.map((ink) => ({ id: newId(), ink, writer: "you" }));

    step([...now, ...added]);

    return added.map(({ id }) => id);
  }

  return {
    addAll,
    marks: () => now,
    subscribe: (hear) => {
      listeners.add(hear);

      return () => {
        listeners.delete(hear);
      };
    },
    save: (id, ink) => {
      if (id !== null) {
        step(withInks(now, [{ id, ink }]));
      } else {
        addAll([ink]);
      }
    },
    saveAll: (changes) => {
      step(withInks(now, changes));
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    undo: () => {
      const before = past.at(-1);

      if (before !== undefined) {
        past = past.slice(0, -1);
        future = [...future, now];
        show(before);
      }
    },
    redo: () => {
      const after = future.at(-1);

      if (after !== undefined) {
        future = future.slice(0, -1);
        past = [...past, now];
        show(after);
      }
    },
  };
}
