import { defineCanvas } from "@sanguine.build/core/define";
import {
  ReconnectReason,
  RefusalReason,
  type Sender,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import {
  bytesOf,
  created,
  entry,
  entryOf,
  fieldSet,
  moved,
  withEdit,
} from "../../core/test/words.ts";
import { asking, patience, unsaved } from "../src/budget.ts";
import { type DrawingOptions, openDrawing } from "../src/browser/browser.ts";
import { Drawing, Stroke } from "../src/drawing.ts";
import { drawingOn } from "../src/drawing/open.ts";
import { type LiveCanvas, openOn, startRun } from "../src/inside.ts";
import { openPasses } from "../src/passes.ts";
import {
  answer,
  cannotTell,
  closedTabsOf,
  entries,
  type Line,
  newDevice,
  newWires,
  notInLog,
  refused,
  sentOn,
  type Store,
  tellFound,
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

test("putting a stroke on the device and confirming it leave the visible marks alone", async () => {
  const { drawing, server, written } = await openSlow();
  const saving = drawing.save(null, ink);
  const shown = drawing.marks();

  expect(shown).toMatchObject([{ writer: "ann", ink }]);
  written.resolve();

  const { bytes } = await sentCreate(server);
  const kept = drawing.marks();

  server.tell(answer(1, { case: "saved", value: { position: 1 } }));
  await saving;
  const answered = drawing.marks();

  server.tell(entries(0, bytes));
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(kept, "device").toBe(shown);
  expect(answered, "answer").toBe(shown);
  expect(drawing.marks(), "entry").toBe(shown);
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

test("an erased stroke stays erased between its answer and its entry", async () => {
  const { drawing, server, seen } = await openShared();

  server.tell(entries(0, peerStroke(1, "a")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));
  seen.length = 0;

  const erasing = drawing.save("a", "");

  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));

  const { digest } = sentOn(server)[0] ?? expect.fail("no edit");

  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await erasing;
  await settled();
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 0 });
  expect(drawing.marks()).toEqual([{ id: "a", ink: "", writer: "ann" }]);

  const stored = entry("A1/x", "ann", [fieldSet("a", "ink", "", ink, "bob")]);

  server.tell(entries(1, bytesOf(withEdit(stored, { digest }))));
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toEqual([{ id: "a", ink: "", writer: "ann" }]);
  expect(new Set(seen.map((each) => each.join()))).toEqual(new Set([""]));
});

const movedInk = ink.replace('"x":0', '"x":9');

async function openSlow() {
  const shared = await openShared();
  const written = Promise.withResolvers<void>();

  onTestFinished(() => written.resolve());
  shared.device.slow = written.promise;

  return { ...shared, written };
}

const inkOf = ({ changes }: ReturnType<typeof sentOn>[number]) =>
  changes.map(({ kind }) =>
    kind.case === "setField" ? [kind.value.objectId, kind.value.field.value.kind] : kind.case,
  );

test("a new stroke can be moved and erased before the device has it", async () => {
  const { drawing, server, device, seen, written } = await openSlow();
  const first = drawing.save(null, ink);
  const second = drawing.save(null, ink);
  const [kept, { id } = expect.fail("no second stroke")] = drawing.marks();

  seen.length = 0;

  const moving = drawing.save(id, movedInk);

  expect(drawing.marks()).toEqual([kept, { id, ink: movedInk, writer: "ann" }]);

  const erasing = drawing.save(id, "");

  expect(drawing.marks()).toEqual([kept, { id, ink: "", writer: "ann" }]);
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 4, keeping: 4 });
  await settled();
  expect(sentOn(server)).toEqual([]);
  written.resolve();
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(4));
  expect(sentOn(server).slice(2).map(inkOf)).toEqual([
    [[id, { case: "text", value: movedInk }]],
    [[id, { case: "text", value: "" }]],
  ]);
  expect(device.kept?.edits).toHaveLength(4);
  expect(drawing.state()).toMatchObject({ waiting: 4, keeping: 0 });

  for (const number of [1, 2, 3, 4]) {
    server.tell(answer(number, { case: "saved", value: { position: number } }));
  }

  await Promise.all([first, second, moving, erasing]);
  expect(drawing.marks()).toHaveLength(2);
  expect(drawing.marks()).toContainEqual(kept);
  expect(drawing.marks()).toContainEqual({ id, ink: "", writer: "ann" });
  expect(seen.slice(1).every((each) => each.toSorted().join() === ["", ink].join())).toBe(true);
});

test("waiting for a new stroke cannot queue unlimited ink across strokes", async () => {
  const { drawing, written } = await openSlow();
  const first = drawing.save(null, ink);
  const second = drawing.save(null, ink);
  const [a, b] = drawing.marks();

  if (!a || !b) {
    throw new Error("both strokes should be visible");
  }

  const moving = drawing.save(a.id, "é".repeat(unsaved.bytes / 2));
  const excess = drawing.save(b.id, movedInk);
  const stopped = Promise.allSettled([first, second, moving, excess]);

  expect(drawing.marks()[1]?.ink).toBe(ink);
  await expect(excess).rejects.toThrow("Too many changes");
  drawing.close();
  written.resolve();
  await stopped;
});

test("a change of a stroke that the device did not take is not sent", async () => {
  const { drawing, server, device, written } = await openSlow();
  const saving = drawing.save(null, ink);
  const [{ id } = expect.fail("no stroke")] = drawing.marks();
  const erasing = drawing.save(id, "");

  saving.catch(() => {});
  erasing.catch(() => {});
  await settled();
  written.reject(new Error("the device is full"));
  await expect(erasing).rejects.toThrow("The stroke was not saved");
  await expect(saving).rejects.toThrow();
  device.slow = undefined;
  await settled();
  expect(sentOn(server)).toEqual([]);
  expect(drawing.marks()).toEqual([]);
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 0, keeping: 0 });
  expect(drawing.unsaved()).toMatchObject([{ isOnDevice: false }]);
  await expect(drawing.save(id, "")).rejects.toThrow("no longer on the drawing");
});

test("closing ends a change of a stroke that the device does not have yet", async () => {
  const { drawing, server, written } = await openSlow();
  const saving = drawing.save(null, ink);
  const [{ id } = expect.fail("no stroke")] = drawing.marks();
  const erasing = drawing.save(id, "");

  saving.catch(() => {});
  erasing.catch(() => {});
  drawing.close();
  written.resolve();
  await expect(saving).rejects.toThrow("closed before the server answered");
  await expect(erasing).rejects.toThrow("closed");
  expect(sentOn(server)).toEqual([]);
});

test.each([true, false])("the last picture includes a write kept after close: %s", async (kept) => {
  const { drawing, device, server, seen, written } = await openSlow();
  const before = device.asked;
  const saving = drawing.save(null, ink);
  const shown = drawing.marks();

  saving.catch(() => {});
  expect(shown).toMatchObject([{ writer: "ann", ink }]);
  await vi.waitFor(() => expect(device.asked).toBeGreaterThan(before));
  drawing.close();
  seen.length = 0;

  if (kept) {
    written.resolve();
  } else {
    written.reject(new Error("the device is full"));
  }

  await expect(saving).rejects.toThrow();
  await settled();
  expect(device.kept?.edits ?? []).toHaveLength(kept ? 1 : 0);
  expect(drawing.marks()).toEqual(kept ? shown : []);
  expect(seen).toEqual([]);
  expect(sentOn(server)).toEqual([]);
});

const group = (ids: ReadonlyArray<string>, value = movedInk) =>
  ids.map((id) => ({ id, ink: value }));

const inks = (list: ReadonlyArray<{ readonly id: string; readonly ink: string }>) =>
  Object.fromEntries(list.map((mark) => [mark.id, mark.ink]));

