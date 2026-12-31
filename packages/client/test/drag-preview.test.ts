import { setImmediate } from "node:timers/promises";
import type { Field, ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { bytesOf, created, entry, fieldSet } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import { drags as limits } from "../src/drawing/limits.ts";
import { drawingOn } from "../src/drawing/open.ts";
import {
  closedTabsOf,
  entries,
  type Line,
  newWires,
  notInLog,
  refused,
  sentOn,
  tellFound,
  welcome,
} from "./harness.ts";

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';
const moved = ink.replace('"x":0', '"x":12');
const farther = ink.replace('"x":0', '"x":27');
const by = { x: -12.5, y: 3.75 };
const group = ["one", "two"];

const whole = (name: string, value: number): Field => ({
  name,
  value: { kind: { case: "whole", value } },
});

const first = [whole("dx", -800), whole("dy", 240)];
const other = [whole("dx", 0), whole("dy", 64)];

const place = (objectId: string, fields: ReadonlyArray<Field>, nextEdit = 1) => ({
  objectId,
  fields,
  nextEdit,
});

const together = (
  [one = "", ...rest]: ReadonlyArray<string>,
  fields: ReadonlyArray<Field>,
  next = 1,
) => ({
  ...place(one, fields, next),
  more: { objectIds: rest },
});

function peer(
  clientId: string,
  id: string,
  fields: ReadonlyArray<Field>,
  next = 1,
): ServerMessageKind {
  const sender = { id: "bob" };

  return { case: "drag", value: { sender, clientId, drag: place(id, fields, next) } };
}

const sent = (line: Line) =>
  line.said.flatMap(({ kind }) => (kind.case === "drag" ? [kind.value] : []));

async function open(ids: ReadonlyArray<string> = group) {
  const wires = newWires();
  const socket = { waiting: 0 };
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });
  const seen: Array<[string | undefined, number | undefined]> = [];

  const drawing = await drawingOn(
    {
      ...wires.tab,
      closedTabs,
      connect: (listener) => ({
        ...wires.tab.connect(listener),
        get bufferedAmount() {
          return socket.waiting;
        },
      }),
    },
    {
      onChange: () => {
        seen.push([drawing.marks()[0]?.ink, drawing.drags().get("one")?.x]);
      },
    },
  );

  onTestFinished(() => drawing.close());

  const server = await wires.line(0);
  const strokes = ids.map((id) => created(id, { height: 64, width: 64, ink }, "stroke"));

  const hello = welcome(1);
  expect.assert(hello.case === "welcome");
  server.tell({ case: "welcome", value: { ...hello.value, groupDrags: {} } });
  server.tell(entries(0, bytesOf(entry("B1/x", "bob", strokes))));
  await drawing.loaded;
  await vi.waitFor(() => expect(drawing.state().isSaved).toBe(true));
  expect(drawing.marks()).toHaveLength(ids.length);

  return { ...wires, server, drawing, seen, socket };
}

test("a drag shows its first place at once and the newest one each round without saving", async () => {
  const { drawing, server, clock, device } = await open();
  const kept = device.kept;
  const marks = drawing.marks();

  drawing.showDrag(group, by);
  drawing.showDrag(group, { x: 44, y: 44 });
  drawing.showDrag(group, { x: 0, y: 1 });
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first)]));
  clock.pass(59);
  await setImmediate();
  expect(sent(server)).toHaveLength(1);
  clock.pass(1);
  await vi.waitFor(() => expect(sent(server).slice(1)).toEqual([together(group, other)]));
  drawing.showDrag(group, { x: 77, y: 77 });
  drawing.showDrag(group, null);
  await vi.waitFor(() => expect(sent(server).slice(2)).toEqual([together(group, [])]));
  clock.pass(200);
  await setImmediate();
  expect(sent(server)).toHaveLength(3);
  expect(sentOn(server)).toEqual([]);
  expect(drawing.marks()).toBe(marks);
  expect(device.kept).toBe(kept);
  expect(drawing.state().isSaved).toBe(true);
  expect(drawing.unsaved()).toEqual([]);
});

test("a full socket skips places but always sends the end of the drag", async () => {
  const { drawing, server, clock, socket } = await open();

  socket.waiting = 8191;
  drawing.showDrag(group, by);
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first)]));
  socket.waiting = 8192;
  drawing.showDrag(group, { x: 7, y: 7 });
  clock.pass(60);
  await setImmediate();
  expect(sent(server)).toHaveLength(1);
  socket.waiting = 0;
  drawing.showDrag(group, { x: 0, y: 1 });
  clock.pass(60);
  await vi.waitFor(() => expect(sent(server).slice(1)).toEqual([together(group, other)]));
  socket.waiting = 8192;
  drawing.showDrag(group, null);
  await vi.waitFor(() => expect(sent(server).slice(2)).toEqual([together(group, [])]));
});

