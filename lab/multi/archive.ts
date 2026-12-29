import { createHash } from "node:crypto";
import type { EditId, Known, SnapshotPlace } from "@sanguine.build/journal";
import { decodeEntry } from "@sanguine.build/proto/v1";
import { array, literal, number, object, parse, strictObject, string, union } from "valibot";
import type { Host } from "../../packages/server/src/host.ts";

type Reader = Host["history"];

/** Missing objects reject. Put creates atomically and accepts an existing key only for identical bytes. */
export interface ArchiveStore {
  get(key: string): Promise<Uint8Array>;
  put(key: string, bytes: Uint8Array): Promise<void>;
}

export type Identities = (
  place: SnapshotPlace,
  after: number,
  through: number,
) => Promise<ReadonlyArray<EditId & Known>>;

const Row = { position: number(), entry: string() };

const Segment = object({
  version: literal(1),
  canvas: string(),
  history: string(),
  after: number(),
  rows: array(
    union([strictObject({ ...Row, madeAt: number(), random: string() }), strictObject(Row)]),
  ),
});

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const marker = ({ canvas, history }: SnapshotPlace, through: number) =>
  hash(Buffer.from(JSON.stringify(["published", canvas, history, through])));

function decode(text: string) {
  const bytes = Buffer.from(text, "base64");

  if (bytes.toString("base64") !== text) {
    throw new Error("Malformed archive bytes");
  }

  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function operationOf(bytes: Uint8Array) {
  const entry = decodeEntry(bytes);

  if (!entry.ok || entry.value.kind.case === "unknown") {
    throw new Error("Unreadable archive operation");
  }

  return entry.value.kind;
}

function requireRange(after: number, through: number) {
  if (
    !Number.isSafeInteger(after) ||
    !Number.isSafeInteger(through) ||
    after < 0 ||
    through <= after
  ) {
    throw new Error("Invalid archive range");
  }
}

async function load(store: ArchiveStore, place: SnapshotPlace, through: number, key: string) {
  if (!/^[a-f0-9]{64}$/u.test(key)) {
    throw new Error("Invalid archive marker");
  }

  const bytes = await store.get(key);

  if (hash(bytes) !== key) {
    throw new Error("Archive checksum mismatch");
  }

  const segment = parse(Segment, JSON.parse(Buffer.from(bytes).toString()));
  const { canvas, history, after, rows } = segment;
  requireRange(after, through);

  if (canvas !== place.canvas || history !== place.history || after + rows.length !== through) {
    throw new Error("Archive does not match the requested history");
  }

  const entries = rows.map((row, index) => {
    const entry = decode(row.entry);
    const operation = operationOf(entry);
    const { position } = row;

    if (position !== after + index + 1) {
      throw new Error("Invalid archive position");
    }

    if (operation.case === "accessEnded") {
      if ("madeAt" in row) {
        throw new Error("Unexpected edit identity for accessEnded");
      }

      return { position, entry, requestId: operation.value.requestId };
    }

    if (!("madeAt" in row)) {
      throw new Error("Missing archive identity");
    }

    const { madeAt } = row;
    const random = decode(row.random);

    if (!Number.isSafeInteger(madeAt) || madeAt < 0 || random.length !== 16) {
      throw new Error("Invalid archive identity");
    }

    return { position, entry, madeAt, random, digest: operation.value.digest };
  });

  return { after, through, entries };
}

/** Only published segments are readable. Access ends carry requestId instead of an indexed edit id. */
export async function readSegment(store: ArchiveStore, place: SnapshotPlace, through: number) {
  requireRange(0, through);
  const key = Buffer.from(await store.get(marker(place, through))).toString();

  return load(store, place, through, key);
}

async function checkHead(source: Reader, place: SnapshotPlace, through: number) {
  const list = await source.listSnapshots(place);

  if (list.tag !== "snapshots" || list.head < through || list.start > through + 1) {
    throw new Error("Archive history changed or has a gap");
  }

  return list;
}

/** Copy one page, ending no later than upTo. The returned through is the next after. */
export async function writeSegment(
  source: Reader,
  identities: Identities,
  store: ArchiveStore,
  requested: SnapshotPlace,
  after: number,
  upTo: number,
) {
  requireRange(after, upTo);
  const place = { ...requested };

  if (after > 0) {
    await readSegment(store, place, after);
  }

  const page = await source.read({ ...place, log: "" }, after);

  if (page.tag !== "entries" || page.head < upTo || !page.entries.length) {
    throw new Error("Unavailable archive range");
  }

  const entries = page.entries.slice(0, upTo - after);
  const through = after + entries.length;
  const ids = await identities(place, after, through);

  let used = 0;

  const rows = entries.map(({ position, entry }, index) => {
    if (position !== after + index + 1) {
      throw new Error("Nonconsecutive archive history");
    }

    const operation = operationOf(entry);
    const row = { position, entry: Buffer.from(entry).toString("base64") };

    if (operation.case === "accessEnded") {
      return row;
    }

    const id = ids[used++];

    if (id?.position !== position) {
      throw new Error("Missing or misplaced archive identity");
    }

    if (!Buffer.from(operation.value.digest).equals(id.digest)) {
      throw new Error("Archive identity mismatch");
    }

    return {
      ...row,
      madeAt: id.madeAt,
      random: Buffer.from(id.random).toString("base64"),
    };
  });

  if (used !== ids.length) {
    throw new Error("Extra archive identity");
  }

  const bytes = Buffer.from(
    JSON.stringify({ version: 1, canvas: place.canvas, history: place.history, after, rows }),
  );

  const key = hash(bytes);
  await store.put(key, bytes);
  const verified = await load(store, place, through, key);

  let checked = 0;

  for (const [index, row] of verified.entries.entries()) {
    const original = entries[index];

    if (row.position !== original?.position || !Buffer.from(row.entry).equals(original.entry)) {
      throw new Error("Archive reread differs from the journal");
    }

    if ("requestId" in row) {
      const operation = operationOf(original.entry);

      if (
        operation.case !== "accessEnded" ||
        !Buffer.from(row.requestId).equals(operation.value.requestId)
      ) {
        throw new Error("Archive request id differs from the journal");
      }

      continue;
    }

    const id = ids[checked++];

    if (
      row.position !== id?.position ||
      row.madeAt !== id.madeAt ||
      !Buffer.from(row.random).equals(id.random)
    ) {
      throw new Error("Archive reread differs from the journal");
    }
  }

  await checkHead(source, place, through);
  const publication = marker(place, through);
  await store.put(publication, Buffer.from(key));

  if (!Buffer.from(key).equals(await store.get(publication))) {
    throw new Error("Archive marker mismatch");
  }

  return through;
}

/** Replay a published prefix and the journal tail. A broken archive never falls back to SQLite. */
export async function archivedHistory(
  source: Reader,
  store: ArchiveStore,
  requested: SnapshotPlace,
  through: number,
  onMissing?: (cause: unknown) => Promise<void>,
): Promise<Reader> {
  requireRange(0, through);
  const place = { ...requested };
  const ranges: Array<{ after: number; end: number }> = [];

  for (let end = through; end > 0;) {
    const { after } = await readSegment(store, place, end);
    ranges.push({ after, end });
    end = after;
  }

  await checkHead(source, place, through);

  function checkPlace(from: SnapshotPlace) {
    if (from.history !== place.history || from.canvas !== place.canvas) {
      throw new Error("Wrong archive history");
    }
  }

  return {
    async listSnapshots(from) {
      checkPlace(from);
      const list = await checkHead(source, from, through);

      return { ...list, start: 1 };
    },
    readPart(from, name, number) {
      checkPlace(from);

      return source.readPart(from, name, number);
    },
    async read(from, after) {
      checkPlace(from);

      if (from.log !== "" || !Number.isSafeInteger(after) || after < 0) {
        throw new Error("Invalid archive read");
      }

      if (after >= through) {
        return source.read(from, after);
      }

      const range = ranges.find((item) => item.after <= after);

      if (!range) {
        throw new Error("Missing archive segment");
      }

      const segment = await readSegment(store, from, range.end).catch(async (cause: unknown) => {
        await onMissing?.(cause);
        throw cause;
      });

      const { head } = await checkHead(source, from, through);

      const entries = segment.entries
        .slice(after - segment.after)
        .map(({ position, entry }) => ({ position, entry }));

      return { tag: "entries", head, entries };
    },
  };
}
