import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { bytesOf, created, entry, fieldSet, withEdit } from "../../core/test/words.ts";
import { drawingOn } from "../src/drawing/open.ts";
import {
  answer,
  closedTabsOf,
  entries,
  type Line,
  newWires,
  refused,
  sentOn,
  welcome,
} from "./harness.ts";

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';

async function openShared() {
  const wires = newWires();
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });
  const seen: Array<ReadonlyArray<string>> = [];

  const drawing = await drawingOn(
    { ...wires.tab, closedTabs },
    { onChange: () => seen.push(drawing.marks().map((mark) => mark.ink)) },
  );

  onTestFinished(() => drawing.close());

  const server = await wires.line(0);

  expect(drawing.state()).toMatchObject({ isSaved: false, canEdit: false, you: null });
  server.tell(welcome());
  await drawing.loaded;
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));

  return { ...wires, server, drawing, seen };
}

const peerStroke = (number: number, id: string) =>
  bytesOf(entry(`B${number}/x`, "bob", [created(id, { height: 64, ink, width: 64 }, "stroke")]));

async function sentCreate(line: Line) {
  await vi.waitFor(() => expect(sentOn(line)).toHaveLength(1));

  const edit = sentOn(line)[0] ?? expect.fail("no edit");
  const create = edit.changes[0]?.kind;

  if (create?.case !== "create") {
    expect.fail("expected a new stroke");
  }

  const { value } = create;
  const stored = entry("A1/x", "ann", [() => ({ kind: { case: "created", value } })]);

  return { id: value.objectId, bytes: bytesOf(withEdit(stored, { digest: edit.digest })) };
}

test("a room without presence keeps the same empty snapshot for subscribers", async () => {
  const { drawing } = await openShared();
  const peers = drawing.peers();

  expect(peers).toEqual([]);
  expect(drawing.peers()).toBe(peers);
});

test("a stroke shows at once and counts as saved only with its answer and its entry", async () => {
  const { drawing, server, seen, problems } = await openShared();

  seen.length = 0;

  const saving = drawing.save(null, ink);

  expect(drawing.marks()).toMatchObject([{ ink, writer: "ann" }]);

  const { id, bytes } = await sentCreate(server);

  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 1 });
  server.tell(answer(1, { case: "saved", value: { position: 1 } }));
  await saving;
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 0 });
  server.tell(entries(0, bytes));
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toEqual([{ id, ink, writer: "ann" }]);
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen.map((each) => each.join()))).toEqual(new Set([ink]));
  expect(problems).toEqual([]);
});

test("an offline stroke stays on the drawing and goes out once after the reconnect", async () => {
  const { drawing, server, clock, line, device } = await openShared();

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));

  const saving = drawing.save(null, ink);

  await vi.waitFor(() => expect(device.kept?.edits).toHaveLength(1));
  expect(drawing.marks()).toMatchObject([{ ink }]);
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 1, why: "offline" });
  clock.pass(10_000);

  const again = await line(1);

  again.tell(welcome());

  const { id, bytes } = await sentCreate(again);

  again.tell(entries(0, bytes));
  await saving;
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toEqual([{ id, ink, writer: "ann" }]);
});

test("a refused stroke leaves the drawing, rejects, and waits for the person", async () => {
  const { drawing, server } = await openShared();
  const saving = drawing.save(null, ink);

  saving.catch(() => {});
  await sentCreate(server);
  server.tell(refused(1, "canvasFull"));
  await expect(saving).rejects.toThrow("The canvas is full.");
  expect(drawing.marks()).toEqual([]);

  const [left] = drawing.unsaved();

  expect(drawing.state().isSaved).toBe(false);
  await drawing.drop(left?.id ?? expect.fail("nothing to drop"));
  expect(drawing.state().isSaved).toBe(true);
});

test("everybody has the same order, and a quiet drawing keeps its marks", async () => {
  const { drawing, server } = await openShared();

  server.tell(entries(0, peerStroke(1, "b"), peerStroke(2, "a")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));

  const marks = drawing.marks();

  expect(marks).toEqual([
    { id: "a", ink, writer: "bob" },
    { id: "b", ink, writer: "bob" },
  ]);
  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  expect(drawing.marks()).toBe(marks);
  expect(drawing.state()).toBe(drawing.state());
});

test("an erase shows at once, and a refused one gives back what the peer has now", async () => {
  const { drawing, server } = await openShared();

  server.tell(entries(0, peerStroke(1, "a")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));

  const erasing = drawing.save("a", "");
  const moved = ink.replace('"x":0', '"x":9');

  erasing.catch(() => {});
  expect(drawing.marks()).toEqual([{ id: "a", ink: "", writer: "ann" }]);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [fieldSet("a", "ink", moved, ink, "bob")]))));
  server.tell(refused(1, "canvasFull"));
  await expect(erasing).rejects.toThrow("The canvas is full.");
  expect(drawing.marks()).toEqual([{ id: "a", ink: moved, writer: "bob" }]);
  await expect(drawing.save("nowhere", "")).rejects.toThrow("no longer on the drawing");
});

test("somebody who can only look cannot draw, also offline", async () => {
  const { drawing, server, device } = await openShared();

  server.tell({
    case: "rights",
    value: {
      ...{ canView: true, canComment: false, canSuggest: false, canEdit: false },
      ...{ canApprove: false, canExport: false, canAdmin: false },
    },
  });
  await vi.waitFor(() => expect(drawing.state()).toMatchObject({ canEdit: false }));
  expect(drawing.state().why).toBe("view_only");
  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  await expect(drawing.save(null, ink)).rejects.toThrow("only look");
  expect(drawing.marks()).toEqual([]);
  expect(device.kept?.edits ?? []).toEqual([]);
});

test("a closed drawing takes nothing and ends what waits", async () => {
  const { drawing } = await openShared();
  const saving = drawing.save(null, ink);

  saving.catch(() => {});
  drawing.close();
  await expect(saving).rejects.toThrow("closed before the server answered");
  await expect(drawing.save(null, ink)).rejects.toThrow("The drawing is closed.");
});

test("the definition loads without a browser", async () => {
  const { Drawing, Stroke } = await import("../src/drawing.ts");

  expect("WebSocket" in globalThis && "document" in globalThis).toBe(false);
  expect([Drawing.name, Stroke.name]).toEqual(["drawing", "stroke"]);
});