test("a selection fits an entire round or shows only the drop", async () => {
  const ids = Array.from({ length: 33 }, (_, i) => `stroke${i}`);
  const { drawing, server } = await open(ids);
  const fits = ids.slice(0, 32);

  drawing.showDrag(ids, by);
  drawing.showDrag(ids, null);
  drawing.showDrag(fits, by);
  await vi.waitFor(() => expect(sent(server)).toEqual([together(fits, first)]));
  drawing.showDrag(ids, by);
  await vi.waitFor(() => expect(sent(server).slice(1)).toEqual([together(fits, [])]));
  const saving = drawing.saveAll(ids.map((id) => ({ id, ink: moved })));
  drawing.showDrag(ids, null);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  expect(sentOn(server)[0]?.changes).toHaveLength(33);
  expect(sent(server)).toHaveLength(2);
  server.tell(refused(1, "objectMissing"));
  await expect(saving).rejects.toThrow();
});

test("the end of a drag waits behind the edit even while the device is slow", async () => {
  const { drawing, server, device } = await open();
  const write = Promise.withResolvers<void>();
  onTestFinished(() => write.resolve());
  drawing.showDrag(group, by);
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first)]));
  device.slow = write.promise;

  const saving = drawing.saveAll(group.map((id) => ({ id, ink: moved })));
  drawing.showDrag(group, null);
  await vi.waitFor(() => expect(drawing.state().keeping).toBe(1));
  expect(sent(server)).toHaveLength(1);
  expect(sentOn(server)).toEqual([]);
  write.resolve();
  await vi.waitFor(() => expect(sent(server)).toHaveLength(2));
  expect(server.said.slice(-2).map(({ kind }) => kind.case)).toEqual(["edit", "drag"]);
  expect(sent(server).slice(1)).toEqual([together(group, [], 2)]);
  expect(sentOn(server)[0]?.changes).toHaveLength(2);
  server.tell(refused(1, "objectMissing"));
  await expect(saving).rejects.toThrow();
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([ink, ink]);
});

test.each([false, true])(
  "a slow write does not queue old gestures for the room to play back, already visible: %s",
  async (visible) => {
    const { drawing, server, device } = await open();

    if (visible) {
      drawing.showDrag(["one"], by);
      await vi.waitFor(() => expect(sent(server)).toEqual([place("one", first)]));
    }

    const write = Promise.withResolvers<void>();
    onTestFinished(() => write.resolve());
    device.slow = write.promise;
    const saving = drawing.save("two", moved).catch((error: unknown) => error);

    await vi.waitFor(() => expect(drawing.state().keeping).toBe(1));

    if (visible) {
      drawing.showDrag(["one"], null);
    }

    for (let i = 1; i <= 100; i++) {
      drawing.showDrag(group, { x: i, y: i });
      drawing.showDrag(group, null);
    }

    drawing.showDrag(["two"], { x: 0, y: 1 });
    write.resolve();
    await vi.waitFor(() => expect(sent(server).at(-1)).toEqual(place("two", other, 2)));
    const before = visible ? [place("one", first), place("one", [])] : [];
    expect(sent(server).length).toBe(before.length + 1);
    expect(sent(server)).toEqual([...before, place("two", other, 2)]);
    expect(sentOn(server)).toHaveLength(1);
    server.tell(refused(1, "objectMissing"));
    expect(await saving).toBeInstanceOf(Error);
  },
);

test("a drop waiting behind 64 edits ends only the drag of the mark that it changes", async () => {
  const { drawing, server, device } = await open();
  const filling = Promise.allSettled(Array.from({ length: 64 }, () => drawing.save("two", moved)));
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(64));

  drawing.showDrag(group, by);
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first, 65)]));
  const dropping = drawing.save("one", farther).catch((error: unknown) => error);
  drawing.showDrag(group, null);
  await vi.waitFor(() => expect(sent(server)).toHaveLength(3));
  expect(device.kept?.edits.at(-1)).toMatchObject({ state: "open", edit: { number: 65 } });
  expect(sentOn(server)).toHaveLength(64);
  expect(sent(server).slice(1)).toEqual([place("one", [], 66), place("two", [], 65)]);

  server.tell(refused(1, "objectMissing"));
  await vi.waitFor(() => expect(sentOn(server).at(-1)?.number).toBe(65));
  server.tell(refused(65, "objectMissing"));
  expect(await dropping).toBeInstanceOf(Error);
  drawing.close();
  await filling;
});