test("a change of several strokes is one edit, and a refusal gives all of them back", async () => {
  const { drawing, server, seen } = await openShared();

  server.tell(entries(0, peerStroke(1, "a"), peerStroke(2, "b")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));
  seen.length = 0;

  const moving = drawing.saveAll(group(["a", "b"]));

  moving.catch(() => {});
  expect(inks(drawing.marks())).toEqual({ a: movedInk, b: movedInk });
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 1 });
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(sentOn(server).map(inkOf)).toEqual([
    [
      ["a", { case: "text", value: movedInk }],
      ["b", { case: "text", value: movedInk }],
    ],
  ]);
  server.tell(refused(1, "editTooLarge"));
  await expect(moving).rejects.toThrow("too large to be saved together");
  expect(inks(drawing.marks())).toEqual({ a: ink, b: ink });
  expect(new Set(seen.map((each) => each.join("|")))).toEqual(
    new Set([`${movedInk}|${movedInk}`, `${ink}|${ink}`]),
  );
  expect(drawing.unsaved()).toMatchObject([{ work: { changes: [{ node: "a" }, { node: "b" }] } }]);

  await expect(drawing.saveAll(group(["a", "nowhere"]))).rejects.toThrow("no longer on");
  expect(inks(drawing.marks())).toEqual({ a: ink, b: ink });
  await drawing.saveAll([]);
  await settled();
  expect(sentOn(server)).toHaveLength(1);
});

test("a group waits for its new stroke, and later changes of its other strokes wait behind it", async () => {
  const { drawing, server, device } = await openShared();

  server.tell(entries(0, peerStroke(1, "a"), peerStroke(2, "b")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));

  const written = Promise.withResolvers<void>();

  onTestFinished(() => written.resolve());
  device.slow = written.promise;

  const saving = drawing.save(null, ink);
  const { id } = drawing.marks().find((mark) => mark.writer === "ann") ?? expect.fail("no stroke");

  const all = [
    saving,
    drawing.saveAll(group(["a", id])),
    drawing.save("a", ""),
    drawing.save("b", ""),
  ];

  void Promise.allSettled(all);
  expect(inks(drawing.marks())).toEqual({ a: "", b: "", [id]: movedInk });
  expect(drawing.state()).toMatchObject({ waiting: 4, keeping: 4 });
  written.resolve();
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(4));
  expect(
    sentOn(server)
      .map(inkOf)
      .filter((each) => String(each).includes("a,")),
  ).toEqual([
    [
      ["a", { case: "text", value: movedInk }],
      [id, { case: "text", value: movedInk }],
    ],
    [["a", { case: "text", value: "" }]],
  ]);
});

async function openWaiting(peers: number) {
  const shared = await openShared();
  const ids = Array.from({ length: peers }, (_, at) => `p${at}`);

  const strokes = ids.map((id) => created(id, { height: 64, ink, width: 64 }, "stroke"));

  shared.server.tell(entries(0, bytesOf(entry("B1/x", "bob", strokes))));
  await vi.waitFor(() => expect(shared.drawing.marks()).toHaveLength(peers));

  const written = Promise.withResolvers<void>();

  onTestFinished(() => written.resolve());
  shared.device.slow = written.promise;

  const saving = shared.drawing.save(null, ink);

  saving.catch(() => {});

  const { id } =
    shared.drawing.marks().find(({ writer }) => writer === "ann") ?? expect.fail("no stroke");

  return { ...shared, written, ids, id };
}

test("each stroke of a waiting group counts, and a group above the limit is refused whole", async () => {
  const { drawing, server, written, ids, id } = await openWaiting(unsaved.edits);
  const before = drawing.marks();

  await expect(drawing.saveAll(group([id, ...ids], ""))).rejects.toThrow("Too many changes");
  expect(drawing.marks()).toEqual(before);
  expect(drawing.state()).toMatchObject({ waiting: 1, keeping: 1 });

  const erasing = drawing.saveAll(group([id, ...ids.slice(1)], ""));

  erasing.catch(() => {});
  expect(drawing.state()).toMatchObject({ waiting: 2, keeping: 2 });
  await expect(drawing.save(id, movedInk)).rejects.toThrow("Too many changes");
  await expect(drawing.saveAll(group([id, "p1"]))).rejects.toThrow("Too many changes");
  written.resolve();
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));
  expect(sentOn(server)[1]?.changes).toHaveLength(unsaved.edits);

  const [kept] = drawing.marks().filter((mark) => mark.ink !== "");

  expect(kept).toMatchObject({ id: "p0", ink });
});

test("the ink of all strokes in a waiting group counts together", async () => {
  const { drawing, ids, id } = await openWaiting(1);
  const before = drawing.marks();
  const half = "é".repeat(unsaved.bytes / 4);

  await expect(drawing.saveAll(group([id, ...ids], half))).rejects.toThrow("Too many changes");
  expect(drawing.marks()).toEqual(before);

  const moving = drawing.save(id, half);

  moving.catch(() => {});
  expect(drawing.state()).toMatchObject({ waiting: 2 });
});

test("a waiting group with a stroke that is unknown or there twice keeps nothing", async () => {
  const { drawing, server, written, ids, id } = await openWaiting(1);
  const before = drawing.marks();

  await expect(drawing.saveAll(group([id, ...ids, "nowhere"], ""))).rejects.toThrow("no longer on");
  await expect(drawing.saveAll(group([id, ...ids, id], ""))).rejects.toThrow("twice");
  await expect(drawing.saveAll(group([...ids, ...ids], ""))).rejects.toThrow("twice");
  expect(drawing.marks()).toEqual(before);
  expect(drawing.state()).toMatchObject({ waiting: 1, keeping: 1 });
  written.resolve();
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  await settled();
  expect(sentOn(server).map(inkOf)).toEqual([["create"]]);
});

test("when the new stroke of a group is not kept, nothing of the group is sent and later changes are", async () => {
  const { drawing, server, device } = await openShared();

  server.tell(entries(0, peerStroke(1, "a")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));

  const written = Promise.withResolvers<void>();

  device.slow = written.promise;

  const saving = drawing.save(null, ink);
  const { id } = drawing.marks().find((mark) => mark.writer === "ann") ?? expect.fail("no stroke");
  const moving = drawing.saveAll(group(["a", id]));
  const erasing = drawing.save("a", "");

  void Promise.allSettled([saving, moving, erasing]);
  await settled();
  device.slow = undefined;
  written.reject(new Error("the device is full"));
  await expect(moving).rejects.toThrow("none of these changes was saved");
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(sentOn(server).map(inkOf)).toEqual([[["a", { case: "text", value: "" }]]]);
  expect(inks(drawing.marks())).toEqual({ a: "" });
  expect(drawing.state()).toMatchObject({ waiting: 1 });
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

test("strokes made before an answer keep their stacking order on a fresh page too", async () => {
  const { drawing, server } = await openShared();
  const random = vi.spyOn(crypto, "getRandomValues");
  onTestFinished(() => random.mockRestore());

  for (const byte of [230, 10, 125]) {
    random.mockImplementationOnce((bytes) => {
      if (bytes) {
        new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).fill(byte);
      }

      return bytes;
    });
  }

  const waiting = Promise.allSettled(
    [ink, movedInk, ink].map((value) => drawing.save(null, value)),
  );

  const shown = drawing.marks();
  expect(shown.map(({ ink }) => ink)).toEqual([ink, movedInk, ink]);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(3));
  const edits = sentOn(server);
  expect(edits.map(({ madeAt }) => madeAt)).toEqual([0, 0, 0]);
  expect(drawing.marks(), "after the device writes").toEqual(shown);

  const log = edits.map(({ changes, digest, number }) => {
    const change = changes[0]?.kind;

    if (change?.case !== "create") {
      expect.fail("expected a stroke");
    }

    const stored = entry(`A${number}/x`, "ann", [
      () => ({ kind: { case: "created", value: change.value } }),
    ]);

    return bytesOf(withEdit(stored, { digest }));
  });

  for (const { number } of edits) {
    server.tell(answer(number, { case: "saved", value: { position: number } }));
  }

  server.tell(entries(0, ...log));
  expect((await waiting).map(({ status }) => status)).toEqual([
    "fulfilled",
    "fulfilled",
    "fulfilled",
  ]);
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toBe(shown);
  const other = await openShared();
  other.server.tell(entries(0, ...log));
  await vi.waitFor(() => expect(other.drawing.marks()).toHaveLength(3));
  expect(other.drawing.marks()).toEqual(shown);
});

