import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  Answer,
  Batch,
  EditId,
  Elsewhere,
  Journal,
  Known,
  Place,
} from "@sanguine.build/journal";
import type { Sender } from "@sanguine.build/proto/v1";
import type { Clients } from "@sanguine.build/room";
import { array, instance, object, parse } from "valibot";

import { openStorage } from "../../storage.ts";
import { presentHistory } from "./story.ts";

export type Disk = {
  /** One for each server process. */
  readonly open: () => { journal: Journal; clients: Clients };
  /** What is stored after a position, read past the product. */
  readonly read: (canvas: string, after: number) => ReadonlyArray<Uint8Array>;
  readonly close: () => void;
};

type Canvas = {
  fence: number;
  batch: string | undefined;
  log: Array<Uint8Array>;
  edits: Array<EditId & Known>;
};

const ownerIn = ({ id, agent }: Sender): string => JSON.stringify([id, agent?.personId]);

const isSame = (one: EditId, other: EditId): boolean =>
  one.madeAt === other.madeAt && Buffer.compare(one.random, other.random) === 0;

const placeOf = ({ edits }: Canvas, id: EditId): Known | undefined =>
  edits.find((edit) => isSame(edit, id));

function store(canvas: Canvas | undefined, batch: Batch): Answer {
  if (canvas === undefined || batch.history !== presentHistory || batch.fence !== canvas.fence) {
    return { tag: "fenced", fence: canvas?.fence ?? 0 };
  }

  if (canvas.batch === batch.batchId) {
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

  return { tag: "stored", head: canvas.log.length };
}

/** Follows section 1 of `docs/rules.md` step by step. */
export function openMemory(names: ReadonlyArray<string>): Disk {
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

    if (from.history !== presentHistory) {
      return { tag: "restored", history: presentHistory, earlier: [] };
    }

    return from.fence === undefined || from.fence === known.fence
      ? work(known)
      : { tag: "other_fence", fence: known.fence };
  }

  const journal: Journal = {
    claim: async (wanted) => {
      const known = only(wanted);

      const next = {
        batch: undefined,
        log: [],
        edits: [],
        ...known,
        fence: (known?.fence ?? 0) + 1,
      };

      canvases.set(wanted, next);

      return { history: presentHistory, fence: next.fence, head: next.log.length, earlier: [] };
    },
    commit: async (batch) => store(onlyLog(batch), batch),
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
    renew: async (owner) =>
      owner.history === presentHistory && owner.fence === only(owner.canvas)?.fence
        ? "held"
        : "lost",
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
    close: () => {},
  };
}

const Rows = array(object({ entry: instance(Uint8Array) }));

/** The storage of the lab, in a real file, with one connection for each server process. */
export function openSqlite(): Disk {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-sim-"));
  const file = join(folder, "lab.db");
  const opened = [openStorage(file, () => presentHistory)];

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
      const storage = openStorage(file, () => presentHistory);

      opened.push(storage);
      judge.reader.close();
      judge = read();

      return storage;
    },
    read: (canvas, after) => parse(Rows, judge.select.all(canvas, after)).map(({ entry }) => entry),
    close: () => {
      judge.reader.close();

      for (const storage of opened) {
        storage.close();
      }

      rmSync(folder, { recursive: true, force: true });
    },
  };
}