test("a failed device write ends the drag without announcing a drop that cannot arrive", async () => {
  const { drawing, server, device } = await open();

  drawing.showDrag(["one"], by);
  await vi.waitFor(() => expect(sent(server)).toHaveLength(1));
  device.isFull = true;

  const saving = drawing.save("one", moved);
  drawing.showDrag(["one"], null);
  await expect(saving).rejects.toThrow();
  await vi.waitFor(() => expect(sent(server)[1]).toEqual(place("one", [])));
  expect(sentOn(server)).toEqual([]);
});

test("only the entry of this drag ends it, even when a peer rewrites the same ink", async () => {
  const { drawing, server, seen } = await open();
  const marks = drawing.marks();

  server.tell(peer("B", "one", first, 3));
  server.tell(peer("B", "two", other, 3));
  await vi.waitFor(() => expect(drawing.drags().size).toBe(2));
  const start = drawing.drags();
  expect(start.get("one")).toEqual(by);
  expect(drawing.marks()).toBe(marks);
  expect(drawing.state().isSaved).toBe(true);

  const old = entry("B2/x", "bob", [fieldSet("one", "ink", moved, ink, "bob")]);
  const another = entry("C3/x", "bob", [fieldSet("one", "ink", farther, moved, "bob")]);

  server.tell(entries(1, bytesOf(old), bytesOf(another)));
  await vi.waitFor(() => expect(drawing.marks()[0]?.ink).toBe(farther));
  expect(drawing.drags()).toBe(start);
  const drop = entry("B3/x", "bob", [fieldSet("one", "ink", farther, farther, "bob")]);

  seen.length = 0;
  server.tell(entries(3, bytesOf(drop)));
  await vi.waitFor(() => expect(drawing.drags().has("one")).toBe(false));
  expect(drawing.drags().get("two")).toEqual({ x: 0, y: 1 });
  expect(start.get("one")).toEqual(by);
  expect(seen).toContainEqual([farther, undefined]);
});

test("a drop replaces the preview and the underlying ink together", async () => {
  const { drawing, server, seen } = await open();

  server.tell(peer("B", "one", first, 2));
  await vi.waitFor(() => expect(drawing.drags().get("one")).toEqual(by));
  seen.length = 0;
  const drop = entry("B2/x", "bob", [fieldSet("one", "ink", moved, ink, "bob")]);

  server.tell(entries(1, bytesOf(drop)));
  await vi.waitFor(() => expect(drawing.marks()[0]?.ink).toBe(moved));
  expect(seen).toContainEqual([moved, undefined]);
  expect(seen).not.toContainEqual([ink, undefined]);
  expect(seen).not.toContainEqual([moved, by.x]);
});

test("two drags by the same person stay separate and a missed round clears them all", async () => {
  const { drawing, server } = await open();

  server.tell(peer("B", "one", first));
  server.tell(peer("C", "one", other));
  await vi.waitFor(() => expect(drawing.drags().get("one")).toEqual({ x: 0, y: 1 }));
  server.tell(peer("C", "one", []));
  await vi.waitFor(() => expect(drawing.drags().get("one")).toEqual(by));
  server.tell(peer("C", "one", other));
  server.tell(peer("B", "two", first));
  await vi.waitFor(() => expect(drawing.drags().size).toBe(2));
  server.tell({ case: "dragsOver", value: {} });
  await vi.waitFor(() => expect(drawing.drags().size).toBe(0));
});

test("a reconnect forgets both the drags that this page saw and the ones it was sending", async () => {
  const { drawing, server, line, clock } = await open();

  drawing.showDrag(["one"], by);
  drawing.showDrag(["one"], { x: 44, y: 44 });
  server.tell(peer("B", "two", first));
  await vi.waitFor(() => expect(drawing.drags().size).toBe(1));
  server.cut();
  await vi.waitFor(() => expect(drawing.drags().size).toBe(0));
  expect(drawing.state().why).toBe("offline");
  drawing.showDrag(["one"], by);
  clock.pass(patience.longestPauseMs);
  const again = await line(1);
  again.tell(welcome(1));
  await vi.waitFor(() => expect(drawing.state().why).toBeNull());
  expect(drawing.state().isSaved).toBe(true);
  clock.pass(200);
  drawing.showDrag(["two"], by);
  await vi.waitFor(() => expect(sent(again)).toEqual([place("two", first)]));
  expect(sent(server)).toEqual([place("one", first)]);
});

