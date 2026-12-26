import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  Answer,
  Batch,
  ClaimingJournal,
  EditId,
  Elsewhere,
  Extension,
  Known,
  Owner,
  Place,
  Snapshots,
} from "@sanguine.build/journal";
import type { Sender } from "@sanguine.build/proto/v1";
import type { Clients } from "@sanguine.build/room";
import { array, instance, object, parse, string } from "valibot";

import { claimTimes } from "../../../packages/journal/src/budget.ts";
import { digestOf } from "../../../packages/journal/src/part-digest.ts";
import { openStorage } from "../../storage.ts";
import { badlyPacked, type Damage, fakeSnapshots } from "./snapshots.ts";
import { presentHistory } from "./story.ts";

export type Disk = {
  /** One for each server process. */
  readonly open: () => { journal: ClaimingJournal & Snapshots; clients: Clients };
  /** What is stored after a position, read past the product. */
  readonly read: (canvas: string, after: number) => ReadonlyArray<Uint8Array>;
  /** Damages the first part of the newest checked snapshot, or of all. Gives how many it met. */
  readonly damage: (canvas: string, which: "newest" | "all", how: Damage) => number;
  /** The operator takes the canvas back to a position, and it gets this history id (P10). */
  readonly restore: (canvas: string, history: string, backTo: number) => void;
  readonly close: () => void;
};

type Canvas = {
  history: string;
  earlier: Array<{ readonly history: string; readonly backTo: number }>;
  fence: number;
  address: string;
  attempt: string;
  isForStop: boolean;
  extendedAt: number | undefined;
  isFree: boolean;
  batch: string | undefined;
  log: Array<Uint8Array>;
  edits: Array<EditId & Known>;
};

const ownerIn = ({ id, agent }: Sender): string => JSON.stringify([id, agent?.personId]);

const isSame = (one: EditId, other: EditId): boolean =>
  one.madeAt === other.madeAt && Buffer.compare(one.random, other.random) === 0;

function placeOf({ edits }: Canvas, id: EditId): Known | undefined {
  const known = edits.find((edit) => isSame(edit, id));

  return known && { position: known.position, digest: known.digest };
}

function store(canvas: Canvas | undefined, batch: Batch, now: number): Answer {
  if (canvas === undefined || batch.history !== canvas.history || batch.fence !== canvas.fence) {
    return { tag: "fenced", fence: canvas?.fence ?? 0 };
  }

  if (canvas.batch === batch.batchId) {
    canvas.extendedAt = now;

    return { tag: "stored", head: canvas.log.length };
  }

  if (canvas.log.length !== batch.expectedHead) {
    return { tag: "conflict", head: canvas.log.length };
  }

  const edits = batch.edits ?? [];
  const places = edits.map((edit) => placeOf(canvas, edit));

  const isTwice = edits.some(
    (edit, index) => edits.findIndex((other) => isSame(edit, other)) < index,
  );

  if (isTwice || places.some((place) => place !== undefined)) {
    return { tag: "known", edits: places };
  }

  canvas.log.push(...batch.entries.map((entry) => entry.slice()));
  canvas.edits.push(...edits);
  canvas.batch = batch.batchId;
  canvas.isForStop = false;
  canvas.extendedAt = now;

  return { tag: "stored", head: canvas.log.length };
}

