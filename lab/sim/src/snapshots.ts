import type {
  Done,
  Elsewhere,
  Owner,
  Snapshot,
  SnapshotPlace,
  Snapshots,
} from "@sanguine.build/journal";

type Taken = Omit<Snapshot, "state"> & {
  state: Snapshot["state"] | "writing";
  readonly written: Map<number, { bytes: Uint8Array; isDamaged: boolean }>;
};

/** What the fake of the log knows. */
export type Around = {
  readonly fenced: (owner: Owner) => Extract<Done, { tag: "fenced" }> | undefined;
  readonly isPresent: (place: Pick<Owner, "canvas" | "history">) => boolean;
  readonly inPlace: <Result>(from: SnapshotPlace, work: () => Result) => Result | Elsewhere;
  readonly headOf: (canvas: string) => number;
};

export const damages = ["changed", "missing", "badly packed"] as const;

export type Damage = (typeof damages)[number];

export type FakeSnapshots = {
  readonly journal: Snapshots;
  /** Changes a part past the journal. */
  readonly damage: (canvas: string, name: string, number: number, how: Damage) => void;
  /** The names of the checked ones, the newest first. */
  readonly checked: (canvas: string) => ReadonlyArray<string>;
  /** Everything above this position is gone, in whatever state it was (P10). */
  readonly goBack: (canvas: string, backTo: number) => void;
};

const mostWrong = 2;
const done = { tag: "done" } as const;
const notNow = { tag: "not_now" } as const;

/** Follows P1, P2, P7 and P8 in `docs/rules.md`. The log of the fake always starts at entry 1. */
export function fakeSnapshots({ fenced, isPresent, inPlace, headOf }: Around): FakeSnapshots {
  const canvases = new Map<string, Map<string, Taken>>();
  const leftovers = new Map<string, Array<[string, number]>>();

  const on = (canvas: string): Map<string, Taken> => {
    const known = canvases.get(canvas) ?? new Map<string, Taken>();

    canvases.set(canvas, known);

    return known;
  };

  const remove = (canvas: string, { name, written }: Taken): void => {
    on(canvas).delete(name);
    leftovers.set(canvas, [
      ...(leftovers.get(canvas) ?? []),
      ...[...written.keys()].map((number): [string, number] => [name, number]),
    ]);
  };

  const removeAll = (canvas: string, state: Taken["state"]): void => {
    for (const taken of [...on(canvas).values()].filter((each) => each.state === state)) {
      remove(canvas, taken);
    }
  };

  function begin(canvas: string, name: string, position: number): Done {
    const all = [...on(canvas).values()];
    const same = on(canvas).get(name);

    if (same !== undefined) {
      return same.state === "writing" && same.position === position ? done : notNow;
    }

    const newest = Math.max(
      0,
      ...all.flatMap(({ state, position: at }) => (state === "checked" ? [at] : [])),
    );

    if (
      all.some(({ state }) => state === "stored") ||
      all.filter(({ state }) => state === "wrong").length >= mostWrong ||
      position <= newest ||
      position > headOf(canvas) ||
      (leftovers.get(canvas) ?? []).some(([left]) => left === name)
    ) {
      return notNow;
    }

    removeAll(canvas, "writing");
    on(canvas).set(name, { name, position, state: "writing", parts: 0, written: new Map() });

    return done;
  }

  return {
    goBack: (canvas, backTo) => {
      for (const taken of [...on(canvas).values()].filter(({ position }) => position > backTo)) {
        remove(canvas, taken);
      }
    },
    checked: (canvas) =>
      [...on(canvas).values()]
        .filter(({ state }) => state === "checked")
        .toSorted((one, other) => other.position - one.position)
        .map(({ name }) => name),
    damage: (canvas, name, number, how) => {
      const written = on(canvas).get(name)?.written;

      if (how === "missing") {
        written?.delete(number);
      } else {
        written?.set(number, { bytes: badlyPacked, isDamaged: how === "changed" });
      }
    },
    journal: {
      beginSnapshot: async (owner, name, position) =>
        fenced(owner) ?? begin(owner.canvas, name, position),
      writePart: async ({ canvas, name, number, bytes }) => {
        const taken = on(canvas).get(name);

        if (taken?.state !== "writing") {
          return notNow;
        }

        taken.written.set(number, { bytes: bytes.slice(), isDamaged: false });

        return done;
      },
      publishSnapshot: async (owner, name, parts) => {
        const lost = fenced(owner);
        const taken = on(owner.canvas).get(name);

        if (lost !== undefined) {
          return lost;
        }

        if (taken?.state !== "writing") {
          return taken?.parts === parts ? done : notNow;
        }

        const numbers = Array.from({ length: parts }, (_, number) => number);

        if (
          parts === 0 ||
          taken.written.size !== parts ||
          !numbers.every((number) => taken.written.has(number))
        ) {
          return notNow;
        }

        taken.state = "stored";
        taken.parts = parts;

        return done;
      },
      storeVerdict: async (owner, name, isGood) => {
        const lost = fenced(owner);
        const taken = on(owner.canvas).get(name);
        const verdict = isGood ? "checked" : "wrong";

        if (lost !== undefined) {
          return lost;
        }

        if (taken?.state !== "stored") {
          return taken?.state === verdict ? done : notNow;
        }

        taken.state = verdict;

        if (isGood) {
          removeAll(owner.canvas, "wrong");
        }

        return done;
      },
      removeSnapshot: async (owner, name, why) => {
        const lost = fenced(owner);
        const taken = on(owner.canvas).get(name);

        if (lost !== undefined) {
          return lost;
        }

        if (taken === undefined) {
          return done;
        }

        const newer = [...on(owner.canvas).values()].filter(
          ({ state, position }) => state === "checked" && position > taken.position,
        );

        const mayGo =
          why === "replaced"
            ? taken.state === "checked" && newer.length >= 2
            : taken.state !== "wrong";

        if (!mayGo) {
          return notNow;
        }

        remove(owner.canvas, taken);

        return done;
      },
      allowSnapshots: async (place, wrong) => {
        const all = wrong.flatMap((name) => on(place.canvas).get(name) ?? []);

        if (!isPresent(place) || all.some(({ state }) => state !== "wrong")) {
          return notNow;
        }

        for (const taken of all) {
          remove(place.canvas, taken);
        }

        return done;
      },
      deleteLeftover: async (canvas) => ({
        tag: leftovers.get(canvas)?.pop() === undefined ? "nothing_left" : "deleted",
      }),
      listSnapshots: async (from) =>
        inPlace(from, () => ({
          ...{ tag: "snapshots" as const, head: headOf(from.canvas), start: 1 },
          snapshots: [...on(from.canvas).values()]
            .flatMap(({ name, position, state, parts }) =>
              state === "writing" ? [] : [{ name, position, state, parts }],
            )
            .toSorted((one, other) => other.position - one.position),
        })),
      readPart: async (from, name, number) =>
        inPlace(from, () => {
          const taken = on(from.canvas).get(name);

          if (taken === undefined || taken.state === "writing") {
            return { tag: "gone" as const };
          }

          if (number >= taken.parts) {
            throw new Error(`the snapshot "${name}" has no part ${number}`);
          }

          const part = taken.written.get(number);

          return part === undefined || part.isDamaged
            ? { tag: "damaged" as const }
            : { tag: "part" as const, bytes: part.bytes.slice() };
        }),
    },
  };
}

/** Its digest fits, and it does not unpack. */
export const badlyPacked = new Uint8Array([31, 139, 8, 0, 1, 2, 3, 4]);
