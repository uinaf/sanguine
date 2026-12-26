import {
  array,
  type InferOutput,
  instance,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
} from "valibot";

import { mostWrong } from "./budget.ts";
import type { Deleted, Done, Elsewhere, Owner, SnapshotPlace, Snapshots } from "./journal.ts";
import { digestOf } from "./part-digest.ts";
import type { Database, NotStored } from "./sqlite-database.ts";

/** A part goes one at a time, and only after its snapshot. So no part here refers to a snapshot. */
export const snapshotTables = `
  CREATE TABLE snapshot (
    canvas TEXT NOT NULL REFERENCES canvas (id),
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    state TEXT NOT NULL,
    parts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (canvas, name)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE snapshot_part (
    canvas TEXT NOT NULL REFERENCES canvas (id),
    name TEXT NOT NULL,
    number INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    digest BLOB NOT NULL,
    PRIMARY KEY (canvas, name, number)
  ) STRICT;
`;

const Row = object({
  name: string(),
  position: number(),
  state: picklist(["writing", "stored", "checked", "wrong"]),
  parts: number(),
});

type Row = InferOutput<typeof Row>;

const Count = object({ count: number() });

const Part = object({ bytes: instance(Uint8Array), digest: instance(Uint8Array) });

const done = { tag: "done" } as const;
const notNow = { tag: "not_now" } as const;

type File = {
  inOneWrite: <Result>(work: () => Result) => Result | NotStored;
  asOwner: (owner: Owner, work: () => Done) => Done;
  isPresent: (place: Pick<Owner, "canvas" | "history">) => boolean;
  inPlace: <Result>(from: SnapshotPlace, work: () => Result) => Result | Elsewhere;
  rangeOf: (canvas: string) => { head: number; start: number };
};

