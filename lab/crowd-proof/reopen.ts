import { decodeEntry } from "@sanguine.build/proto/v1";

import type { Evidence, Observation } from "./evidence.ts";

export type Findings = {
  gap: (why: string) => void;
  broken: (why: string) => void;
};

export const editId = (madeAt: number, random: string): string => `${madeAt}/${random}`;

export function reopen(capture: Evidence, { gap, broken }: Findings) {
  const { after, head, entries, index } = capture;

  const positions = new Map<
    number,
    { bytes: string; digest: string; client: string; number: number }
  >();

  const bytesSeen = new Set<string>();
  const byId = new Map<string, number>();
  const indexed = new Set<number>();
  const inRange = (position: number) => position > after && (head === null || position <= head);

  for (const { position, bytes } of entries) {
    if (!inRange(position)) {
      gap(`entry outside interval: ${position}`);
    }

    if (positions.has(position) || bytesSeen.has(bytes)) {
      broken(`repeated entry: ${position}`);
    }

    bytesSeen.add(bytes);
    const decoded = decodeEntry(Buffer.from(bytes, "hex"));
    const kind = decoded.ok ? decoded.value.kind : undefined;

    if (!kind || kind.case === "unknown" || kind.case === "accessEnded") {
      gap(`unreadable edit entry: ${position}`);
      continue;
    }

    const { clientId, number, digest } = kind.value;
    positions.set(position, {
      bytes,
      client: clientId,
      number,
      digest: Buffer.from(digest).toString("hex"),
    });
  }

  for (const { position, madeAt, random, digest } of index) {
    const key = editId(madeAt, random);

    if (byId.has(key)) {
      broken(`edit indexed twice: ${key}`);
    }

    if (indexed.has(position)) {
      broken(`two index rows at ${position}`);
    }

    if (!inRange(position)) {
      gap(`index outside interval: ${position}`);
    }

    const entry = positions.get(position);

    if (entry && entry.digest !== digest) {
      broken(`index and entry disagree at ${position}`);
    }

    byId.set(key, position);
    indexed.add(position);
  }

  const covers = (keys: Iterable<number>, size: number) =>
    head !== null && size === head - after && Array.from(keys).every(inRange);

  const wholeLog = covers(positions.keys(), positions.size);
  const complete = wholeLog && covers(indexed, indexed.size) && byId.size === indexed.size;

  if (!complete) {
    gap("incomplete reopened log or index");
  }

  const applied = new Map<string, Map<number, number>>();
  const latest = new Map<string, number>();

  function apply({ observer, position, bytes, seq }: Extract<Observation, { kind: "apply" }>) {
    const seen = applied.get(observer) ?? new Map<number, number>();

    if (seen.has(position)) {
      broken(`${observer} applied ${position} twice`);
    } else if (position <= (latest.get(observer) ?? after)) {
      broken(`${observer} applied ${position} out of order`);
    }

    latest.set(observer, position);
    seen.set(position, seq);
    applied.set(observer, seen);
    const row = positions.get(position);

    if (row && row.bytes !== bytes) {
      broken(`applied bytes differ at ${position}`);
    }

    if (!row && wholeLog && position > after) {
      broken(`applied entry lost at ${position}`);
    }
  }

  return { positions, byId, complete, apply, applied };
}