test("a peer's order keys take precedence, then the ids in byte order", async () => {
  const { drawing, server } = await openShared();
  const fields = { height: 64, ink, width: 64 };
  const at = (id: string, order: string) => created(id, fields, "stroke", { order });

  const items = [
    at("b", "8100"),
    at("z", "81"),
    at("a", "8101"),
    at("𐀀", "80"),
    at("\ue000", "80"),
  ];

  server.tell(entries(0, bytesOf(entry("B1/x", "bob", items))));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(5));
  const before = drawing.marks();
  expect(before.map(({ id }) => id)).toEqual(["\ue000", "𐀀", "z", "b", "a"]);
  const move = moved("a", { order: "12" }, { order: "8101" }, "bob");
  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [move]))));
  await vi.waitFor(() => expect(drawing.marks()[0]?.id).toBe("a"));
  expect(before.at(-1)?.id).toBe("a");
  drawing.save(null, ink).catch(() => {});
  const { id } = await sentCreate(server);
  expect(drawing.marks().map((mark) => mark.id)).toEqual(["a", "\ue000", "𐀀", "z", "b", id]);
});

const strokeAt = (order: string) =>
  bytesOf(
    entry("B1/x", "bob", [created("z", { height: 64, ink, width: 64 }, "stroke", { order })]),
  );

const highStroke = strokeAt("92");

const keysOf = (server: Line) =>
  sentOn(server).flatMap(({ changes }) =>
    changes.flatMap(({ kind }) =>
      kind.case === "create" ? [Buffer.from(kind.value.place.order).toString("hex")] : [],
    ),
  );

function welcomeTo(you: Sender, ...where: Parameters<typeof welcome>): ServerMessageKind {
  const hello = welcome(...where);

  return hello.case === "welcome"
    ? { case: "welcome", value: { ...hello.value, you } }
    : expect.fail("expected a welcome");
}

async function beginRun(canvas: LiveCanvas<typeof Drawing>, server: Line) {
  const run = startRun(canvas, { name: "Draw" });
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  const { digest } = sentOn(server)[0] ?? expect.fail("no start");

  const first = entryOf("A1/x", "bot 2/ann", (asked) => ({
    case: "runStarted",
    value: { ...asked, name: "Draw", plannedObjects: 0, digest },
  }));

  server.tell(entries(1, bytesOf(first)));

  return (await run).canvas;
}

test.each([false, true])(
  "a canvas edit puts each stroke above the last, agent: %s",
  async (agent) => {
    const { tab, line } = newWires();
    const canvas = await openOn(Drawing, "drawing", tab);
    onTestFinished(() => canvas[Symbol.asyncDispose]());
    const server = await line(0);
    server.tell(welcomeTo(agent ? { id: "bot", agent: { personId: "ann" } } : { id: "ann" }, 1));
    server.tell(entries(0, highStroke));
    await canvas.loaded;

    const writer = agent ? await beginRun(canvas, server) : canvas;
    const stroke = Stroke.create({ ink });
    const first = writer.edit([stroke, Stroke.create({ ink: movedInk })]);
    const second = writer.edit(stroke);
    void Promise.allSettled([first, second]);
    await vi.waitFor(() => expect(sentOn(server)).toHaveLength(agent ? 3 : 2));
    expect(keysOf(server)).toEqual(["92000001", "92000002", "92000003"]);
  },
);

test("a stroke set aside before loading takes its place when first sent", async () => {
  const { tab, line } = newWires();
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });
  const drawing = await drawingOn({ ...tab, closedTabs }, { onChange: () => {} });
  onTestFinished(() => drawing.close());
  const server = await line(0);

  await expect(drawing.save(null, ink)).rejects.toThrow("has not loaded");
  await expect(drawing.save(null, movedInk)).rejects.toThrow("has not loaded");
  server.tell(welcome(1));
  server.tell(entries(0, highStroke));
  await drawing.loaded;
  expect(sentOn(server)).toEqual([]);

  const saving = Promise.allSettled(drawing.unsaved().map(({ id }) => drawing.sendAgain(id)));

  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));
  expect(keysOf(server)).toEqual(["92000001", "92000002"]);
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([ink, ink, movedInk]);
  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  server.tell(answer(2, { case: "saved", value: { position: 3 } }));
  expect((await saving).map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
});

test("an early stroke stays on the list until the first drawing has loaded", async () => {
  const { drawing, server, device, clock, line } = await reopen({
    records: new Map(),
    locks: new Set(),
  });

  await expect(drawing.save(null, movedInk)).rejects.toThrow("has not loaded");
  const held = drawing.unsaved();
  const id = held[0]?.id ?? expect.fail("nothing held");
  server.tell(welcome(1));
  await vi.waitFor(() => expect(drawing.state().why).toBe("loading"));

  const early = drawing.sendAgain(id);
  early.catch(() => {});
  expect(drawing.unsaved().map((change) => change.id)).toEqual([id]);
  await expect(early).rejects.toThrow("has not loaded");
  expect(device.kept?.edits).toEqual([]);
  expect(sentOn(server)).toEqual([]);

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  const offline = drawing.sendAgain(id);
  offline.catch(() => {});
  expect(drawing.unsaved()).toEqual(held);
  await expect(offline).rejects.toThrow("has not loaded");
  clock.pass(patience.longestPauseMs);
  const loading = await line(1);
  loading.tell(welcome(1));
  loading.tell(entries(0, highStroke));
  await drawing.loaded;
  expect(drawing.marks().map((mark) => mark.id)).toEqual(["z"]);
  expect(drawing.unsaved()).toEqual(held);

  loading.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  const retry = drawing.sendAgain(id);
  retry.catch(() => {});
  await vi.waitFor(() => expect(device.kept?.edits).toHaveLength(1));
  clock.pass(patience.longestPauseMs);
  const next = await line(2);
  next.tell(welcome(1));
  const { bytes } = await sentCreate(next);
  expect(keysOf(next)).toEqual(["92000001"]);
  next.tell(entries(1, bytes));
  await retry;
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([ink, movedInk]);
});

test("an early stroke takes its place in the restored drawing after it loads", async () => {
  const { tab, line, clock } = newWires();
  const canvas = await openOn(Drawing, "drawing", tab);
  onTestFinished(() => canvas[Symbol.asyncDispose]());
  const first = await line(0);
  const early = await canvas.edit(Stroke.create({ ink: movedInk }));
  expect(early).toMatchObject({ status: "refused", code: "unavailable" });
  const id = canvas.unsaved()[0]?.id ?? expect.fail("nothing held");
  first.tell(welcome());
  await canvas.loaded;
  first.cut();
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1, "C", "restored"));
  await vi.waitFor(() => expect(canvas.saveState().why).toBe("loading"));
  const again = canvas.sendAgain(id);
  expect(canvas.unsaved().map((change) => change.id)).toEqual([id]);
  expect(await again).toMatchObject({ status: "refused", code: "unavailable", id });
  next.tell(entries(0, highStroke));
  await vi.waitFor(() => expect(canvas.saveState().why).toBeNull());
  expect(sentOn(next)).toEqual([]);
  const saving = canvas.sendAgain(id);
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));
  next.tell(saved("C", 1, 2));
  expect((await saving).status).toBe("saved");
  expect(keysOf(next)).toEqual(["92000001"]);
});

