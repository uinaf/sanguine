import { openOn } from "@sanguine.build/client/inside";
import type { Device, Kept } from "@sanguine.build/client";
import { decodeEdit, type Edit } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { newTab } from "../../testing/src/tab.ts";
import { open, readLog, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

type OldRecord = {
  readonly stored: {
    readonly person: string;
    readonly clientId: string;
    readonly historyId: string;
    readonly nextNumber: number;
    readonly id: string;
    readonly edits: ReadonlyArray<{
      readonly undoMeans?: number;
      readonly state: "open" | "sent" | "saved";
      readonly edit: string;
    }>;
    readonly unseen: ReadonlyArray<unknown>;
  };
  readonly steps: {
    readonly of: string;
    readonly states: ReadonlyArray<"open" | "sent" | "saved">;
  };
};

const oldHuman: OldRecord = {
  stored: {
    person: "ann",
    clientId: "A",
    historyId: "history",
    nextNumber: 2,
    id: "66c610c2-1460-4a46-a01d-573b333311de",
    edits: [
      {
        state: "open",
        edit: "CgFBEAEaIDbZ2mKkfSMkpYlPYV/Rgi/WjhsVjN93J1sjHld/VpoQImwKagogNDEwYjA1ODg3MTA1NWNkMzY4MmM0ZTg5NWU0Mjc3M2QSBHRhc2saCgoEd2VlaxICGAQaDwoFdGl0bGUSBiIETWluZRoNCgV3aWR0aBIEGIC0ARoNCgZoZWlnaHQSAxiAUCIDEgGAKgBCB2hpc3RvcnlIAVIQQS8xICAgICAgICAgICAgIA==",
      },
    ],
    unseen: [],
  },
  steps: { of: "66c610c2-1460-4a46-a01d-573b333311de", states: ["sent"] },
};

const oldStop: OldRecord = {
  stored: {
    person: "ann",
    clientId: "A",
    historyId: "history",
    nextNumber: 2,
    id: "81e37940-7f82-4715-9260-85957a2c2989",
    edits: [
      {
        state: "open",
        edit: "CgFBEAEaIA8vofXMkZ/dpy7V1M6ueBCiWek82NkOys3SSfI5aEUhMgYSBAgCEAI6B2hpc3RvcnlCB2hpc3RvcnlIAlIQQS8xICAgICAgICAgICAgIA==",
      },
    ],
    unseen: [],
  },
  steps: { of: "81e37940-7f82-4715-9260-85957a2c2989", states: ["sent"] },
};

const oldUndo: OldRecord = {
  stored: {
    person: "ann",
    clientId: "A",
    historyId: "history",
    nextNumber: 2,
    id: "3a01b1c8-175b-420a-9cb5-41a5ec0f13a7",
    edits: [
      {
        undoMeans: 1,
        state: "open",
        edit: "CgFBEAEaIOiQCiCTdMq5WbP8ZGkHVKNf7wJUkwKVuMkvb3KZeXfEMgQaAggCOgdoaXN0b3J5QgdoaXN0b3J5SAJSEEEvMSAgICAgICAgICAgICA=",
      },
    ],
    unseen: [],
  },
  steps: { of: "3a01b1c8-175b-420a-9cb5-41a5ec0f13a7", states: ["sent"] },
};

function editOf(bytes: string): Edit {
  const decoded = decodeEdit(new Uint8Array(Buffer.from(bytes, "base64")));

  if (!decoded.ok) {
    throw new Error(`an old edit cannot be read: ${decoded.refusal.reason}`);
  }

  return decoded.value;
}

function keptOf(record: OldRecord): Kept {
  const { stored, steps } = record;

  if (steps.of !== stored.id || steps.states.length !== stored.edits.length) {
    throw new Error("the old steps are not those of the old record");
  }

  return {
    person: stored.person,
    clientId: stored.clientId,
    historyId: stored.historyId,
    nextNumber: stored.nextNumber,
    edits: stored.edits.map(({ edit, undoMeans }, index) => ({
      edit: editOf(edit),
      state: steps.states[index] ?? "open",
      ...(undoMeans === undefined ? null : { undoMeans }),
    })),
    unseen: [],
  };
}

function deviceWith(kept: Kept) {
  const device: Device & { kept: Kept | undefined } = {
    kept,
    load: async () => device.kept,
    keep: async (next) => {
      device.kept = next;
    },
    startAnew: async () => {
      device.kept = undefined;
    },
  };

  return device;
}

const sameEdit = (one: Edit) => ({
  madeIn: one.madeIn,
  madeAt: one.madeAt,
  random: one.random,
  digest: one.digest,
  changes: one.changes,
  request: one.request,
  run: one.run,
  countsIn: one.countsIn,
});

async function openOld(record: OldRecord) {
  const { port, file, server } = await open({ canvases: [Weeks], people: [{ name: "ann" }] });
  const kept = keptOf(record);
  const old = kept.edits[0]?.edit ?? expect.fail("the fixture has no edit");
  const device = deviceWith(kept);

  const canvas = await openOn(Weeks, "weeks", {
    ...newTab(() => `http://localhost:${port}`, "weeks"),
    device,
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());
  await canvas.loaded;
  await sees(() => canvas.unsaved().length, 1);

  return { port, file, server, device, canvas, old };
}

test("an old device edit stays unknown on a new empty canvas and is saved once when sent again", async () => {
  const { file, server, device, canvas, old } = await openOld(oldHuman);
  const [unsaved] = canvas.unsaved();

  expect(unsaved).toMatchObject({
    status: "undecided",
    code: "unknown",
    canSendAgain: true,
    isOnDevice: true,
    work: { kind: "changes" },
  });
  expect(unsaved?.message).toContain("Nobody can tell any more");
  expect(unsaved?.next).toContain("twice");
  expect(canvas.list(Task), "nothing was saved by itself").toEqual([]);
  expect(device.kept?.edits).toEqual([]);
  expect(device.kept?.unseen).toHaveLength(1);
  expect(device.kept?.unseen[0]).toMatchObject({
    how: { state: "unknown" },
    historyId: "history",
  });
  expect(sameEdit(device.kept?.unseen[0]?.edit ?? old)).toEqual(sameEdit(old));

  const answer = await canvas.sendAgain(unsaved?.id ?? expect.fail("no unsaved edit"));

  expect(answer).toMatchObject({ status: "saved" });
  await sees(() => canvas.list(Task).map(({ title, week }) => [title, week]), [["Mine", 2]]);
  expect(canvas.unsaved()).toEqual([]);
  expect(device.kept).toMatchObject({ edits: [], unseen: [] });

  await server[Symbol.asyncDispose]();
  expect(readLog(file).filter((line) => line.endsWith(", edit"))).toHaveLength(1);
});

test("an old device edit can be dropped and never comes back", async () => {
  const { port, file, server, device, canvas } = await openOld(oldHuman);
  const [unsaved] = canvas.unsaved();

  await canvas.drop(unsaved?.id ?? expect.fail("no unsaved edit"));
  expect(canvas.unsaved()).toEqual([]);
  expect(canvas.list(Task)).toEqual([]);
  expect(device.kept).toMatchObject({ edits: [], unseen: [] });

  await canvas[Symbol.asyncDispose]();

  const again = await openOn(Weeks, "weeks", {
    ...newTab(() => `http://localhost:${port}`, "weeks"),
    device,
  });

  onTestFinished(() => again[Symbol.asyncDispose]());
  await again.loaded;
  expect(again.unsaved()).toEqual([]);
  expect(again.list(Task)).toEqual([]);
  await server[Symbol.asyncDispose]();
  expect(readLog(file)).toEqual([]);
});

test("an old device Stop stays unknown on a new empty canvas and can be dropped", async () => {
  const { file, server, device, canvas, old } = await openOld(oldStop);
  const [unsaved] = canvas.unsaved();

  expect(unsaved).toMatchObject({
    status: "undecided",
    code: "unknown",
    canSendAgain: false,
    isOnDevice: true,
    work: { kind: "stop", run: 2 },
  });
  expect(unsaved?.message).toContain("Nobody can tell any more");
  expect(unsaved?.next).toBe("Look at the runs that the canvas has now.");
  expect(canvas.runs()).toEqual([]);
  expect(device.kept?.edits).toEqual([]);
  expect(device.kept?.unseen).toHaveLength(1);
  expect(device.kept?.unseen[0]).toMatchObject({
    how: { state: "unknown" },
    historyId: "history",
  });
  expect(sameEdit(device.kept?.unseen[0]?.edit ?? old)).toEqual(sameEdit(old));

  expect(await canvas.sendAgain(unsaved?.id ?? expect.fail("no unsaved Stop"))).toMatchObject({
    status: "undecided",
    id: unsaved?.id,
    message: unsaved?.message,
    next: unsaved?.next,
  });
  await canvas.drop(unsaved?.id ?? expect.fail("no unsaved Stop"));
  expect(canvas.unsaved()).toEqual([]);
  expect(device.kept).toMatchObject({ edits: [], unseen: [] });

  await server[Symbol.asyncDispose]();
  expect(readLog(file)).toEqual([]);
});

test("an old device undo stays unknown on a new empty canvas and is never sent again", async () => {
  const { file, server, device, canvas, old } = await openOld(oldUndo);
  const [unsaved] = canvas.unsaved();

  expect(unsaved).toMatchObject({
    status: "undecided",
    code: "unknown",
    canSendAgain: false,
    isOnDevice: true,
    work: { kind: "undo", run: 2 },
  });
  expect(unsaved?.message).toContain("another version of the app");
  expect(unsaved?.next).toContain("drop it");
  expect(canvas.runs()).toEqual([]);
  expect(device.kept?.edits).toEqual([]);
  expect(device.kept?.unseen).toHaveLength(1);
  expect(device.kept?.unseen[0]).toMatchObject({
    undoMeans: 1,
    how: { state: "asked" },
    historyId: "history",
  });
  expect(sameEdit(device.kept?.unseen[0]?.edit ?? old)).toEqual(sameEdit(old));

  expect(await canvas.sendAgain(unsaved?.id ?? expect.fail("no unsaved undo"))).toMatchObject({
    status: "undecided",
    id: unsaved?.id,
    message: unsaved?.message,
    next: unsaved?.next,
  });
  await canvas.drop(unsaved?.id ?? expect.fail("no unsaved undo"));
  expect(canvas.unsaved()).toEqual([]);
  expect(device.kept).toMatchObject({ edits: [], unseen: [] });

  await server[Symbol.asyncDispose]();
  expect(readLog(file)).toEqual([]);
});
