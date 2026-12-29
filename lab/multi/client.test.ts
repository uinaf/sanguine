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

async function open() {
  const wires = newWires();
  const reads: Array<number> = [];
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });

  const opening = drawingOn({
    ...wires.tab,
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

          return core.step(bytes);
        },
      };
    },
  });

  const server = await wires.line(0);
  server.tell(welcome());
  const drawing = await opening;
  onTestFinished(() => drawing.close());
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Connected"));

  return { ...wires, server, drawing, reads };
}

test("peer strokes stay in drawing order without reading every object again", async () => {
  const { drawing, server, reads } = await open();
  const ids = ["f".repeat(32), "a".repeat(32)];
  reads.length = 0;

  for (const [i, id] of ids.entries()) {
    server.tell(entries(i, bytesOf(entry(`B${i + 1}/x`, "bob", [created(id, { ink }, "stroke")]))));
    await vi.waitFor(() => expect(drawing.notice().position).toBe(i + 1));
  }

  expect(drawing.marks().map((mark) => mark.id)).toEqual(ids.toReversed());
  expect(reads).toEqual([]);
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
    const { drawing, server, device, clock, line, problems } = await open();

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
