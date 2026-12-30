import type { Mark } from "@sanguine.build/client/editor";

type Marks = ReadonlyArray<Mark>;

export type LocalDrawing = {
  readonly marks: () => Marks;
  readonly subscribe: (hear: () => void) => () => void;
  /** Without an `id` it adds a mark. Empty ink removes one. */
  readonly save: (id: string | null, ink: string) => void;
  /** Changes several marks as one step to undo. */
  readonly saveAll: (changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) => void;
  readonly canUndo: () => boolean;
  readonly canRedo: () => boolean;
  readonly undo: () => void;
  readonly redo: () => void;
};

const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

function withInk(marks: Marks, id: string | null, ink: string): Marks {
  if (id === null) {
    return ink === "" ? marks : [...marks, { id: newId(), ink, writer: "you" }];
  }

  if (!marks.some((mark) => mark.id === id && mark.ink !== ink)) {
    return marks;
  }

  return ink === ""
    ? marks.filter((mark) => mark.id !== id)
    : marks.map((mark) => (mark.id === id ? { ...mark, ink } : mark));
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

  return {
    marks: () => now,
    subscribe: (hear) => {
      listeners.add(hear);

      return () => {
        listeners.delete(hear);
      };
    },
    save: (id, ink) => {
      step(withInk(now, id, ink));
    },
    saveAll: (changes) => {
      step(changes.reduce((marks, { id, ink }) => withInk(marks, id, ink), now));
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