test("after reconnecting to an older room the page sends only single drags and the final edit", async () => {
  const { drawing, server, line, clock } = await open();
  drawing.showDrag(group, by);
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first)]));
  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  clock.pass(patience.longestPauseMs);
  const again = await line(1);
  again.tell(welcome(1));
  await vi.waitFor(() => expect(drawing.state().why).toBeNull());
  expect(drawing.state().isSaved).toBe(true);
  drawing.showDrag(["one"], by);
  await vi.waitFor(() => expect(sent(again)).toEqual([place("one", first)]));
  drawing.showDrag(group, by);
  clock.pass(60);
  await vi.waitFor(() => expect(sent(again).length).toBeGreaterThan(1));
  const saved = drawing.saveAll(group.map((id) => ({ id, ink: moved })));
  drawing.showDrag(group, null);
  await vi.waitFor(() => expect(sentOn(again)).toHaveLength(1));
  expect(sentOn(again)[0]?.changes).toHaveLength(2);
  again.tell(refused(1, "objectMissing"));
  await expect(saved).rejects.toThrow();
  expect(sent(again)).toEqual([place("one", first), place("one", [])]);
});

test("each group place changes the whole snapshot once and leaves earlier snapshots alone", async () => {
  const { drawing, server, seen } = await open();

  const show = (fields: ReadonlyArray<Field>) =>
    server.tell({
      case: "drag",
      value: { clientId: "B", sender: { id: "bob" }, drag: together(group, fields) },
    });

  seen.length = 0;
  const empty = drawing.drags();
  show(first);
  await vi.waitFor(() => expect(drawing.drags().size).toBe(2));
  const start = drawing.drags();
  show(other);
  await vi.waitFor(() => expect(drawing.drags().get("two")?.y).toBe(1));
  const end = drawing.drags();
  show([]);
  await vi.waitFor(() => expect(drawing.drags().size).toBe(0));
  expect(empty.size).toBe(0);
  expect([...start.values()]).toEqual([by, by]);
  expect([...end.values()]).toEqual([
    { x: 0, y: 1 },
    { x: 0, y: 1 },
  ]);
  expect(seen).toEqual([
    [ink, by.x],
    [ink, 0],
    [ink, undefined],
  ]);
});

test("a group that does not fit into 3,200 places changes nothing, and one that just fits shows whole", async () => {
  const ids = Array.from({ length: limits.selection }, (_, i) => `stroke${i}`);
  const [one = "", two = ""] = ids;
  const last = ids.at(-1) ?? "";
  const rest = ids.slice(0, -1);
  const third = [whole("dx", 448), whole("dy", 0)];
  const { drawing, server } = await open(ids);
  const now = () => Object.fromEntries(drawing.drags());

  const show = (clientId: string, marks: ReadonlyArray<string>, fields: ReadonlyArray<Field>) => {
    server.tell({
      case: "drag",
      value: { clientId, sender: { id: "bob" }, drag: together(marks, fields) },
    });
  };

  expect(limits.places).toBe(3200);

  for (let index = 0; index < limits.places / limits.selection - 1; index += 1) {
    show(`C${index}`, ids, first);
  }

  show("X", rest, other);
  await vi.waitFor(() => expect(drawing.drags().get(one)).toEqual({ x: 0, y: 1 }));

  const before = now();

  expect(before).toEqual({
    ...Object.fromEntries(rest.map((id) => [id, { x: 0, y: 1 }])),
    [last]: by,
  });
  show("Y", [one, two], third);
  server.tell(peer("C0", last, third));
  await vi.waitFor(() => expect(drawing.drags().get(last)).toEqual({ x: 7, y: 0 }));
  expect(now(), "one place is left, and the group needs two").toEqual({
    ...before,
    [last]: { x: 7, y: 0 },
  });

  server.tell(peer("X", two, []));
  await vi.waitFor(() => expect(drawing.drags().get(two)).toEqual(by));
  show("Y", [one, two], third);
  await vi.waitFor(() => expect(drawing.drags().get(two)).toEqual({ x: 7, y: 0 }));
  expect(drawing.drags().get(one), "the last two places take the whole group").toEqual({
    x: 7,
    y: 0,
  });
  show("Y", [one, two], []);
  await vi.waitFor(() => expect(drawing.drags().get(two)).toEqual(by));
  expect(drawing.drags().get(one)).toEqual({ x: 0, y: 1 });
});