test("a new stroke during the first load waits for the person, also after a disconnect", async () => {
  const { drawing, server, device, clock, line } = await reopen({
    records: new Map(),
    locks: new Set(),
  });

  server.tell(welcome(1));
  await vi.waitFor(() => expect(drawing.state().why).toBe("loading"));
  const early = drawing.save(null, movedInk);
  early.catch(() => {});
  await settled();
  expect(keysOf(server), "sent before the drawing arrived").toEqual([]);
  await vi.waitFor(() => expect(drawing.unsaved()).toMatchObject([{ code: "unavailable" }]));
  await expect(early).rejects.toThrow("has not loaded");
  expect(drawing.marks()).toEqual([]);

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  await expect(drawing.save(null, ink)).rejects.toThrow("has not loaded");
  const held = drawing.unsaved();
  expect(held).toMatchObject([
    { code: "unavailable", canSendAgain: true, isOnDevice: false },
    { code: "unavailable", canSendAgain: true, isOnDevice: false },
  ]);
  expect(device.kept?.edits ?? []).toEqual([]);

  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1));
  next.tell(entries(0, highStroke));
  await drawing.loaded;
  await settled();
  expect(sentOn(next), "nobody asked for them").toEqual([]);
  expect(drawing.unsaved()).toEqual(held);

  const sending = held.map(({ id }) => drawing.sendAgain(id));
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(2));
  expect(keysOf(next)).toEqual(["92000001", "92000002"]);
  next.tell(answer(1, { case: "saved", value: { position: 2 } }));
  next.tell(answer(2, { case: "saved", value: { position: 3 } }));
  await Promise.all(sending);
  expect(drawing.unsaved()).toEqual([]);

  next.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  drawing.save(null, ink).catch(() => {});
  await vi.waitFor(() => expect(drawing.state()).toMatchObject({ waiting: 1, keeping: 0 }));
  expect(drawing.unsaved()).toEqual([]);
});

async function openRestoring(you: Sender = { id: "ann" }) {
  const { tab, line, clock } = newWires();
  const canvas = await openOn(Drawing, "drawing", tab);
  onTestFinished(() => canvas[Symbol.asyncDispose]());
  const first = await line(0);
  first.tell(welcomeTo(you, 1));
  first.tell(entries(0, strokeAt("a0")));
  await canvas.loaded;

  const restore = async () => {
    first.cut();
    clock.pass(patience.longestPauseMs);
    const next = await line(1);
    next.tell(welcomeTo(you, 1, "C", "restored"));
    await vi.waitFor(() => expect(canvas.saveState().why).toBe("loading"));

    return next;
  };

  return { canvas, first, restore };
}

test("a mixed edit made while a restored drawing loads stays whole until the person sends it", async () => {
  const { canvas, restore } = await openRestoring();
  const next = await restore();
  const old = canvas.get(Stroke, canvas.list(Stroke)[0]?.id ?? expect.fail("no stroke"));

  const early = canvas.edit([
    Stroke.create({ ink: movedInk }),
    Stroke.update(old ?? expect.fail("no stroke"), { ink: "" }),
  ]);

  await settled();
  expect(keysOf(next), "sent with a key of the old history").toEqual([]);
  expect(await early).toMatchObject({ status: "refused", code: "unavailable" });
  const [held = expect.fail("nothing held")] = canvas.unsaved();
  expect(held).toMatchObject({
    ...{ canSendAgain: true, isOnDevice: false },
    work: {
      changes: [
        { kind: "create", fields: { ink: movedInk } },
        { kind: "update", node: "z", fields: { ink: "" } },
      ],
    },
  });

  next.tell(entries(0, highStroke));
  await vi.waitFor(() => expect(canvas.saveState().why).toBeNull());
  await settled();
  expect(sentOn(next), "nobody asked for it").toEqual([]);
  expect(canvas.unsaved()).toEqual([held]);

  const sending = canvas.sendAgain(held.id);
  await expect(canvas.sendAgain(held.id), "a second click").rejects.toThrow("no unsaved work");
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));
  expect(keysOf(next)).toEqual(["92000001"]);
  expect(sentOn(next).map(inkOf)).toEqual([["create", ["z", { case: "text", value: "" }]]]);
  expect(sentOn(next)[0]?.madeIn).toBe("restored");
  next.tell(saved("C", 1, 2));
  expect((await sending).status).toBe("saved");
});

test("an agent's stroke during a restore ends with its run and is not left to the person", async () => {
  const { canvas, first, restore } = await openRestoring({ id: "bot", agent: { personId: "ann" } });
  const agent = await beginRun(canvas, first);
  const next = await restore();

  expect(await agent.edit(Stroke.create({ ink }))).toMatchObject({
    ...{ status: "refused", code: "other", id: null },
    message: expect.stringContaining("run that has ended"),
  });
  expect(canvas.unsaved()).toEqual([]);
  next.tell(entries(0, highStroke));
  await vi.waitFor(() => expect(canvas.saveState().why).toBeNull());
  expect(sentOn(next)).toEqual([]);
});

test("a drawing loaded while the page opens keeps the first offline stroke on the device", async () => {
  const looked = Promise.withResolvers<void>();

  const store: Store = {
    records: new Map(),
    locks: new Set(),
    before: async (_name, step) => {
      if (step === "look") {
        await looked.promise;
      }
    },
  };

  const { tab, line, clock, device } = newWires(newDevice(undefined, store));
  const opening = drawingOn({ ...tab, closedTabs: closedTabsOf(store) }, { onChange: () => {} });
  onTestFinished(() => looked.resolve());
  const first = await line(0);
  first.tell(welcome(1));
  first.tell(entries(0, highStroke));
  first.tell({ case: "mark", value: { bytes: new Uint8Array(8) } });
  await vi.waitFor(() => expect(first.said.at(-1)?.kind.case).toBe("mark"));
  looked.resolve();

  const drawing = await opening;
  onTestFinished(() => drawing.close());
  await drawing.loaded;
  expect(drawing.marks().map(({ id }) => id)).toEqual(["z"]);
  first.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  const saving = drawing.save(null, movedInk);
  saving.catch(() => {});
  await vi.waitFor(() => expect(drawing.state().keeping).toBe(0));
  expect(drawing.unsaved(), "the drawing has already loaded").toEqual([]);
  expect(device.kept?.edits).toHaveLength(1);
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([ink, movedInk]);

  clock.pass(patience.longestPauseMs);
  const back = await line(1);
  back.tell(welcome(1));
  await vi.waitFor(() => expect(keysOf(back)).toEqual(["92000001"]));
  back.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await saving;
});

test("a page that has loaded its drawing takes strokes while it catches up", async () => {
  const { tab, line, clock } = newWires();
  const canvas = await openOn(Drawing, "drawing", tab);
  onTestFinished(() => canvas[Symbol.asyncDispose]());
  const first = await line(0);
  first.tell(welcome(1));
  first.tell(entries(0, highStroke));
  await canvas.loaded;
  first.cut();
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(2));
  await vi.waitFor(() => expect(canvas.saveState().why).toBe("loading"));
  void canvas.edit(Stroke.create({ ink }));
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));
  expect(keysOf(next)).toEqual(["92000001"]);
  expect(canvas.unsaved()).toEqual([]);
});

test("loading holds back no change of an old stroke, no setup and no other canvas", async () => {
  const { canvas, restore } = await openRestoring();
  const next = await restore();
  const [old = expect.fail("no stroke")] = canvas.list(Stroke);
  void canvas.edit(Stroke.update(old, { ink: "" }));
  void canvas.initialize(Stroke.create({ ink }));
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(2));
  expect(sentOn(next).map(({ madeAt }) => madeAt)).toEqual([0, 0]);
  expect(keysOf(next)).toEqual(["80"]);
  expect(canvas.unsaved()).toEqual([]);

  const { tab, line } = newWires();
  const other = await openOn(defineCanvas("drawing", { nodes: [Stroke] }), "drawing", tab);
  onTestFinished(() => other[Symbol.asyncDispose]());
  const server = await line(0);
  server.tell(welcome(1));
  await vi.waitFor(() => expect(other.saveState().why).toBe("loading"));
  void other.edit(Stroke.create({ ink }));
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(other.unsaved()).toEqual([]);
});

