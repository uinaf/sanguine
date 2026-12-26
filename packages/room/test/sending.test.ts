import { setImmediate } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { pieceBytes, usualMemory } from "../src/budget.ts";
import { newLog } from "../src/log.ts";
import { type Place, sharePieces } from "../src/sending.ts";

const { keptPieceBytes } = usualMemory;
const start: Place = { position: 0, offset: 0 };
const noOlder = { at: () => undefined, forget: () => {} };

function logOf(entries: ReadonlyArray<Uint8Array>) {
  const log = newLog();

  log.push(entries);

  return log;
}

test("a piece is encoded once while somebody is behind, and forgotten after that", async () => {
  let isBehind = true;

  const pieces = sharePieces(logOf([new Uint8Array(100)]), noOlder, () => isBehind, keptPieceBytes);
  const first = pieces.at(start);

  pieces.tidy();
  await setImmediate();
  expect(pieces.at(start) === first, "while somebody is behind").toBe(true);
  isBehind = false;
  pieces.tidy();
  expect(pieces.at(start) === first, "in the same turn").toBe(true);
  await setImmediate();
  expect(pieces.at(start) === first, "when nobody is behind").toBe(false);
});

test("the room keeps the newest 8 MiB of pieces, and forgets the others", () => {
  const log = Array.from({ length: 5 }, () => new Uint8Array(keptPieceBytes / 4));
  const pieces = sharePieces(logOf(log), noOlder, () => true, keptPieceBytes);
  const seen: Array<{ place: Place; bytes: Uint8Array }> = [];

  for (let place = start; !pieces.isEnd(place);) {
    const piece = pieces.at(place);

    if (piece === undefined) {
      throw new Error("the log ends too early");
    }

    seen.push({ place, bytes: piece.bytes });
    place = piece.next;
  }

  const newestFirst = seen.toReversed();
  const known = newestFirst.findIndex(({ place, bytes }) => pieces.at(place)?.bytes !== bytes);
  const size = newestFirst[0]?.bytes.length ?? 0;

  expect(seen.length, "all pieces").toBe((5 * keptPieceBytes) / 4 / pieceBytes);
  expect(known, "the pieces that it still has").toBe(Math.floor(keptPieceBytes / size));
});