test("a drop kept during a pause still names the edit that will end it", async () => {
  const { drawing, server, device, clock } = await open();
  const firstTry = drawing.save("two", moved);
  await vi.waitFor(() => expect(sentOn(server)).toHaveLength(1));
  server.tell(refused(1, "trapped"));
  await expect(firstTry).rejects.toThrow();
  expect(drawing.state().why).toBe("paused");

  drawing.showDrag(["one"], by);
  await vi.waitFor(() => expect(sent(server)).toEqual([place("one", first, 2)]));
  const drop = drawing.save("one", moved);
  drawing.showDrag(["one"], null);
  await vi.waitFor(() => expect(sent(server)[1]).toEqual(place("one", [], 3)));
  expect(device.kept?.edits.at(-1)).toMatchObject({ state: "open", edit: { number: 2 } });
  expect(sentOn(server)).toHaveLength(1);

  clock.pass(patience.trappedMs);
  await vi.waitFor(() => expect(sentOn(server).at(-1)?.number).toBe(2));
  server.tell(refused(2, "objectMissing"));
  await expect(drop).rejects.toThrow();
  expect(drawing.marks().map((mark) => mark.ink)).toEqual([ink, ink]);
});

test("a drawing ignores invalid drag fields, unknown marks, echoes and erased marks", async () => {
  const { drawing, server, problems } = await open();

  server.tell(peer("B", "one", [whole("dx", 100)]));
  server.tell(peer("B", "one", [whole("dx", 64), whole("y", 64)]));
  server.tell(peer("B", "one", [whole("dx", 64), whole("dy", -64_000_001)]));
  server.tell(peer("B", "missing", first));
  server.tell(peer("A", "one", first));
  server.tell(peer("C", "two", first));
  await vi.waitFor(() => expect(drawing.drags().get("two")).toEqual(by));
  expect([...drawing.drags().keys()]).toEqual(["two"]);
  server.tell(entries(1, bytesOf(entry("B2/x", "bob", [fieldSet("two", "ink", "", ink, "bob")]))));
  await vi.waitFor(() => expect(drawing.marks()[1]?.ink).toBe(""));
  server.tell(peer("C", "two", first));
  server.tell(peer("C", "one", other));
  await vi.waitFor(() => expect([...drawing.drags().keys()]).toEqual(["one"]));
  expect(problems).toEqual([]);
});

test("a view-only page still sees drags, but cannot publish even a waiting one", async () => {
  const { drawing, server, clock } = await open();

  drawing.showDrag(group, by);
  drawing.showDrag(group, { x: 40, y: 0 });
  await vi.waitFor(() => expect(sent(server)).toEqual([together(group, first)]));
  server.tell({
    case: "rights",
    value: {
      ...{ canView: true, canComment: false, canSuggest: false, canEdit: false },
      ...{ canApprove: false, canExport: false, canAdmin: false },
    },
  });
  await vi.waitFor(() => expect(drawing.state().canEdit).toBe(false));
  drawing.showDrag(["one"], by);
  clock.pass(200);
  server.tell(peer("B", "two", first));
  await vi.waitFor(() => expect(drawing.drags().get("two")).toEqual(by));
  expect(sent(server)).toEqual([together(group, first)]);
});

const failure = (saving: Promise<void>) => saving.catch((error: unknown) => error);
const numbersOn = (line: Line) => sentOn(line).map(({ number }) => number);

test("a drag that begins while the device writes a new mark sends no place and no end", async () => {
  const { drawing, server, device } = await open();
  const write = Promise.withResolvers<void>();

  onTestFinished(() => write.resolve());
  device.slow = write.promise;
  const { ids, saved } = drawing.addAll([ink]);
  const [added = expect.fail("no new mark")] = ids;

  void failure(saved);
  void failure(
    drawing.saveAll([
      { id: added, ink: moved },
      { id: "one", ink: moved },
    ]),
  );
  await setImmediate();
  drawing.showDrag(["one"], by);
  await setImmediate();
  void failure(drawing.save("one", farther));
  drawing.showDrag(["one"], null);
  write.resolve();
  await vi.waitFor(() => expect(numbersOn(server)).toEqual([1, 2, 3]));
  await setImmediate();
  expect(sent(server)).toEqual([]);
});

async function behindCreate(hand: ReadonlyArray<string> = ["one"]) {
  const tab = await open();
  const { drawing, server, device } = tab;
  const write = Promise.withResolvers<void>();

  onTestFinished(() => write.resolve());
  drawing.showDrag(hand, by);
  await vi.waitFor(() => expect(sent(server)).toHaveLength(1));
  device.slow = write.promise;

  const asked = device.asked;
  const { ids, saved } = drawing.addAll([ink]);
  const [added = expect.fail("no new mark")] = ids;
  const adding = failure(saved);

  return { ...tab, write, added, adding, asked };
}

async function behindGroup(hand?: ReadonlyArray<string>) {
  const tab = await behindCreate(hand);
  const { drawing, added } = tab;

  const waiting = failure(
    drawing.saveAll([
      { id: added, ink: moved },
      { id: "one", ink: moved },
    ]),
  );

  await setImmediate();

  return { ...tab, waiting };
}

