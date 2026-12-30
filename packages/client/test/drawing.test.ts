import { ReconnectReason, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { bytesOf, created, entry, fieldSet, withEdit } from "../../core/test/words.ts";
import { asking, patience, unsaved } from "../src/budget.ts";
import { type DrawingOptions, openDrawing } from "../src/browser/browser.ts";
import { drawingOn } from "../src/drawing/open.ts";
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

async function openSigned() {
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
    { onChange: () => {}, presence: new URL("ws://localhost/presence") },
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