export function openSnapshots(
  database: Pick<Database, "prepare" | "hasSpaceFor">,
  { inOneWrite, asOwner, isPresent, inPlace, rangeOf }: File,
): Snapshots {
  const list = database.prepare(
    "SELECT name, position, state, parts FROM snapshot WHERE canvas = ? ORDER BY position DESC",
  );

  const insert = database.prepare(
    "INSERT INTO snapshot (canvas, name, position, state) VALUES (?, ?, ?, 'writing')",
  );

  const publish = database.prepare(
    "UPDATE snapshot SET state = 'stored', parts = ? WHERE canvas = ? AND name = ?",
  );

  const settle = database.prepare("UPDATE snapshot SET state = ? WHERE canvas = ? AND name = ?");
  const remove = database.prepare("DELETE FROM snapshot WHERE canvas = ? AND name = ?");

  const findPart = database.prepare(
    "SELECT number FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ? AND length(bytes) >= ?",
  );

  const growsNothing = (canvas: string, name: string, number: number, size: number): boolean =>
    findPart.get(canvas, name, number, size) !== undefined;

  const removeAll = database.prepare("DELETE FROM snapshot WHERE canvas = ? AND state = ?");

  const write = database.prepare(`
    INSERT INTO snapshot_part (canvas, name, number, bytes, digest) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (canvas, name, number) DO UPDATE SET bytes = excluded.bytes, digest = excluded.digest
  `);

  const countTo = database.prepare(
    "SELECT count(*) AS count FROM snapshot_part WHERE canvas = ? AND name = ? AND number <= ?",
  );

  const find = database.prepare(
    "SELECT bytes, digest FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ?",
  );

  const deleteOne = database.prepare(`
    DELETE FROM snapshot_part WHERE rowid = (
      SELECT part.rowid FROM snapshot_part AS part
      WHERE part.canvas = ? AND NOT EXISTS (
        SELECT 1 FROM snapshot WHERE snapshot.canvas = part.canvas AND snapshot.name = part.name
      )
      LIMIT 1
    )
  `);

  const rowsOf = (canvas: string): Array<Row> => parse(array(Row), list.all(canvas));

  const rowOf = (canvas: string, name: string): Row | undefined =>
    rowsOf(canvas).find((row) => row.name === name);

  const countOf = (canvas: string, name: string, last = Number.MAX_SAFE_INTEGER): number =>
    parse(Count, countTo.get(canvas, name, last)).count;

  function begin(canvas: string, name: string, position: number): Done {
    const rows = rowsOf(canvas);
    const same = rows.find((row) => row.name === name);

    if (same !== undefined) {
      return same.state === "writing" && same.position === position ? done : notNow;
    }

    const newest = rows.find(({ state }) => state === "checked")?.position ?? 0;
    const wrong = rows.filter(({ state }) => state === "wrong").length;
    const { head, start } = rangeOf(canvas);

    if (
      rows.some(({ state }) => state === "stored") ||
      wrong >= mostWrong ||
      position <= newest ||
      position < start ||
      position > head ||
      countOf(canvas, name) > 0
    ) {
      return notNow;
    }

    removeAll.run(canvas, "writing");
    insert.run(canvas, name, position);

    return done;
  }

  function mayGo(canvas: string, row: Row, why: "damaged" | "replaced"): boolean {
    const others = rowsOf(canvas).filter(
      ({ name, state }) => name !== row.name && state === "checked",
    );

    if (why === "replaced") {
      return (
        row.state === "checked" &&
        others.filter(({ position }) => position > row.position).length >= 2
      );
    }

    if (row.state !== "checked") {
      return row.state !== "wrong";
    }

    const { start } = rangeOf(canvas);

    return start === 1 || others.some(({ position }) => position + 1 >= start);
  }

  return {
    beginSnapshot: async (owner, name, position) =>
      asOwner(owner, () => begin(owner.canvas, name, position)),
    writePart: async ({ canvas, name, number: at, bytes }) =>
      inOneWrite((): Done => {
        if (rowOf(canvas, name)?.state !== "writing") {
          return notNow;
        }

        if (
          !database.hasSpaceFor("content", bytes.length) &&
          !growsNothing(canvas, name, at, bytes.length)
        ) {
          return { tag: "failed", reason: "full" };
        }

        write.run(canvas, name, at, bytes, digestOf(name, at, bytes));

        return done;
      }),
    publishSnapshot: async (owner, name, parts) =>
      asOwner(owner, () => {
        const row = rowOf(owner.canvas, name);

        if (row?.state !== "writing") {
          return row?.parts === parts ? done : notNow;
        }

        const all = countOf(owner.canvas, name);

        if (parts === 0 || all !== parts || countOf(owner.canvas, name, parts - 1) !== parts) {
          return notNow;
        }

        publish.run(parts, owner.canvas, name);

        return done;
      }),
    storeVerdict: async (owner, name, isGood) =>
      asOwner(owner, () => {
        const state = rowOf(owner.canvas, name)?.state;
        const verdict = isGood ? "checked" : "wrong";

        if (state !== "stored") {
          return state === verdict ? done : notNow;
        }

        settle.run(verdict, owner.canvas, name);

        if (isGood) {
          removeAll.run(owner.canvas, "wrong");
        }

        return done;
      }),
    removeSnapshot: async (owner, name, why) =>
      asOwner(owner, () => {
        const row = rowOf(owner.canvas, name);

        if (row === undefined) {
          return done;
        }

        if (!mayGo(owner.canvas, row, why)) {
          return notNow;
        }

        remove.run(owner.canvas, name);

        return done;
      }),
    allowSnapshots: async (place, wrong) =>
      inOneWrite(() => {
        const rows = rowsOf(place.canvas).filter(({ name }) => wrong.includes(name));

        if (!isPresent(place) || rows.some(({ state }) => state !== "wrong")) {
          return notNow;
        }

        for (const { name } of rows) {
          remove.run(place.canvas, name);
        }

        return done;
      }),
    deleteLeftover: async (canvas) =>
      inOneWrite((): Deleted => ({
        tag: Number(deleteOne.run(canvas).changes) === 0 ? "nothing_left" : "deleted",
      })),
    listSnapshots: async (from) =>
      inPlace(from, () => ({
        tag: "snapshots" as const,
        ...rangeOf(from.canvas),
        snapshots: rowsOf(from.canvas).flatMap(({ state, ...row }) =>
          state === "writing" ? [] : [{ ...row, state }],
        ),
      })),
    readPart: async (from, name, at) =>
      inPlace(from, () => {
        const row = rowOf(from.canvas, name);

        if (row === undefined || row.state === "writing") {
          return { tag: "gone" as const };
        }

        if (at >= row.parts) {
          throw new Error(`the snapshot "${name}" has ${row.parts} parts, and no part ${at}`);
        }

        const part = parse(optional(Part), find.get(from.canvas, name, at));

        return part === undefined || !digestOf(name, at, part.bytes).equals(part.digest)
          ? { tag: "damaged" as const }
          : { tag: "part" as const, bytes: part.bytes };
      }),
  };
}