test("initial strokes and another canvas of the same name keep their original order keys", async () => {
  for (const model of [Drawing, defineCanvas("drawing", { nodes: [Stroke] })]) {
    const { tab, line } = newWires();
    const canvas = await openOn(model, model.name, tab);
    onTestFinished(() => canvas[Symbol.asyncDispose]());
    const server = await line(0);
    server.tell(welcome());
    await canvas.loaded;
    const strokes = [Stroke.create({ ink }), Stroke.create({ ink: movedInk })];
    const saving = model === Drawing ? canvas.initialize(strokes) : canvas.edit(strokes);
    await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
    expect(keysOf(server)).toEqual(["80", "80"]);
    server.tell(saved("A", 1, 1));
    expect((await saving).status).toBe("saved");
  }
});

async function earlyGroup(count: number, length: number) {
  const { tab, line } = newWires();
  const canvas = await openOn(Drawing, "drawing", tab);
  onTestFinished(() => canvas[Symbol.asyncDispose]());
  const server = await line(0);
  const stroke = Stroke.create({ ink: "a".repeat(length) });
  const early = await canvas.edit(Array.from({ length: count }, () => stroke));
  expect(early).toMatchObject({ status: "refused", code: "unavailable" });
  const [first] = canvas.unsaved();
  expect(first?.canSendAgain).toBe(true);
  const order = "ff".repeat(63);
  const top = created("z", { height: 64, ink, width: 64 }, "stroke", { order });
  server.tell(welcome(1));
  server.tell(entries(0, bytesOf(entry("B1/x", "bob", [top]))));
  await canvas.loaded;

  return { canvas, server, id: first?.id ?? expect.fail("nothing held") };
}

test("an early group that no longer fits one edit stays on the page", async () => {
  const { canvas, server, id } = await earlyGroup(16, 65_380);
  const result = await canvas.sendAgain(id);
  expect(result).toMatchObject({ status: "refused", code: "invalid", id });
  expect(canvas.unsaved()).toMatchObject([{ id, code: "invalid", canSendAgain: false }]);
  expect(sentOn(server)).toEqual([]);
});

test("longer order keys cannot overfill the device queue on the first send", async () => {
  const { canvas, server, id } = await earlyGroup(8, 65_340);
  const later = canvas.edit(Stroke.create({ ink }));
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  const result = canvas.sendAgain(id);
  expect(canvas.unsaved().map((item) => item.id)).toEqual([id]);
  expect(await result).toMatchObject({ status: "refused", code: "too_many_unsaved", id });
  expect(sentOn(server)).toHaveLength(1);
  server.tell(saved("A", 1, 2));
  expect((await later).status).toBe("saved");
  const retry = canvas.sendAgain(id);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));
  expect(sentOn(server)[1]?.changes).toHaveLength(8);
  server.tell(saved("A", 2, 3));
  expect((await retry).status).toBe("saved");
});

test("a restored drawing forgets old order keys and keeps the old snapshot intact", async () => {
  const { drawing, server, clock, line } = await openShared();
  server.tell(entries(0, highStroke));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));
  const before = drawing.marks();
  server.cut();
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1, "C", "restored"));
  next.tell(entries(0, peerStroke(1, "a")));
  await vi.waitFor(() => expect(drawing.marks().map(({ id }) => id)).toEqual(["a"]));
  await vi.waitFor(() => expect(drawing.state().why).toBeNull());
  expect(before.map(({ id }) => id)).toEqual(["z"]);
  drawing.save(null, movedInk).catch(() => {});
  await sentCreate(next);
  expect(keysOf(next)).toEqual(["80000001"]);
  expect(drawing.marks().at(-1)?.ink).toBe(movedInk);
});

test.each([
  ["8100ffff", "81010000", "81010001"],
  ["ff".repeat(63), `${"ff".repeat(63)}00`, `${"ff".repeat(63)}01`],
])("a carry in an order key keeps both new strokes above %s", async (order, first, second) => {
  const { drawing, server } = await openShared();
  const prior = created("z", { height: 64, ink, width: 64 }, "stroke", { order });
  server.tell(entries(0, bytesOf(entry("B1/x", "bob", [prior]))));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));

  void Promise.allSettled([drawing.save(null, ink), drawing.save(null, movedInk)]);
  const shown = drawing.marks();
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));

  const keys = sentOn(server).map(({ changes }) => {
    const change = changes[0]?.kind;

    return change?.case === "create"
      ? Buffer.from(change.value.place.order).toString("hex")
      : expect.fail("expected a stroke");
  });

  expect(keys).toEqual([first, second]);
  expect(drawing.marks()).toBe(shown);
});

test("the last possible order key needs an id tie only while it is in use", async () => {
  const { drawing, server } = await openShared();
  const order = "ff".repeat(64);
  const last = created("z", { height: 64, ink, width: 64 }, "stroke", { order });
  server.tell(entries(0, bytesOf(entry("B1/x", "bob", [last]))));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));
  const saving = drawing.save(null, ink);
  saving.catch(() => {});
  const { id } = await sentCreate(server);
  const change = sentOn(server)[0]?.changes[0]?.kind;

  expect(change?.case === "create" && change.value.place.order).toEqual(
    new Uint8Array(64).fill(255),
  );
  expect(drawing.marks().map((mark) => mark.id)).toEqual([id, "z"]);
  server.tell(refused(1, "canvasFull"));
  await expect(saving).rejects.toThrow("The canvas is full.");
  const move = moved("z", { order: "80" }, { order }, "bob");
  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [move])), peerStroke(3, "a")));
  await vi.waitFor(() => expect(drawing.marks().map((mark) => mark.id)).toEqual(["a", "z"]));
  drawing.save(null, movedInk).catch(() => {});
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));
  const next = sentOn(server)[1]?.changes[0]?.kind;
  expect(next?.case === "create" && next.value.place.order).not.toEqual(
    new Uint8Array(64).fill(255),
  );
  expect(drawing.marks().at(-1)?.ink).toBe(movedInk);
});

test("a batch can add marks before and after a changed one without touching an old snapshot", async () => {
  const { drawing, server } = await openShared();
  server.tell(entries(0, peerStroke(1, "d"), peerStroke(2, "b")));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));
  const original = drawing.marks();

  server.tell(
    entries(
      2,
      peerStroke(3, "c"),
      bytesOf(entry("B4/x", "bob", [fieldSet("b", "ink", movedInk, ink, "bob")])),
      peerStroke(5, "a"),
    ),
  );
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(4));
  expect(drawing.marks()).toEqual([
    { id: "a", ink, writer: "bob" },
    { id: "b", ink: movedInk, writer: "bob" },
    { id: "c", ink, writer: "bob" },
    { id: "d", ink, writer: "bob" },
  ]);
  expect(original).toEqual([
    { id: "b", ink, writer: "bob" },
    { id: "d", ink, writer: "bob" },
  ]);
  expect(drawing.marks()[3]).toBe(original[1]);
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

