import { expect, onTestFinished, test, vi } from "vite-plus/test";
import {
  answer,
  closedTabsOf,
  entries,
  newWires,
  refused,
  sentOn,
  welcome,
} from "../../packages/client/test/harness.ts";
import { bytesOf, created, entry, fieldSet, withEdit } from "../../packages/core/test/words.ts";
import { decodeCoreInput } from "../../packages/core/gen/core.ts";
import { drawingOn } from "./client.ts";

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';

async function open(removed = new Set<string>()) {
  const wires = newWires();
  const reads: Array<number> = [];
  const loaded: Array<number> = [];
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });

  const opening = drawingOn(
    {
      ...wires.tab,
      readerVersion: () => removed.size,
      closedTabs,
      async openCore() {
        const core = await wires.tab.openCore();

        return {
          ...core,
          step(bytes) {
            const input = decodeCoreInput(bytes);

            if (input.ok && input.value.kind.case === "read") {
              reads.push(input.value.kind.value.page);
            }

            const output = core.step(bytes);

            if (input.ok && input.value.kind.case === "load") {
              loaded.push(input.value.kind.value.after);
            }

            return output;
          },
        };
      },
    },
    undefined,
    undefined,
    removed,
  );

  const server = await wires.line(0);
  server.tell(welcome());
  const drawing = await opening;
  onTestFinished(() => drawing.close());
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Connected"));

  return { ...wires, server, drawing, reads, loaded };
}

test("peer strokes stay in drawing order without reading every object again", async () => {
  const { drawing, server, reads } = await open();
  const ids = ["👋", "\ue000", "f".repeat(32), "a".repeat(32)];
  reads.length = 0;

  for (const [i, id] of ids.entries()) {
    server.tell(entries(i, bytesOf(entry(`B${i + 1}/x`, "bob", [created(id, { ink }, "stroke")]))));
    await vi.waitFor(() => expect(drawing.notice().position).toBe(i + 1));
  }

  expect(drawing.marks().map((mark) => mark.id)).toEqual(ids.toReversed());
  expect(reads).toEqual([]);
  const saved = drawing.marks();
  server.cut();
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Offline"));
  expect(drawing.marks()).toBe(saved);
});

test("peer saves during a preview do not reread the whole drawing or confirm local ink", async () => {
  const { drawing, server, reads } = await open();
  const saving = drawing.save(null, ink);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  const edit = sentOn(server)[0] ?? expect.fail();
  const create = edit.changes[0]?.kind;

  if (create?.case !== "create") {
    expect.fail("Expected a stroke");
  }

  reads.length = 0;
  server.tell(entries(0, bytesOf(entry("B1/x", "bob", [created("peer", { ink }, "stroke")]))));
  await vi.waitFor(() => expect(drawing.notice().position).toBe(1));
  expect(
    drawing
      .marks()
      .map((mark) => mark.writer)
      .sort(),
  ).toEqual(["ann", "bob"]);
  expect([...drawing.confirmedMine()]).toEqual([]);
  expect(drawing.notice().status).toBe("Saving…");
  expect(reads).toEqual([]);
  const stored = entry("A1/x", "ann", [() => ({ kind: { case: "created", value: create.value } })]);
  server.tell(entries(1, bytesOf(withEdit(stored, { digest: edit.digest }))));
  await saving;
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Saved"));
  expect([...drawing.confirmedMine()]).toEqual([create.value.objectId]);
});

test("a pending stroke survives an interrupted reread after another stroke is removed", async () => {
  const removed = new Set<string>();
  const { drawing, server, device, clock, line, problems, loaded } = await open(removed);
  const id = "f".repeat(32);

  const peer = (value: string) =>
    bytesOf(entry("B1/x", "bob", [created(id, { ink: value }, "stroke")]));

  const replacement = (before: string, after: string) =>
    bytesOf(entry("B2/x", "bob", [fieldSet(id, "ink", after, before, "bob")]));

  server.tell(entries(0, peer(ink), replacement(ink, ink.replace("10 10", "11 11"))));
  await vi.waitFor(() => expect(drawing.notice().position).toBe(2));
  loaded.length = 0;
  server.cut();
  const own = ink.replace("red", "white");
  const saving = drawing.save(null, own);
  await vi.waitFor(() => expect(device.kept?.edits).toHaveLength(1));
  const original = device.kept?.edits[0]?.edit ?? expect.fail();
  removed.add(id);
  await expect(drawing.save(id, "")).rejects.toThrow("Stroke unavailable");
  expect(device.kept?.edits).toHaveLength(1);
  clock.pass(10_000);
  const interrupted = await line(2);
  expect(interrupted.said[0]?.kind).toMatchObject({ case: "hello", value: { position: 0 } });
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([own]);
  interrupted.tell(welcome(2));
  interrupted.tell(entries(0, peer("")));
  await vi.waitFor(() => expect(loaded).toEqual([0]));
  expect(sentOn(interrupted)).toEqual([original]);
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([own]);
  interrupted.cut();
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Offline"));
  clock.pass(10_000);
  const again = await line(3);
  expect(again.said[0]?.kind).toMatchObject({ case: "hello", value: { position: 1 } });
  again.tell(welcome(2));
  again.tell(entries(1, replacement("", "")));
  await vi.waitFor(() => expect(sentOn(again)).toHaveLength(1));
  const edit = sentOn(again)[0] ?? expect.fail();
  expect(edit).toEqual(original);
  const create = edit.changes[0]?.kind;

  if (create?.case !== "create") {
    expect.fail();
  }

  const stored = entry("A1/x", "ann", [() => ({ kind: { case: "created", value: create.value } })]);
  again.tell(entries(2, bytesOf(withEdit(stored, { digest: edit.digest }))));
  await saving;
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Saved"));
  expect(drawing.marks()).toEqual([{ id: create.value.objectId, writer: "ann", ink: own }]);
  expect(problems).toEqual([]);
});