test("a drop that waits for a new mark is no cancellation", async () => {
  const { drawing, server, write } = await behindGroup();

  void failure(drawing.save("one", farther));
  drawing.showDrag(["one"], null);
  await setImmediate();
  expect(sent(server)).toHaveLength(1);
  write.resolve();
  await vi.waitFor(() => expect(sent(server)).toHaveLength(2));
  expect(numbersOn(server)).toEqual([1, 2, 3]);
  expect(sent(server).slice(1)).toEqual([place("one", [], 4)]);
  expect(server.said.at(-1)?.kind.case).toBe("drag");
});

test("only the marks whose drop waits for a new mark stay in the hand", async () => {
  const { drawing, server, write } = await behindGroup(group);

  void failure(drawing.save("one", farther));
  void failure(drawing.save("two", moved));
  drawing.showDrag(group, null);
  write.resolve();
  await vi.waitFor(() => expect(sent(server)).toHaveLength(3));
  expect(numbersOn(server)).toEqual([1, 2, 3, 4]);
  expect(sent(server).slice(1)).toEqual([place("two", [], 3), place("one", [], 5)]);
});

test("Escape does not wait for an earlier change that waits for a new mark", async () => {
  const { drawing, server, write } = await behindGroup();

  drawing.showDrag(["one"], null);
  write.resolve();
  await vi.waitFor(() => expect(numbersOn(server)).toEqual([1, 2]));
  expect(sent(server).slice(1)).toEqual([place("one", [])]);
});

test("a second drag that nobody saw leaves the end of the first drop in place", async () => {
  const { drawing, server, write } = await behindGroup();

  void failure(drawing.save("one", farther));
  drawing.showDrag(["one"], null);
  await setImmediate();
  drawing.showDrag(["one"], { x: 0, y: 1 });
  drawing.showDrag(["one"], null);
  write.resolve();
  await vi.waitFor(() => expect(sent(server)).toHaveLength(2));
  expect(sent(server).slice(1)).toEqual([place("one", [], 4)]);
});

test("a drop ends as a cancellation when the new mark that it waits for is not kept", async () => {
  const { drawing, server, device, write, added, adding, asked } = await behindCreate();

  const dropping = failure(
    drawing.saveAll([
      { id: added, ink: moved },
      { id: "one", ink: moved },
    ]),
  );

  drawing.showDrag(["one"], null);
  await setImmediate();
  expect(sent(server)).toHaveLength(1);
  await vi.waitFor(() => expect(device.asked).toBeGreaterThan(asked));
  device.slow = undefined;
  write.reject(new Error("the device is full"));
  expect(await adding).toBeInstanceOf(Error);
  expect(await dropping).toBeInstanceOf(Error);
  await vi.waitFor(() => expect(sent(server).slice(1)).toEqual([place("one", [])]));
  expect(sentOn(server)).toEqual([]);
});

test("a person who may not edit any more sends no end for a drop that waited", async () => {
  const { drawing, server, write } = await behindGroup();

  void failure(drawing.save("one", farther));
  drawing.showDrag(["one"], null);
  server.tell({
    case: "rights",
    value: {
      ...{ canView: true, canComment: false, canSuggest: false, canEdit: false },
      ...{ canApprove: false, canExport: false, canAdmin: false },
    },
  });
  write.resolve();
  await vi.waitFor(() => expect(drawing.state().canEdit).toBe(false));
  await vi.waitFor(() => expect(drawing.state().keeping).toBe(0));
  await setImmediate();
  expect(sent(server)).toHaveLength(1);
});

async function behindQuestion(canDragGroups = false) {
  const tab = await afterRestore(group, canDragGroups);
  const { drawing, next, added, adding } = tab;

  const waiting = failure(
    drawing.saveAll([
      { id: added, ink: moved },
      { id: "one", ink: moved },
    ]),
  );

  await setImmediate();
  drawing.showDrag(["one"], by);
  await vi.waitFor(() => expect(sent(next)).toHaveLength(1));
  void failure(drawing.save("one", farther));
  drawing.showDrag(["one"], null);
  await setImmediate();
  expect(sent(next)).toHaveLength(1);
  expect(sentOn(next)).toEqual([]);

  const answerQuestion = async () => {
    tellFound(next, notInLog);
    expect(await adding).toBeInstanceOf(Error);
    expect(await waiting).toBeInstanceOf(Error);
    await vi.waitFor(() => expect(sentOn(next)).toHaveLength(1));

    return sentOn(next)[0]?.number ?? expect.fail("no drop");
  };

  return { ...tab, answerQuestion };
}