test("new strokes of a group go out as one edit, and a refusal takes all of them back", async () => {
  const { drawing, server } = await openShared();
  const { ids, saved } = drawing.addAll([ink, movedInk]);

  saved.catch(() => {});
  expect(new Set(ids).size).toBe(2);
  expect(drawing.marks()).toEqual([
    { id: ids[0], ink, writer: "ann" },
    { id: ids[1], ink: movedInk, writer: "ann" },
  ]);
  expect(drawing.state()).toMatchObject({ isSaved: false, waiting: 1 });
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));

  const sent = sentOn(server)[0]?.changes.map(({ kind }) =>
    kind.case === "create" ? kind.value.objectId : kind.case,
  );

  expect(sent).toEqual(ids);
  expect(keysOf(server)).toEqual(["80000001", "80000002"]);

  const moving = drawing.saveAll(group(ids, ""));

  moving.catch(() => {});
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(2));
  server.tell(refused(1, "canvasFull"));
  server.tell(refused(2, "objectMissing"));
  await expect(saved).rejects.toThrow("The canvas is full.");
  await expect(moving).rejects.toThrow();
  expect(drawing.marks()).toEqual([]);
  expect(drawing.unsaved()[0]).toMatchObject({
    canSendAgain: true,
    work: { changes: [{ kind: "create" }, { kind: "create" }] },
  });

  const again = drawing.sendAgain(drawing.unsaved()[0]?.id ?? expect.fail("nothing to send"));

  again.catch(() => {});
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));
  expect(new Set(drawing.marks().map(({ id }) => id))).toEqual(new Set(ids));
});

test("a group keeps its stacking order when the room sorts the marks by id", async () => {
  const { drawing, server } = await openShared();
  const order = "ff".repeat(64);
  const top = created("z", { height: 64, ink, width: 64 }, "stroke", { order });
  const first = bytesOf(entry("B1/x", "bob", [top]));

  server.tell(entries(0, first));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(1));
  const random = vi.spyOn(crypto, "getRandomValues");
  onTestFinished(() => random.mockRestore());

  for (const byte of [230, 10]) {
    random.mockImplementationOnce((bytes) => {
      if (bytes) {
        new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).fill(byte);
      }

      return bytes;
    });
  }

  const { ids, saved } = drawing.addAll([ink, movedInk]);
  saved.catch(() => {});
  expect(ids).toHaveLength(2);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(keysOf(server)).toEqual([order, order]);
  const copies = drawing.marks().filter((mark) => mark.writer === "ann");
  expect(copies.map((mark) => mark.ink)).toEqual([ink, movedInk]);
  expect([...ids].sort()).toEqual(ids);
  expect(copies.map((mark) => mark.id)).toEqual(ids);

  const edit = sentOn(server)[0] ?? expect.fail("no copies");

  const changes = edit.changes.map(({ kind }) => {
    if (kind.case !== "create") {
      expect.fail("expected a new stroke");
    }

    return () => ({ kind: { case: "created" as const, value: kind.value } });
  });

  const second = bytesOf(withEdit(entry("A1/x", "ann", changes), { digest: edit.digest }));
  const fresh = await openShared();
  fresh.server.tell(entries(0, first, second));
  await vi.waitFor(() => expect(fresh.drawing.marks()).toHaveLength(3));
  expect(fresh.drawing.marks()).toEqual(drawing.marks());
  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  server.tell(entries(1, second));
  await saved;
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toEqual(fresh.drawing.marks());
});

test("a change of new strokes waits for the device, and nothing is left when it keeps none", async () => {
  const { drawing, server, device, written } = await openSlow();
  const { ids, saved } = drawing.addAll([ink, ink]);
  const moving = drawing.saveAll(group(ids));

  void Promise.allSettled([saved, moving]);
  expect(inks(drawing.marks())).toEqual(Object.fromEntries(ids.map((id) => [id, movedInk])));
  expect(drawing.state()).toMatchObject({ waiting: 2, keeping: 2 });
  await settled();
  device.slow = undefined;
  written.reject(new Error("the device is full"));
  await expect(moving).rejects.toThrow("none of these changes was saved");
  await expect(saved).rejects.toThrow();
  expect(drawing.marks()).toEqual([]);
  expect(sentOn(server)).toEqual([]);
});

test("empty ink in a group of new strokes leaves nothing to send or retry", async () => {
  const { drawing, server, device } = await openShared();
  const before = drawing.marks();
  const { ids, saved } = drawing.addAll([ink, "", movedInk]);

  saved.catch(() => {});
  expect(ids).toEqual([]);
  expect(drawing.marks()).toBe(before);
  await expect(saved).rejects.toThrow("empty ink");
  await settled();
  expect(drawing.state().isSaved).toBe(true);
  expect(drawing.unsaved()).toEqual([]);
  expect(device.kept?.edits ?? []).toEqual([]);
  expect(sentOn(server)).toEqual([]);
});

test("a group of new strokes that does not fit, or comes too late, adds nothing", async () => {
  const { drawing, server } = await openShared();
  const first = drawing.save(null, ink);

  first.catch(() => {});

  const before = drawing.marks();
  const large = drawing.addAll([ink, "x".repeat(unsaved.bytes)]);

  await expect(large.saved).rejects.toThrow();
  expect(large.ids).toEqual([]);
  expect(drawing.marks()).toEqual(before);

  const none = drawing.addAll([]);

  await none.saved;
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  await settled();
  expect(sentOn(server)).toHaveLength(1);
  drawing.close();

  const late = drawing.addAll([ink]);

  expect(late.ids).toEqual([]);
  await expect(late.saved).rejects.toThrow("The drawing is closed.");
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
  await expect(drawing.addAll([ink, ink]).saved).rejects.toThrow("only look");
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

const onChange = () => {};

test("a drawing with its own address needs its own id", async () => {
  // @ts-expect-error a url without an id
  const shared: DrawingOptions = { url: "/rooms/one", onChange };

  await expect(openDrawing(shared)).rejects.toThrow("needs its own id");
  await expect(openDrawing({ url: "/rooms/one", id: " ", onChange })).rejects.toThrow("be empty");
  await expect(openDrawing({ id: "", onChange })).rejects.toThrow("be empty");
});

const rights = (canEdit: boolean) =>
  ({
    case: "rights",
    value: {
      ...{ canView: true, canComment: false, canSuggest: false, canEdit },
      ...{ canApprove: false, canExport: false, canAdmin: false },
    },
  }) as const;

const passFor = (name: string): string =>
  `h.${btoa(JSON.stringify({ iat: 1000, exp: 1600, name })).replaceAll("=", "")}.s`;

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  readonly readyState = 1;
  readonly bufferedAmount = 0;
  readonly sent: Array<string> = [];
  isClosed = false;
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.isClosed = true;
  }
}