/** Follows section 1 of `docs/rules.md` step by step. */
export function openMemory(names: ReadonlyArray<string>, now: () => number): Disk {
  const ids = new Map(names.map((name) => [name, new Map<string, string>()]));
  const canvases = new Map<string, Canvas>();

  const idsOf = (wanted: string): Map<string, string> => {
    const known = ids.get(wanted);

    if (known === undefined) {
      throw new Error(`the case has no canvas "${wanted}"`);
    }

    return known;
  };

  const only = (wanted: string): Canvas | undefined => {
    idsOf(wanted);

    return canvases.get(wanted);
  };

  const onlyLog = ({ canvas: wanted, log }: Pick<Place, "canvas" | "log">): Canvas | undefined => {
    if (log !== "") {
      throw new Error(`the case has no log "${log}"`);
    }

    return only(wanted);
  };

  function inPlace<Done>(from: Place, work: (canvas: Canvas) => Done): Done | Elsewhere {
    const known = onlyLog(from);

    if (known === undefined) {
      throw new Error(`nobody has claimed the canvas "${from.canvas}"`);
    }

    if (from.history !== known.history) {
      return {
        ...{ tag: "restored", history: known.history },
        earlier: known.earlier.map(({ history }) => history),
      };
    }

    return from.fence === undefined || from.fence === known.fence
      ? work(known)
      : { tag: "other_fence", fence: known.fence };
  }

  function ownedBy(owner: Owner): Canvas | undefined {
    const known = only(owner.canvas);

    return owner.history === known?.history && owner.fence === known.fence ? known : undefined;
  }

  function extendOne(owner: Owner): Extension {
    const known = ownedBy(owner);

    if (known === undefined) {
      return "lost";
    }

    known.extendedAt = now();

    return "held";
  }

  const snapshots = fakeSnapshots({
    fenced: (owner) =>
      ownedBy(owner) === undefined
        ? { tag: "fenced", fence: only(owner.canvas)?.fence ?? 0 }
        : undefined,
    isPresent: (place) => place.history === only(place.canvas)?.history,
    inPlace: (from, work) => inPlace({ ...from, log: "" }, work),
    headOf: (canvas) => only(canvas)?.log.length ?? 0,
  });

  const journal: ClaimingJournal & Snapshots = {
    ...snapshots.journal,
    claim: async (wanted, address, attempt, why) => {
      const known = only(wanted);

      if (known?.attempt === attempt) {
        if (known.extendedAt === undefined) {
          return { tag: "held", address: "", attempt: "", leftMs: 0 };
        }

        known.extendedAt = now();

        return {
          ...{
            tag: "claimed",
            history: known.history,
            fence: known.fence,
            head: known.log.length,
            earlier: [...known.earlier],
            wasFree: false,
          },
        };
      }

      const leftMs =
        known?.extendedAt === undefined
          ? 0
          : claimTimes.lastsMs - Math.floor(now() - known.extendedAt);

      const isOwn = why?.tag === "again" && ownedBy(why.owner) !== undefined;

      const mayTake =
        known?.isForStop !== true &&
        (why?.tag === "stop" ||
          (why?.tag === "no_owner_there" && leftMs <= claimTimes.lastsMs - claimTimes.goneMs));

      if (known !== undefined && leftMs > 0 && !isOwn && !mayTake) {
        return { tag: "held", address: known.address, attempt: known.attempt, leftMs };
      }

      const next: Canvas = {
        ...{ history: presentHistory, earlier: [], batch: undefined, log: [], edits: [] },
        ...{ ...known, address, attempt },
        fence: (known?.fence ?? 0) + 1,
        isForStop: why?.tag === "stop" || (isOwn && known?.isForStop === true),
        extendedAt: now(),
        isFree: false,
      };

      canvases.set(wanted, next);

      return {
        ...{
          tag: "claimed",
          history: next.history,
          fence: next.fence,
          head: next.log.length,
          earlier: [...next.earlier],
          wasFree: known?.isFree ?? true,
        },
      };
    },
    commit: async (batch) => store(onlyLog(batch), batch, now()),
    read: async (from, after) =>
      inPlace(from, ({ log }) => ({
        tag: "entries",
        head: log.length,
        entries: log
          .slice(after)
          .map((entry, index) => ({ position: after + index + 1, entry: entry.slice() })),
      })),
    find: async (from, wanted) =>
      inPlace(from, (canvas) => ({
        ...{ tag: "found", head: canvas.log.length, start: 1 },
        edits: wanted.map((id) => placeOf(canvas, id)),
      })),
    renew: async (owner) => (ownedBy(owner) === undefined ? "lost" : "held"),
    extend: async (owners) => owners.map(extendOne),
    giveBack: async (owner, isFree) => {
      const known = ownedBy(owner);

      if (known !== undefined) {
        known.fence += 1;
        known.isForStop = false;
        known.extendedAt = undefined;
        known.isFree = isFree;
      }
    },
  };

  return {
    open: () => ({
      journal,
      clients: {
        knows: async (wanted, client, sender) => idsOf(wanted).get(client) === ownerIn(sender),
        remember: async (wanted, client, sender) => {
          idsOf(wanted).set(client, ownerIn(sender));
        },
      },
    }),
    read: (canvas, after) => canvases.get(canvas)?.log.slice(after) ?? [],
    damage: (canvas, which, how) => {
      const names = snapshots.checked(canvas).slice(0, which === "newest" ? 1 : undefined);

      for (const name of names) {
        snapshots.damage(canvas, name, 0, how);
      }

      return names.length;
    },
    restore: (canvas, history, backTo) => {
      const known = canvases.get(canvas);

      if (known !== undefined) {
        known.earlier = [...known.earlier, { history: known.history, backTo }];
        known.history = history;
        known.log = known.log.slice(0, backTo);
        known.edits = known.edits.filter(({ position }) => position <= backTo);
        known.batch = undefined;
        known.isForStop = false;
        known.extendedAt = undefined;
        snapshots.goBack(canvas, backTo);
      }
    },
    close: () => {},
  };
}

