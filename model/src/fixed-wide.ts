import { objectSize } from "./document.ts";
import { wideChangesCases } from "./fixed-changes.ts";
import { idLimit, lastNumber, maxCount, maxSize } from "./messages.ts";
import type { Change, Proposal } from "./messages.ts";
import type { InputOp, Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";

const groupLimit = 256;

const stored: InputOp = { tag: "stored", headOff: 0 };

const numbers = (from: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, at) => from + at);

const longId = (first: string): string => first.padEnd(idLimit, "-");

const editOf = (
  clientId: string,
  number: number,
  changes: ReadonlyArray<Change>,
  oldestOpenEdit = 1,
): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit,
  seenCountsTo: 0,
  edit: { clientId, number, digest: new Uint8Array(32).fill(1), changes, run: 0, seenIn: "" },
});

const decide = (proposals: ReadonlyArray<Proposal>): Op => ({ tag: "decide", proposals });

const inGroups = (proposals: ReadonlyArray<Proposal>, size: number): ReadonlyArray<Op> =>
  numbers(0, Math.ceil(proposals.length / size)).map((at) =>
    decide(proposals.slice(at * size, (at + 1) * size)),
  );

const clients = (count: number, number: number): ReadonlyArray<Op> =>
  inGroups(
    numbers(1, count).map((at) => editOf(longId(`c${at}`), number, [], number)),
    groupLimit,
  );

const fullObject = (objectId: string): Change => {
  const names = ["a", "b", "c", "d"];
  const empty = names.map((name) => ({ name, value: nothing }));
  const left = maxSize.canvasObject - objectSize({ id: objectId, type: "t", fields: empty });

  const fields = names.map((name, at) => {
    const value = "x".repeat(Math.floor((left + at) / names.length));

    return { name, value: valueOf({ case: "text", value }) };
  });

  return { kind: { case: "create", value: { objectId, type: "t", fields } }, seenUpTo: 0 };
};

const clientsBehindObjects: ReadonlyArray<Op> = [
  ...clients(7168, 1),
  decide(
    [3, 3, 3, 3, 1].map((count, at) =>
      editOf(
        "A",
        at + 1,
        numbers(1, count).map((each) => fullObject(`${at}${each}`)),
      ),
    ),
  ),
  stored,
];

const longLog = (count: number): ReadonlyArray<Op> => {
  const first = lastNumber - count + 1;

  return numbers(0, Math.ceil(count / maxCount.entries)).map((at): Op => {
    const done = at * maxCount.entries;

    return { tag: "log", first: first + done, count: Math.min(maxCount.entries, count - done) };
  });
};

const deletedIds = (edits: number): ReadonlyArray<Op> => {
  const proposals = numbers(1, edits).map((number) =>
    editOf(
      "A",
      number,
      numbers(0, 1000).flatMap((at): ReadonlyArray<Change> => {
        const objectId = longId(`${number * 1000 + at}`);

        return [
          { kind: { case: "create", value: { objectId, type: "t", fields: [] } }, seenUpTo: 0 },
          { kind: { case: "delete", value: { objectId } }, seenUpTo: 0 },
        ];
      }),
    ),
  );

  return inGroups(proposals, 32).flatMap((op) => [op, stored]);
};

/**
 * Views above 4 MiB, one for each kind of part. A core that counts less for this part puts too much
 * into one answer. They take minutes, so only the daily run has them.
 */
export const wideCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  ...wideChangesCases,
  "clients that do not fit into the answer with the last object": clientsBehindObjects,
  "the largest records of clients, more than one answer holds": clients(33_536, lastNumber),
  "the largest numbers of one client, more than one answer holds": longLog(83_331),
  "the longest deleted ids, more than one answer holds": deletedIds(64),
};