test("the shared drawing refuses edits while it shows history", async () => {
  const { drawing } = await open();
  drawing.pauseDrawing();
  await expect(drawing.save(null, ink)).rejects.toThrow("Read-only replay");
  expect(drawing.marks()).toEqual([]);
  expect(drawing.notice().status).toBe("Connected");
});

test("going offline does not lift a known editing pause", async () => {
  const { drawing, server, device } = await open();
  server.tell({
    case: "rights",
    value: {
      canView: true,
      canComment: false,
      canSuggest: false,
      canEdit: false,
      canApprove: false,
      canExport: false,
      canAdmin: false,
    },
  });
  await vi.waitFor(() => expect(drawing.viewOnly()).toBe(true));
  expect(drawing.reportHistory()).toBeTruthy();
  expect(drawing.history()).toBeUndefined();
  server.cut();
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Offline"));
  expect(drawing.viewOnly()).toBe(true);
  expect(drawing.reportHistory()).toBeUndefined();
  await expect(drawing.save(null, ink)).rejects.toThrow("View only");
  expect(device.kept?.edits ?? []).toEqual([]);
  expect(drawing.marks()).toEqual([]);
});

test.each(["online", "offline"])(
  "pen up stays visible %s until the matching entry",
  async (mode) => {
    const { drawing, server, device, clock, line, problems, reads } = await open();
    reads.length = 0;

    if (mode === "offline") {
      server.cut();
    }

    const rendered: Array<Array<string>> = [];
    drawing.subscribe(() => rendered.push(drawing.marks().map((mark) => mark.ink)));
    const saving = drawing.save(null, ink);
    expect(drawing.marks()).toMatchObject([{ ink, writer: "ann" }]);
    let connection = server;

    if (mode === "offline") {
      await vi.waitFor(() => expect(device.kept?.edits).toHaveLength(1));
      expect(drawing.notice()).toMatchObject({
        status: "Offline",
        problem: "Changes waiting on this device.",
      });
      clock.pass(10_000);
      connection = await line(1);
      connection.tell(welcome());
    }

    await vi.waitFor(() => expect(sentOn(connection)).toHaveLength(1));
    const edit = sentOn(connection)[0] ?? expect.fail();
    const create = edit.changes[0]?.kind;

    if (create?.case !== "create") {
      expect.fail("Expected a stroke");
    }

    const mark = { id: create.value.objectId, ink, writer: "ann" };
    expect(drawing.marks()).toEqual([mark]);
    expect(drawing.notice().status).toBe("Saving…");
    expect(reads).toEqual([]);

    const stored = entry("A1/x", "ann", [
      () => ({ kind: { case: "created", value: create.value } }),
    ]);

    if (mode === "online") {
      connection.tell(answer(1, { case: "saved", value: { position: 1 } }));
      await saving;
      expect(drawing.notice().status).toBe("Saving…");
    }

    connection.tell(entries(0, bytesOf(withEdit(stored, { digest: edit.digest }))));
    await saving;
    await vi.waitFor(() => expect(drawing.notice().status).toBe("Saved"));
    expect(drawing.marks()).toEqual([mark]);
    expect(rendered.length).toBeGreaterThan(0);

    for (const frame of rendered) {
      expect(frame).toEqual([ink]);
    }

    if (mode === "offline") {
      const erasing = drawing.save(mark.id, "");
      expect(drawing.marks()).toEqual([{ ...mark, ink: "" }]);
      await vi.waitFor(() => expect(sentOn(connection)).toHaveLength(2));
      connection.tell(answer(2, { case: "saved", value: { position: 2 } }));
      await erasing;
      expect(drawing.notice()).toMatchObject({ status: "Saving…", position: 1 });
      const erase = sentOn(connection)[1] ?? expect.fail();
      const erased = entry("A2/x", "ann", [fieldSet(mark.id, "ink", "", ink, "ann")]);
      connection.tell(entries(1, bytesOf(withEdit(erased, { digest: erase.digest }))));
      await vi.waitFor(() =>
        expect(drawing.notice()).toMatchObject({ status: "Saved", position: 2 }),
      );
      expect(drawing.marks()).toEqual([{ ...mark, ink: "" }]);
    }

    expect(problems).toEqual([]);
  },
);

test("a refusal removes local ink and explains what happened", async () => {
  const { drawing, server } = await open();
  const saving = drawing.save(null, ink);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(drawing.marks()).toHaveLength(1);
  server.tell(refused(1, "canvasFull"));
  await saving;
  expect(drawing.marks()).toEqual([]);
  expect(drawing.notice().status).toBe("Check unsaved edits");
  expect(drawing.notice().problem).toContain("The canvas is full.");
});
