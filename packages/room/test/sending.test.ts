import { setImmediate } from "node:timers/promises";

import { expect, test } from "vite-plus/test";
import { decodeServerMessage } from "@sanguine.build/proto/v1";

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

test("filter before splitting an older entry and batching the live tail", () => {
  const older = new Uint8Array(pieceBytes + 20).fill(81);
  const log = newLog(1);
  log.push([new Uint8Array([82, 82])]);

  const pieces = sharePieces(
    log,
    { ...noOlder, at: (position) => (position === 1 ? older : undefined) },
    () => true,
    keptPieceBytes,
    (raw) => new Uint8Array(raw.length - 1).fill(42),
  );

  const frames = [];

  for (let place = start; !pieces.isEnd(place);) {
    const piece = pieces.at(place) ?? expect.fail();
    const decoded = decodeServerMessage(piece.bytes);

    if (!decoded.ok) {
      expect.fail();
    }

    const { kind } = decoded.value;

    if (kind.case === "part") {
      expect(kind.value.bytes.every((byte) => byte === 42)).toBe(true);
      frames.push([
        kind.value.position,
        kind.value.offset,
        kind.value.size,
        kind.value.bytes.length,
      ]);
    } else if (kind.case === "entries") {
      expect(kind.value.entries).toEqual([new Uint8Array([42])]);
      frames.push([kind.value.after]);
    } else {
      expect.fail();
    }

    place = piece.next;
  }

  expect(frames).toEqual([
    [1, 0, pieceBytes + 19, pieceBytes],
    [1, pieceBytes, pieceBytes + 19, 19],
    [1],
  ]);
});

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