async function openSigned(onChange = () => {}) {
  const sockets: Array<FakeSocket> = [];

  vi.stubGlobal(
    "WebSocket",
    class extends FakeSocket {
      constructor() {
        super();
        sockets.push(this);
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const wires = newWires();
  const calls: Array<PromiseWithResolvers<string | null>> = [];

  const passes = openPasses({
    ...{ clock: wires.clock, random: () => 1, report: () => {} },
    getPass: () => {
      const call = Promise.withResolvers<string | null>();

      calls.push(call);

      return call.promise;
    },
  });

  const drawing = await drawingOn(
    { ...wires.tab, passes, closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }) },
    { onChange, presence: new URL("ws://localhost/presence") },
  );

  onTestFinished(() => drawing.close());

  const call = async (count: number) => {
    await vi.waitFor(() => expect(calls).toHaveLength(count));

    return calls[count - 1] ?? expect.fail("no call");
  };

  expect(sockets, "before the server has said who this is").toEqual([]);
  (await call(1)).resolve(passFor("first"));

  const server = await wires.line(0);

  server.tell(welcome());
  server.tell(rights(true));
  await drawing.loaded;
  await vi.waitFor(() => expect(sockets).toHaveLength(1));

  const socket = sockets[0] ?? expect.fail("no presence");

  socket.dispatchEvent(
    new MessageEvent("message", {
      data: JSON.stringify({ joined: "11111111-1111-4111-8111-111111111111" }),
    }),
  );

  const draws = () => {
    drawing.showPresence({ at: { x: 1, y: 1 }, tool: "pen", color: "red", drawing: true });
  };

  draws();
  await vi.waitFor(() => expect(socket.sent).toHaveLength(1));

  return { ...wires, drawing, server, call, sockets, socket, draws };
}

test("a trail waits off screen until the last mark with its writer and tag is gone", async () => {
  const { server, drawing, socket } = await openSigned();
  const stroke = "33333333-3333-4333-8333-333333333333";
  const tagged = JSON.stringify({ ...JSON.parse(ink), stroke });
  const add = (id: string) => created(id, { height: 64, width: 64, ink: tagged }, "stroke");

  const paint = (writer: string) => {
    const tab = crypto.randomUUID();

    const packet = {
      ...{ connection: "11111111-1111-4111-8111-111111111111", tab, writer },
      ...{ sequence: 1, elapsed: 0 },
      sample: { at: [2, 3], stroke, color: "red", trail: [[2, 3]] },
    };

    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(packet) }));

    return drawing.peers().find((peer) => peer.tab === tab)?.trail;
  };

  server.tell(entries(0, bytesOf(entry("B1/x", "bob", [add("a"), add("b")]))));
  await vi.waitFor(() => expect(drawing.marks()).toHaveLength(2));
  expect(paint("bob")).toEqual([]);
  expect(paint("cat")).toEqual([{ x: 2, y: 3 }]);
  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [fieldSet("a", "ink", "", tagged, "bob")]))));
  await vi.waitFor(() => expect(drawing.marks()[0]?.ink).toBe(""));
  expect(paint("bob")).toEqual([]);
  server.tell(entries(2, bytesOf(entry("B3/x", "bob", [fieldSet("b", "ink", "", tagged, "bob")]))));
  await vi.waitFor(() => expect(drawing.marks()[1]?.ink).toBe(""));
  expect(paint("bob")).toEqual([{ x: 2, y: 3 }]);
});

test("a stroke made as soon as the drawing says it has loaded is taken", async () => {
  let draw: (() => void) | undefined;
  const { server, drawing, socket, sockets, clock, line } = await openSigned(() => draw?.());
  const stroke = "33333333-3333-4333-8333-333333333333";
  const tagged = JSON.stringify({ ...JSON.parse(ink), stroke });

  server.cut();
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1, "C", "restored"));
  await vi.waitFor(() => expect(drawing.state().why).toBe("loading"));

  expect(socket.isClosed).toBe(true);
  const current = sockets[1] ?? expect.fail("no cursor socket after the new welcome");
  const connection = crypto.randomUUID();
  current.dispatchEvent(
    new MessageEvent("message", { data: JSON.stringify({ joined: connection }) }),
  );

  const packet = {
    ...{ connection, tab: crypto.randomUUID() },
    ...{ writer: "bob", sequence: 1, elapsed: 0 },
    sample: { at: [2, 3], stroke, color: "red", trail: [[2, 3]] },
  };

  socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(packet) }));
  expect(drawing.peers(), "the closed socket cannot send a trail").toEqual([]);
  current.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(packet) }));
  expect(drawing.peers()[0]?.trail).toHaveLength(1);

  draw = () => {
    if (drawing.state().why === null) {
      draw = undefined;
      drawing.save(null, movedInk).catch(() => {});
    }
  };

  const fields = { height: 64, ink: tagged, width: 64 };
  const drawn = created("z", fields, "stroke", { order: "92" });
  next.tell(entries(0, bytesOf(entry("B1/x", "bob", [drawn]))));
  await vi.waitFor(() => expect(drawing.marks().at(-1)?.ink).toBe(movedInk));
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));
  expect(keysOf(next)).toEqual(["92000001"]);
  expect(drawing.unsaved()).toEqual([]);
});

test("a person who loses access after the load cannot draw, and nobody sees them", async () => {
  const { drawing, server, call, clock, sockets, socket, draws, device } = await openSigned();

  server.tell({ case: "passWanted", value: {} });
  (await call(2)).resolve(null);
  await vi.waitFor(() => expect(drawing.state().why).toBe("no_access"));
  expect(drawing.state().canEdit).toBe(false);
  expect(socket.isClosed).toBe(true);
  await expect(drawing.save(null, ink)).rejects.toThrow("no access");
  expect(drawing.marks()).toEqual([]);
  expect(device.kept?.edits ?? []).toEqual([]);
  draws();
  clock.pass(asking.longestPauseMs);
  await new Promise((resolve) => {
    setTimeout(resolve, 250);
  });
  expect(sockets).toHaveLength(1);
  expect(socket.sent).toHaveLength(1);
  expect(drawing.state().canEdit).toBe(false);
});

test("without a pass, strokes wait on the device and presence is closed until the next one", async () => {
  const { drawing, server, call, clock, line, sockets, socket } = await openSigned();

  server.tell({ case: "reconnect", value: { reason: ReconnectReason.passNeeded } });
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  server.cut();
  clock.pass(patience.longestPauseMs);
  (await call(2)).reject(new Error("the backend is away"));
  await vi.waitFor(() => expect(drawing.state().why).toBe("no_pass"));
  expect(drawing.state().canEdit).toBe(true);
  expect(socket.isClosed).toBe(true);
  void drawing.save(null, ink).catch(() => {});
  await vi.waitFor(() => expect(drawing.state().waiting).toBe(1));
  clock.pass(asking.longestPauseMs);
  (await call(3)).resolve(passFor("second"));

  const again = await line(1);

  again.tell(welcome());
  again.tell(rights(true));
  await vi.waitFor(() => expect(sentOn(again)).toHaveLength(1));
  await vi.waitFor(() => expect(sockets).toHaveLength(2));
});

test("a returning page waits for its welcome before opening a cursor socket", async () => {
  const { drawing, server, clock, line, socket, sockets, draws } = await openSigned();

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  expect(socket.isClosed, "the old cursor stays out of the way of the drawing").toBe(true);
  expect(drawing.state().canEdit).toBe(true);
  draws();
  clock.pass(patience.longestPauseMs);
  const back = await line(1);
  expect(sockets).toHaveLength(1);
  back.tell(welcome());
  back.tell(rights(true));
  await vi.waitFor(() => expect(sockets).toHaveLength(2));
  expect(sockets[1]?.isClosed).toBe(false);
});

test("a page waiting outside a full room gives up its cursor until it gets back in", async () => {
  const { drawing, server, clock, line, socket, sockets } = await openSigned();

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  clock.pass(patience.longestPauseMs);
  const back = await line(1);
  back.tell({ case: "reconnect", value: { reason: ReconnectReason.full } });
  await vi.waitFor(() => expect(drawing.state().why).toBe("too_many_people"));
  expect(socket.isClosed).toBe(true);
  expect(drawing.state().canEdit).toBe(true);

  void drawing.save(null, ink).catch(() => {});
  await vi.waitFor(() => expect(drawing.state()).toMatchObject({ waiting: 1, keeping: 0 }));
  clock.pass(patience.longestPauseMs);
  const next = await line(2);
  expect(sockets).toHaveLength(1);
  next.tell(welcome());
  next.tell(rights(true));
  await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));
  await vi.waitFor(() => expect(sockets).toHaveLength(2));
  expect(sockets[1]?.isClosed).toBe(false);
});

test("a person who may only look from now on takes the own preview back", async () => {
  const { drawing, server, socket, draws } = await openSigned();

  server.tell(rights(false));
  await vi.waitFor(() => expect(drawing.state().canEdit).toBe(false));
  await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
  expect(JSON.parse(socket.sent[1] ?? "")).toMatchObject({ sample: null });
  draws();
  await new Promise((resolve) => {
    setTimeout(resolve, 250);
  });
  expect(socket.sent).toHaveLength(2);
  expect(socket.isClosed).toBe(false);
});

let tabs = 0;