test("a drop during the question about an older new mark ends behind its edit", async () => {
  const { next, answerQuestion } = await behindQuestion();
  const number = await answerQuestion();

  await vi.waitFor(() => expect(sent(next)).toHaveLength(2));
  expect(sent(next)[1]).toEqual(place("one", [], number + 1));
});

test("another mark moves at once while a drop waits, and the drop still ends behind its edit", async () => {
  const { drawing, next, clock, answerQuestion } = await behindQuestion();

  drawing.showDrag(["two"], { x: 0, y: 1 });
  await vi.waitFor(() => expect(sent(next)).toHaveLength(2));
  expect(sent(next)[1]).toMatchObject({ objectId: "two", fields: other });
  const number = await answerQuestion();

  await setImmediate();
  clock.pass(60);
  await vi.waitFor(() => expect(sent(next)).toHaveLength(4));
  expect(sent(next).slice(2)).toEqual([
    place("one", [], number + 1),
    place("two", other, number + 1),
  ]);
});

test("Escape ends a second drag of the same mark at once while its first drop waits", async () => {
  const { drawing, next } = await behindQuestion();

  drawing.showDrag(["one"], { x: 0, y: 1 });
  await vi.waitFor(() => expect(sent(next)).toHaveLength(2));
  drawing.showDrag(["one"], null);
  await vi.waitFor(() => expect(sent(next)).toHaveLength(3));
  expect(sent(next)[2]).toMatchObject({ objectId: "one", fields: [] });
  expect(sentOn(next)).toEqual([]);
});

async function afterRestore(ids: ReadonlyArray<string> = group, canDragGroups = false) {
  const tab = await open(ids);
  const { drawing, server, line, clock } = tab;

  server.cut();
  await vi.waitFor(() => expect(drawing.state().why).toBe("offline"));
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  const hello = welcome(1, "C", "restored");

  expect.assert(hello.case === "welcome");
  next.tell({
    case: "welcome",
    value: { ...hello.value, groupDrags: canDragGroups ? {} : undefined },
  });
  const { ids: newIds, saved } = drawing.addAll([ink]);
  const [added = expect.fail("no new mark")] = newIds;
  const adding = failure(saved);
  const strokes = ids.map((id) => created(id, { height: 64, width: 64, ink }, "stroke"));

  next.tell(entries(0, bytesOf(entry("B1/x", "bob", strokes))));
  await vi.waitFor(() => expect(next.said.some(({ kind }) => kind.case === "question")).toBe(true));
  await vi.waitFor(() => expect(drawing.state().why).toBeNull());

  return { ...tab, next, added, adding };
}

async function seenDropWaits() {
  const tab = await behindQuestion();
  const { next, answerQuestion } = tab;

  const endsBehindTheDrop = async () => {
    await setImmediate();
    expect(sent(next), "the end waits for the drop").toHaveLength(1);
    const number = await answerQuestion();

    await vi.waitFor(() => expect(sent(next)).toHaveLength(2));
    expect(sent(next)[1]).toEqual(place("one", [], number + 1));
  };

  return { ...tab, endsBehindTheDrop };
}

test("a second drag that ends before its first place goes out does not end a drop that waits", async () => {
  const { drawing, endsBehindTheDrop } = await seenDropWaits();

  drawing.showDrag(["one"], { x: 0, y: 1 });
  drawing.showDrag(["one"], null);
  await endsBehindTheDrop();
});

test("a second drag that a full socket holds back does not end a drop that waits", async () => {
  const { drawing, next, socket, endsBehindTheDrop } = await seenDropWaits();

  socket.waiting = 8192;
  drawing.showDrag(["one"], { x: 0, y: 1 });
  await setImmediate();
  expect(sent(next)).toHaveLength(1);
  drawing.showDrag(["one"], null);
  await setImmediate();
  socket.waiting = 0;
  await endsBehindTheDrop();
});

test("a group that an older room cannot show does not end a drop that waits", async () => {
  const { drawing, next, endsBehindTheDrop } = await seenDropWaits();

  drawing.showDrag(group, { x: 0, y: 1 });
  await setImmediate();
  expect(sent(next)).toHaveLength(1);
  drawing.showDrag(group, null);
  await endsBehindTheDrop();
});

test("a later drop of an unseen drag that fails does not end an earlier drop that waits", async () => {
  const { drawing, device, endsBehindTheDrop } = await seenDropWaits();

  device.isFull = true;
  const { ids, saved } = drawing.addAll([ink]);
  const [second = expect.fail("no second mark")] = ids;
  const adding = failure(saved);

  drawing.showDrag(["one"], { x: 0, y: 1 });

  const dropping = failure(
    drawing.saveAll([
      { id: second, ink: moved },
      { id: "one", ink: moved },
    ]),
  );

  drawing.showDrag(["one"], null);
  expect(await adding).toBeInstanceOf(Error);
  expect(await dropping).toBeInstanceOf(Error);
  device.isFull = false;
  await endsBehindTheDrop();
});

