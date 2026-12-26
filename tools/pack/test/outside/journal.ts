import type {
  Batch,
  ClaimingJournal,
  ClientIds,
  EditId,
  Elsewhere,
  Known,
  Owner,
  Place,
} from "@sanguine.build/journal";
import { withClientNames, withNames } from "@sanguine.build/journal/names";

type Log = { entries: Array<Uint8Array>; lastBatch: string; edits: Map<string, Known> };

type Canvas = {
  readonly history: string;
  fence: number;
  address: string;
  attempt: string;
  isForStop: boolean;
  isGivenBack: boolean;
  isFree: boolean;
  extendedAt: number;
  readonly logs: Map<string, Log>;
};

const lastsMs = 5000;
const goneMs = 2000;

const newLog = (): Log => ({ entries: [], lastBatch: "", edits: new Map() });

const keyOf = ({ madeAt, random }: EditId): string => `${madeAt} ${random.join()}`;

/** A journal in memory, as an app could write one for its own database. It forgets all at the end. */
export const openMemoryJournal = (): ClaimingJournal =>
  withNames(
    () => crypto.randomUUID(),
    (newHistory) => {
      const canvases = new Map<string, Canvas>();

      function take(id: string, address: string, attempt: string, isForStop: boolean) {
        const before = canvases.get(id);

        const canvas: Canvas = {
          ...{ history: before?.history ?? newHistory(), fence: (before?.fence ?? 0) + 1 },
          ...{
            address,
            attempt,
            isForStop,
            isGivenBack: false,
            isFree: false,
            extendedAt: Date.now(),
          },
          logs: before?.logs ?? new Map<string, Log>(),
        };

        canvases.set(id, canvas);

        return claimOf(canvas, before?.isFree ?? true);
      }

      const claimOf = ({ history, fence, logs }: Canvas, wasFree: boolean) => ({
        ...{ history, fence, head: logs.get("")?.entries.length ?? 0, earlier: [], wasFree },
      });

      const leftOf = ({ isGivenBack, extendedAt }: Canvas): number =>
        isGivenBack ? 0 : lastsMs - (Date.now() - extendedAt);

      function ownedBy({ canvas: id, history, fence }: Owner): Canvas | undefined {
        const canvas = canvases.get(id);

        return canvas?.history === history && canvas.fence === fence ? canvas : undefined;
      }

      function extendOne(owner: Owner): "held" | "lost" {
        const canvas = ownedBy(owner);

        if (canvas === undefined) {
          return "lost";
        }

        canvas.extendedAt = Date.now();

        return "held";
      }

      function look<Found>(from: Place, found: (log: Log) => Found): Found | Elsewhere {
        const canvas = canvases.get(from.canvas);

        if (canvas === undefined) {
          throw new Error(`nobody has claimed the canvas "${from.canvas}"`);
        }

        if (canvas.history !== from.history) {
          return { tag: "restored", history: canvas.history, earlier: [] };
        }

        return from.fence === undefined || from.fence === canvas.fence
          ? found(canvas.logs.get(from.log) ?? newLog())
          : { tag: "other_fence", fence: canvas.fence };
      }

      function commit(batch: Batch): Awaited<ReturnType<ClaimingJournal["commit"]>> {
        const canvas = ownedBy(batch);

        if (canvas === undefined) {
          return { tag: "fenced", fence: canvases.get(batch.canvas)?.fence ?? 0 };
        }

        const log = canvas.logs.get(batch.log) ?? newLog();
        const head = log.entries.length;

        if (log.lastBatch === batch.batchId) {
          return { tag: "stored", head };
        }

        if (head !== batch.expectedHead) {
          return { tag: "conflict", head };
        }

        const edits = batch.edits ?? [];
        const known = edits.map((edit) => log.edits.get(keyOf(edit)));

        if (known.some(Boolean) || new Set(edits.map(keyOf)).size < edits.length) {
          return { tag: "known", edits: known };
        }

        log.entries.push(...batch.entries);
        log.lastBatch = batch.batchId;

        for (const { position, digest, ...id } of edits) {
          log.edits.set(keyOf(id), { position, digest });
        }

        canvas.logs.set(batch.log, log);
        canvas.isForStop = false;
        canvas.extendedAt = Date.now();

        return { tag: "stored", head: log.entries.length };
      }

      return {
        commit: async (batch) => commit(batch),
        read: async (from, after) =>
          look(from, ({ entries }) => ({
            ...{ tag: "entries", head: entries.length },
            entries: entries
              .slice(after)
              .map((entry, index) => ({ position: after + index + 1, entry })),
          })),
        find: async (from, ids) =>
          look(from, ({ entries, edits }) => ({
            ...{ tag: "found", head: entries.length, start: 1 },
            edits: ids.map((id) => edits.get(keyOf(id))),
          })),
        renew: async (owner) => (ownedBy(owner) === undefined ? "lost" : "held"),
        claim: async (id, address, attempt, why) => {
          const canvas = canvases.get(id);

          if (canvas === undefined) {
            return { tag: "claimed", ...take(id, address, attempt, why?.tag === "stop") };
          }

          if (canvas.attempt === attempt) {
            canvas.extendedAt = Date.now();

            return canvas.isGivenBack
              ? { tag: "held", address: "", attempt: "", leftMs: 0 }
              : { tag: "claimed", ...claimOf(canvas, false) };
          }

          const isOwn = why?.tag === "again" && ownedBy(why.owner) !== undefined;
          const leftMs = leftOf(canvas);

          const isFree =
            leftMs <= 0 ||
            (!canvas.isForStop &&
              (why?.tag === "stop" ||
                (why?.tag === "no_owner_there" && leftMs <= lastsMs - goneMs)));

          return isOwn || isFree
            ? {
                tag: "claimed",
                ...take(id, address, attempt, why?.tag === "stop" || (isOwn && canvas.isForStop)),
              }
            : { tag: "held", address: canvas.address, attempt: canvas.attempt, leftMs };
        },
        extend: async (owners) => owners.map(extendOne),
        giveBack: async (owner, isFree) => {
          const canvas = ownedBy(owner);

          if (canvas !== undefined) {
            canvas.fence += 1;
            canvas.isForStop = false;
            canvas.isGivenBack = true;
            canvas.isFree = isFree;
          }
        },
      };
    },
  );

/** The client ids that the servers gave out, in memory too. */
export function newMemoryClients(): ClientIds {
  const owners = new Map<string, string>();

  return withClientNames({
    remember: async (canvas, client, ...owner) => {
      const key = JSON.stringify([canvas, client]);

      if (owners.has(key)) {
        throw new Error(`the canvas "${canvas}" already has the client id "${client}"`);
      }

      owners.set(key, JSON.stringify(owner));
    },
    knows: async (canvas, client, ...owner) =>
      owners.get(JSON.stringify([canvas, client])) === JSON.stringify(owner),
  });
}