async function reopen(store: Store) {
  const wires = newWires(newDevice(undefined, store, `tab ${(tabs += 1)}`));

  const drawing = await drawingOn(
    { ...wires.tab, closedTabs: closedTabsOf(store) },
    { onChange: () => {} },
  );

  onTestFinished(() => drawing.close());

  return { ...wires, drawing, server: await wires.line(0) };
}

async function leaveStroke(how: "offline" | "sent" | "refused") {
  const store: Store = { records: new Map(), locks: new Set() };
  const { drawing, server, device } = await reopen(store);

  server.tell(welcome());
  await drawing.loaded;

  if (how === "offline") {
    server.cut();
    await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  }

  const saving = drawing.save(null, ink);

  saving.catch(() => {});

  if (how === "offline") {
    await vi.waitFor(() => expect(device.kept?.edits).toHaveLength(1));
  } else {
    await sentCreate(server);
  }

  if (how === "refused") {
    server.tell(refused(1, "canvasFull"));
    await expect(saving).rejects.toThrow("The canvas is full.");
    await vi.waitFor(() => expect(device.kept?.unseen).toHaveLength(1));
  }

  const { edit } = device.kept?.edits[0] ?? device.kept?.unseen[0] ?? expect.fail("nothing left");

  drawing.close();
  await expect(saving).rejects.toThrow();
  store.locks.clear();

  return { store, edit };
}

const saved = (clientId: string, editNumber: number, position: number) =>
  ({
    case: "answer",
    value: { clientId, editNumber, outcome: { case: "saved", value: { position } } },
  }) as const;

const settled = async () => {
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
};

test("a stroke that was never sent waits after a reload until the person sends it", async () => {
  const { store, edit } = await leaveStroke("offline");
  const { drawing, server } = await reopen(store);

  expect(drawing.state()).toMatchObject({ isSaved: false, canEdit: false });
  server.tell(welcome(0, "B"));
  await vi.waitFor(() => expect(drawing.unsaved()).toHaveLength(1));

  const [{ id } = expect.fail("nothing unsaved")] = drawing.unsaved();

  expect(drawing.unsaved()).toMatchObject([{ code: "never_sent", canSendAgain: false }]);
  await expect(drawing.sendAgain(id)).rejects.toThrow("Checking whether this edit was saved.");
  await vi.waitFor(() => tellFound(server, notInLog));
  await vi.waitFor(() => expect(drawing.unsaved()).toMatchObject([{ canSendAgain: true }]));
  await settled();
  expect(sentOn(server), "nobody asked for it").toEqual([]);
  expect(drawing.state().isSaved).toBe(false);

  const sending = drawing.sendAgain(id);

  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(sentOn(server)).toEqual([{ ...edit, clientId: "B", number: 1 }]);
  server.tell(saved("B", 1, 1));
  await sending;
  expect(drawing.unsaved()).toEqual([]);
  expect(drawing.marks()).toMatchObject([{ ink, writer: "ann" }]);
});

test("an edit already on a device keeps its key when the next page sees higher strokes", async () => {
  const { store, edit } = await leaveStroke("offline");
  const { drawing, server } = await reopen(store);
  server.tell(welcome(1, "C"));
  server.tell(entries(0, highStroke));
  await drawing.loaded;
  await vi.waitFor(() => tellFound(server, notInLog));
  await vi.waitFor(() => expect(drawing.unsaved()[0]?.canSendAgain).toBe(true));
  const sending = drawing.sendAgain(drawing.unsaved()[0]?.id ?? expect.fail("nothing to send"));
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  server.tell(saved("C", 1, 2));
  await sending;
  expect(sentOn(server)).toEqual([{ ...edit, clientId: "C", number: 1 }]);
  expect(drawing.marks().map((mark) => mark.writer)).toEqual(["ann", "bob"]);
});

test("a refused stroke stays refused after a reload, until the person sends or drops it", async () => {
  const { store } = await leaveStroke("refused");
  const first = await reopen(store);

  first.server.tell(welcome(0, "B"));
  await vi.waitFor(() =>
    expect(first.drawing.unsaved()).toMatchObject([
      { status: "refused", code: "canvas_full", canSendAgain: true, isOnDevice: true },
    ]),
  );

  const [{ id } = expect.fail("nothing unsaved")] = first.drawing.unsaved();

  await settled();
  expect(sentOn(first.server)).toEqual([]);
  expect(first.drawing.marks()).toEqual([]);
  first.server.tell(rights(false));
  await vi.waitFor(() => expect(first.drawing.state().canEdit).toBe(false));
  await expect(first.drawing.sendAgain(id)).rejects.toThrow("only look");
  expect(first.drawing.unsaved()).toHaveLength(1);
  first.server.tell(rights(true));
  await vi.waitFor(() => expect(first.drawing.state().canEdit).toBe(true));
  first.drawing.sendAgain(id).catch(() => {});
  await vi.waitFor(() => expect(sentOn(first.server)).toHaveLength(1));
  first.server.tell({
    case: "answer",
    value: {
      ...{ clientId: "B", editNumber: 1 },
      outcome: { case: "refused", value: { reason: RefusalReason.canvasFull } },
    },
  });
  await vi.waitFor(() => expect(first.drawing.unsaved()).toMatchObject([{ status: "refused" }]));

  const [again = expect.fail("nothing unsaved")] = first.drawing.unsaved();

  await first.drawing.drop(again.id);
  expect(first.drawing.unsaved()).toEqual([]);
  first.drawing.close();
  store.locks.clear();

  const last = await reopen(store);

  last.server.tell(welcome(0, "C"));
  await vi.waitFor(() => expect(last.drawing.state().isSaved).toBe(true));
  expect(last.drawing.unsaved()).toEqual([]);
  expect(sentOn(last.server)).toEqual([]);
});

test("a stroke of unknown outcome is never sent again without the person", async () => {
  const { store, edit } = await leaveStroke("sent");
  const { drawing, server, line } = await reopen(store);

  server.tell(welcome(0, "B", "restored"));

  const left = await line(1);

  left.tell(welcome(0, "A", "restored"));
  await vi.waitFor(() => tellFound(left, cannotTell));
  await vi.waitFor(() =>
    expect(drawing.unsaved()).toMatchObject([{ status: "undecided", code: "unknown" }]),
  );
  await settled();
  expect([...sentOn(server), ...sentOn(left)]).toEqual([]);
  expect(drawing.state().isSaved).toBe(false);

  const [{ id } = expect.fail("nothing unsaved")] = drawing.unsaved();
  const sending = drawing.sendAgain(id);

  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(sentOn(server)[0]?.random, "a new edit, as the text says").not.toEqual(edit.random);
  server.tell(saved("B", 1, 1));
  await sending;
  expect(drawing.unsaved()).toEqual([]);
});

test("an offline stroke counts as keeping from the call on, until the device has it", async () => {
  const { drawing, server, device, seen } = await openShared();
  const written = Promise.withResolvers<void>();

  onTestFinished(() => written.resolve());
  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  device.slow = written.promise;
  drawing.save(null, ink).catch(() => {});

  const before = drawing.state();

  expect(before).toMatchObject({ keeping: 1, waiting: 1, isSaved: false, why: "offline" });
  await settled();
  expect(drawing.state()).toBe(before);
  expect(device.kept?.edits ?? []).toEqual([]);

  const heard = seen.length;

  written.resolve();
  await vi.waitFor(() => expect(drawing.state().keeping).toBe(0));
  expect(drawing.state()).toEqual({ ...before, keeping: 0 });
  expect(device.kept?.edits).toHaveLength(1);
  expect(seen.length).toBeGreaterThan(heard);
});

test("a stroke that the device did not take is not keeping, and says that a reload loses it", async () => {
  const { drawing, device } = await openShared();

  device.isFull = true;
  await expect(drawing.save(null, ink)).rejects.toThrow();
  expect(drawing.state()).toMatchObject({ keeping: 0, isSaved: false });
  expect(drawing.unsaved()).toMatchObject([{ isOnDevice: false }]);
});
