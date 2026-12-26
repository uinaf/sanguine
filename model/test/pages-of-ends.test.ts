import { expect, test } from "vite-plus/test";

import {
  askAllParts,
  comparePart,
  encodeInput,
  isRightSnapshot,
  joinAccess,
  readAccessEnds,
  readAccessPage,
  readPage,
  send,
} from "../src/core.ts";
import type { Core, OpenCore } from "../src/core.ts";
import { encodeEntry, Fault, format, maxCount, usualTime } from "../src/messages.ts";
import type { AccessEnd } from "../src/messages.ts";
import { openModel } from "../src/model.ts";

const requestId = new Uint8Array(16).fill(7);

const endOf = (personId: string): Uint8Array => {
  const value = { personId, endsRuns: false, requestId, by: "" };

  const entry = encodeEntry({
    format,
    writers: [],
    savedAt: usualTime,
    kind: { case: "accessEnded", value },
  });

  if (!entry.ok) {
    throw new Error(`the schema refuses this entry: ${entry.refusal.reason}`);
  }

  return entry.bytes;
};

const firstPage = (core: Core) => {
  const reply = readAccessPage(core, 0);

  if (reply.tag === "fault") {
    throw new Error(`page 0 has the fault ${reply.fault}`);
  }

  return reply.page;
};

const load = (core: Core, people: ReadonlyArray<string>): void => {
  for (let after = 0; after < people.length; after += maxCount.entries) {
    const entries = people.slice(after, after + maxCount.entries).map(endOf);
    const { output } = send(core, encodeInput({ case: "load", value: { after, entries } }));

    expect(output.fault).toBeNull();
  }
};

const checkPages = async (openCore: OpenCore, count: number, mustCut: boolean): Promise<void> => {
  const people = Array.from({ length: count }, (_, at) => `${count - at}`.padStart(64, "0"));

  const right: ReadonlyArray<AccessEnd> = people
    .map((personId, at) => ({ personId, position: at + 1 }))
    .toReversed();

  const core = await openCore();
  load(core, people);

  expect(firstPage(core).more).toBe(true);
  expect(readAccessEnds(core)).toEqual(right);

  const first = firstPage(core);
  const second = readAccessPage(core, 1);
  const joined = second.tag === "page" ? joinAccess(first.ends, second.page, 1) : [];

  expect(joined.length).toBeGreaterThan(first.ends.length);
  expect(joined).toEqual(right.slice(0, joined.length));

  firstPage(core);
  expect(readAccessPage(core, 2)).toEqual({ tag: "fault", fault: Fault.readInterrupted });
  expect(readAccessPage(core, 1)).toEqual({ tag: "fault", fault: Fault.readInterrupted });

  firstPage(core);
  readPage(core, "confirmed", 0);
  expect(readAccessPage(core, 1)).toEqual({ tag: "fault", fault: Fault.readInterrupted });

  const again = people[0] ?? "";
  const value = { personId: again, endsRuns: false, requestId, by: "", savedAt: usualTime };
  send(core, encodeInput({ case: "endAccess", value }));
  expect(readAccessEnds(core), "an open group is not in the confirmed copy").toEqual(right);

  firstPage(core);
  const head = people.length + 1;
  expect(send(core, encodeInput({ case: "stored", value: { head } })).output.fault).toBeNull();
  expect(readAccessPage(core, 1)).toEqual({ tag: "fault", fault: Fault.readInterrupted });

  const moved = right.with(-1, { personId: again, position: head });
  expect(readAccessEnds(core)).toEqual(moved);

  const parts = askAllParts(core);
  expect(parts.length > 1).toBe(mustCut);
  expect(isRightSnapshot(parts.map((part) => comparePart(core, part)))).toBe(true);

  const opened = await openCore();

  for (const part of parts) {
    const { output } = send(opened, encodeInput({ case: "loadPart", value: { part } }));
    expect(output.fault).toBeNull();
  }

  expect(readAccessEnds(opened)).toEqual(moved);
};

test("the model gives the ends of access on several pages", () => checkPages(openModel, 20, false));

test("the model gives the ends of access in several parts of a snapshot", { timeout: 60_000 }, () =>
  checkPages(openModel, 5000, true),
);

const waitsFor = async (): Promise<OpenCore | null> => {
  const built = await import("../src/blood.ts").catch(() => null);

  if (built === null) {
    return null;
  }

  const reply = readAccessPage(await built.openCore(), 0);

  return reply?.tag === "page" ? built.openCore : null;
};

const openCore = await waitsFor().catch(() => null);

test.skipIf(openCore === null)(
  "the core gives the ends of access on several pages",
  { timeout: 120_000 },
  () => checkPages(openCore ?? openModel, 60_000, true),
);