async function failedDrops(width: number, canDragGroups: boolean) {
  const ids = Array.from({ length: 4 * width + 1 }, (_, i) => `stroke${i}`);
  const last = ids.at(-1) ?? "";
  const tab = await afterRestore(ids, canDragGroups);
  const { drawing, next, clock, added, adding, problems } = tab;
  const drops: Array<Promise<unknown>> = [];

  for (let hand = 0; hand < 4; hand += 1) {
    const marks = ids.slice(hand * width, (hand + 1) * width);

    drawing.showDrag(marks, by);
    await vi.waitFor(() => expect(sent(next)).toHaveLength(hand + 1));
    drops.push(failure(drawing.saveAll([added, ...marks].map((id) => ({ id, ink: moved })))));
    drawing.showDrag(marks, null);
    await setImmediate();
  }

  drawing.showDrag([last], { x: 0, y: 1 });
  await vi.waitFor(() => expect(sent(next)).toHaveLength(5));
  await setImmediate();
  problems.length = 0;
  tellFound(next, notInLog);
  expect(await adding).toBeInstanceOf(Error);

  for (const drop of await Promise.all(drops)) {
    expect(drop).toBeInstanceOf(Error);
  }

  clock.pass(limits.sampleMs);
  await setImmediate();
  expect(problems).toEqual([]);
  const after = sent(next).slice(5);
  const ends = after.filter(({ fields }) => fields.length === 0);
  const ended = ends.map(({ objectId, more }) => [objectId, ...(more?.objectIds ?? [])]);

  expect(ended.flat().sort()).toEqual(ids.slice(0, -1).sort());
  expect(after.at(-1)).toMatchObject({ objectId: last, fields: other });
  expect(next.state).toBe("open");

  return ended;
}

test("drops that fail together end in messages of at most 100 marks", async () => {
  const ended = await failedDrops(limits.selection, true);
  expect(ended.every(({ length }) => length <= 100)).toBe(true);
});

test("an older room gets separate ends when several drops fail together", async () => {
  const ended = await failedDrops(1, false);
  expect(ended.map((ids) => ids.length)).toEqual([1, 1, 1, 1]);
});

const kindsOn = (line: Line) => line.said.map(({ kind }) => kind.case);

test.each([
  ["one mark in an older room", false, ["one"]],
  ["one mark", true, ["one"]],
  ["a group", true, group],
] as const)(
  "a second drag held still outlives the first drop that waited: %s",
  async (_, canDragGroups, hand) => {
    const { drawing, next, clock, answerQuestion } = await behindQuestion(canDragGroups);

    const says = (nextEdit: number) =>
      hand.length === 1 ? place("one", other, nextEdit) : together(hand, other, nextEdit);

    drawing.showDrag(hand, { x: 0, y: 1 });
    await vi.waitFor(() => expect(sent(next)).toHaveLength(2));
    await setImmediate();
    clock.pass(limits.sampleMs);
    await setImmediate();
    expect(sent(next), "the hand holds still").toHaveLength(2);

    const number = await answerQuestion();

    expect(sent(next)[1], "the state that this test is about").toEqual(says(number));
    await setImmediate();
    clock.pass(limits.sampleMs);
    await setImmediate();
    expect(sent(next).at(-1), "the entry of the first drop must not end this place").toEqual(
      says(number + 1),
    );
    expect(kindsOn(next).lastIndexOf("drag")).toBeGreaterThan(kindsOn(next).lastIndexOf("edit"));
    clock.pass(4 * limits.sampleMs);
    await setImmediate();
    expect(sent(next), "one more place, and then quiet").toHaveLength(3);
  },
);

test("control: behind a slow device the held second drag already names the edit after the first drop", async () => {
  const { drawing, server, clock, write, added } = await behindCreate();

  void failure(
    drawing.saveAll([
      { id: added, ink: moved },
      { id: "one", ink: moved },
    ]),
  );
  drawing.showDrag(["one"], null);
  await setImmediate();
  drawing.showDrag(["one"], { x: 0, y: 1 });
  await setImmediate();
  write.resolve();
  await vi.waitFor(() => expect(numbersOn(server)).toEqual([1, 2]));
  await setImmediate();
  clock.pass(limits.sampleMs);
  await vi.waitFor(() => expect(sent(server).at(-1)).toEqual(place("one", other, 3)));
});