const Rows = array(object({ entry: instance(Uint8Array) }));

const Names = array(object({ name: string() }));

/** The storage of the lab, in a real file, with one connection for each server process. */
export function openSqlite(now: () => number): Disk {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-sim-"));
  const file = join(folder, "lab.db");

  const openOne = () =>
    openStorage(
      file,
      () => presentHistory,
      (database) => {
        database.function("unixepoch", { varargs: true }, () => (now() + 0.5) / 1000);
      },
    );

  const opened = [openOne()];

  const read = () => {
    const reader = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

    const select = reader.prepare(
      "SELECT entry FROM entry WHERE canvas = ? AND position > ? ORDER BY position",
    );

    return { reader, select };
  };

  let judge = read();

  return {
    open: () => {
      const storage = openOne();

      opened.push(storage);
      judge.reader.close();
      judge = read();

      return storage;
    },
    read: (canvas, after) => parse(Rows, judge.select.all(canvas, after)).map(({ entry }) => entry),
    damage: (canvas, which, how) => {
      const database = new DatabaseSync(file, { timeout: 5000 });

      const names = parse(
        Names,
        database
          .prepare(
            "SELECT name FROM snapshot WHERE canvas = ? AND state = 'checked' ORDER BY position DESC",
          )
          .all(canvas),
      ).slice(0, which === "newest" ? 1 : undefined);

      for (const { name } of names) {
        if (how === "missing") {
          database
            .prepare("DELETE FROM snapshot_part WHERE canvas = ? AND name = ? AND number = 0")
            .run(canvas, name);
        } else {
          const digest = how === "changed" ? new Uint8Array(32) : digestOf(name, 0, badlyPacked);

          database
            .prepare(
              "UPDATE snapshot_part SET bytes = ?, digest = ? WHERE canvas = ? AND name = ? AND number = 0",
            )
            .run(badlyPacked, digest, canvas, name);
        }
      }

      database.close();

      return names.length;
    },
    restore: (canvas, history, backTo) => {
      const database = new DatabaseSync(file, { timeout: 5000 });

      database.exec("BEGIN IMMEDIATE");
      database
        .prepare(
          `UPDATE canvas SET history = ?, extended = NULL, for_stop = 0,
            earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))
          WHERE id = ?`,
        )
        .run(history, backTo, canvas);

      for (const table of ["entry", "edit"]) {
        database
          .prepare(`DELETE FROM ${table} WHERE canvas = ? AND log = '' AND position > ?`)
          .run(canvas, backTo);
      }

      database
        .prepare("UPDATE log SET head = ?, batch = '' WHERE canvas = ? AND log = ''")
        .run(backTo, canvas);
      database
        .prepare("DELETE FROM snapshot WHERE canvas = ? AND position > ?")
        .run(canvas, backTo);
      database.exec("COMMIT");
      database.close();
    },
    close: () => {
      judge.reader.close();

      for (const storage of opened) {
        storage.close();
      }

      rmSync(folder, { recursive: true, force: true });
    },
  };
}
