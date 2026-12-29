import { expect, onTestFinished, test, vi } from "vite-plus/test";
import {
  cannotTell,
  closedTabsOf,
  newDevice,
  newWires,
  notInLog,
  refused,
  sentOn,
  tellFound,
  welcome,
  type Store,
} from "../../packages/client/test/harness.ts";
import { drawingOn } from "./client.ts";

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';

async function reopen(count = 1, owner = "ann", history = "history") {
  const old = newWires();
  const store: Store = { records: new Map(), locks: new Set() };
  const opening = drawingOn({ ...old.tab, closedTabs: closedTabsOf(store) });
  const server = await old.line(0);
  server.tell(welcome(0, "O"));
  const before = await opening;
  server.cut();
  await vi.waitFor(() => expect(before.notice().status).toBe("Offline"));

  for (let i = 1; i <= count; i++) {
    void before.save(null, ink);
    await vi.waitFor(() => expect(old.device.kept?.edits).toHaveLength(i));
  }

  expect(sentOn(server)).toEqual([]);
  before.close();
  store.records.set("closed", old.device.kept ?? expect.fail("No device record"));

  const wires = newWires(newDevice(undefined, store));
  const removed = new Set<string>();

  const next = drawingOn(
    { ...wires.tab, closedTabs: closedTabsOf(store) },
    undefined,
    undefined,
    removed,
  );

  const room = await wires.line(0);
  room.tell(welcome(0, "A", history, owner));
  const drawing = await next;
  onTestFinished(() => drawing.close());

  if (owner === "ann") {
    await vi.waitFor(() => {
      expect(drawing.notice().status).toBe("Check unsaved edits");
      expect(room.said.filter(({ kind }) => kind.case === "question")).toHaveLength(count);
    });
  }

  return { drawing, room, store, removed };
}

test("a removal withdraws a pending recovery choice and its ink preview", async () => {
  const { drawing, room, removed } = await reopen();
  tellFound(room, notInLog);
  await vi.waitFor(() => expect(drawing.review()[0]?.canSend).toBe(true));
  const choice = drawing.review()[0] ?? expect.fail();
  const work = choice.edit.work;

  if (work.kind !== "changes") {
    expect.fail();
  }

  removed.add(work.changes[0]?.node ?? expect.fail());
  expect(drawing.review()[0]).toMatchObject({ canSend: false, ink: undefined });
  await expect(choice.decide("send", () => true)).rejects.toThrow("unavailable");
  expect(sentOn(room)).toEqual([]);
  await choice.decide("discard", () => true);
  expect(drawing.review()).toEqual([]);
});

test("two identical strokes need separate decisions; a refusal is never retried", async () => {
  const { drawing, room } = await reopen(2);
  expect(drawing.review().map((row) => row.canSend)).toEqual([false, false]);
  tellFound(room, notInLog, notInLog);
  await vi.waitFor(() => expect(drawing.review().map((row) => row.canSend)).toEqual([true, true]));
  const [first, second] = drawing.review();

  if (!first || !second) {
    expect.fail("Expected two closed-tab edits");
  }

  expect(first.edit.id).not.toBe(second.edit.id);
  expect(first).toMatchObject({ action: "Add stroke", ink, canSend: true });
  await first.decide("send", (message) => {
    expect(message).toContain(first.edit.next);
    expect(message).toContain("undo newer work");

    return false;
  });
  await first.decide("discard", () => false);
  expect(sentOn(room)).toEqual([]);
  expect(drawing.review()).toHaveLength(2);

  const sending = second.decide("send", () => true);
  await vi.waitFor(() => expect(sentOn(room)).toHaveLength(1));
  const sent = sentOn(room)[0] ?? expect.fail();
  expect(Buffer.from(sent.random).toString("hex")).toBe(second.edit.id);
  room.tell(refused(sent.number, "canvasFull"));
  await expect(sending).rejects.toThrow("full");
  const denied = drawing.review().find(({ edit }) => edit.id === second.edit.id) ?? expect.fail();
  expect(denied).toMatchObject({ canSend: false, edit: { status: "refused" }, ink });
  await expect(denied.decide("send", () => true)).rejects.toThrow("unavailable");
  await denied.decide("discard", () => true);
  expect(drawing.review().map(({ edit }) => edit.id)).toEqual([first.edit.id]);
  expect(sentOn(room)).toHaveLength(1);
});

test("a late unknown answer invalidates the old choice and cannot be resent", async () => {
  const { drawing, room } = await reopen();
  const stale = drawing.review()[0] ?? expect.fail();
  tellFound(room, cannotTell);
  await vi.waitFor(() => expect(drawing.review()[0]?.edit.code).toBe("unknown"));
  const unknown = drawing.review()[0] ?? expect.fail();
  expect(unknown.edit.canSendAgain).toBe(true);
  expect(unknown.canSend).toBe(false);
  await expect(stale.decide("send", () => true)).rejects.toThrow("changed");
  await expect(unknown.decide("send", () => true)).rejects.toThrow("unavailable");
  await unknown.decide("discard", () => false);
  expect(drawing.review()).toHaveLength(1);
  expect(sentOn(room)).toEqual([]);
});

test("a different person cannot see the edit; a restored history cannot send it", async () => {
  const other = await reopen(1, "bob");
  await vi.waitFor(() => expect(other.drawing.notice().status).toBe("Connected"));
  expect(other.drawing.review()).toEqual([]);
  expect(other.store.records.get("closed")?.person).toBe("ann");
  expect(sentOn(other.room)).toEqual([]);
  const { drawing, room } = await reopen(1, "ann", "restored");
  const row = drawing.review()[0] ?? expect.fail();
  expect(row).toMatchObject({ canSend: false, sameHistory: false });
  await expect(row.decide("send", () => true)).rejects.toThrow("unavailable");
  expect(sentOn(room)).toEqual([]);
});

test("losing the connection invalidates permission to send an open choice", async () => {
  const { drawing, room } = await reopen();
  const pending = drawing.review()[0] ?? expect.fail();
  expect(pending.canSend).toBe(false);
  await expect(pending.decide("send", () => true)).rejects.toThrow("unavailable");
  tellFound(room, notInLog);
  await vi.waitFor(() => expect(drawing.review()[0]?.canSend).toBe(true));
  const row = drawing.review()[0] ?? expect.fail();
  expect(row.canSend).toBe(true);
  room.cut();
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Offline"));
  const confirm = vi.fn(() => true);
  await expect(row.decide("send", confirm)).rejects.toThrow("changed");
  const offline = drawing.review()[0] ?? expect.fail();
  expect(offline.canSend).toBe(false);
  await expect(offline.decide("send", confirm)).rejects.toThrow("unavailable");
  expect(confirm).not.toHaveBeenCalled();
  expect(sentOn(room)).toEqual([]);
});
