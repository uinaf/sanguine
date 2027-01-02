import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { presence as limits } from "../src/drawing/limits.ts";
import { openPresence, strokeOf } from "../src/drawing/presence.ts";
import { PresencePacket } from "../src/drawing/protocol.ts";
import { parse } from "valibot";

const connection = "11111111-1111-4111-8111-111111111111";
const tab = "22222222-2222-4222-8222-222222222222";
const stroke = "33333333-3333-4333-8333-333333333333";
const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  readonly readyState = 1;
  bufferedAmount = 0;
  readonly sent: Array<string> = [];
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
  tell(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
}

function open(drawn = new Set<string>(), isJoined = true) {
  vi.useFakeTimers();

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

  const live = openPresence({
    url: new URL("ws://localhost/presence"),
    onChange: () => {},
    isDrawn: (writer, id) => drawn.has(`${writer}:${id}`),
  });

  onTestFinished(() => {
    live.close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  live.allow("draw");

  const socket = () => sockets.at(-1) ?? expect.fail("no socket");

  if (isJoined) {
    socket().tell({ joined: connection });
  }

  const start = performance.now();

  const hear = (sequence: number, sample: object | null, ago = 0) => {
    socket().tell({
      ...{ connection, tab, writer: "bob", sequence, sample },
      elapsed: performance.now() - start - ago,
    });
  };

  return { live, sockets, socket, hear, drawn };
}

const pen = {
  at: [2, 2],
  stroke,
  color: "red",
  trail: [
    [1, 1],
    [2, 2],
  ],
};

const points = [
  { x: 1, y: 1 },
  { x: 2, y: 2 },
];

const hover = { at: [3, 3], stroke: null, color: "red", trail: [] };

test("a preview stays after pen up until the saved mark is there, and never comes back", () => {
  const { live, hear, drawn } = open();

  hear(1, pen);
  hear(2, hover);
  expect(live.peers()).toEqual([
    { tab, writer: "bob", at: { x: 3, y: 3 }, color: "red", trail: points, isPaused: false },
  ]);
  drawn.add(`bob:${stroke}`);
  live.reconcile();
  expect(live.peers()).toMatchObject([{ at: { x: 3, y: 3 }, trail: [] }]);
  drawn.clear();
  hear(3, pen);
  expect(live.peers()).toMatchObject([{ at: { x: 2, y: 2 }, trail: [] }]);
});

test("a peer says when it holds still on purpose", () => {
  const { live, hear } = open();

  hear(1, { ...hover, paused: true });
  expect(live.peers()).toMatchObject([{ isPaused: true }]);
  hear(2, hover);
  expect(live.peers()).toMatchObject([{ isPaused: false }]);
});

test("a late or repeated sample changes nothing", () => {
  const { live, hear } = open();

  vi.advanceTimersByTime(limits.staleMs * 2);
  hear(1, pen, limits.staleMs);
  expect(live.peers()).toEqual([]);
  hear(3, hover);
  hear(2, pen);
  hear(3, pen);
  expect(live.peers()).toMatchObject([{ at: { x: 3, y: 3 }, trail: [] }]);
});

test("a slow join shows fresh samples, and still no late, repeated or foreign ones", () => {
  const { live, hear, socket } = open();
  const next = "44444444-4444-4444-8444-444444444444";

  const tell = (sequence: number, elapsed: number, sample: object, to = next) => {
    socket().tell({ connection: to, tab, writer: "bob", sequence, elapsed, sample });
  };

  hear(1, pen);
  socket().close();
  vi.advanceTimersByTime(limits.firstRetryMs + limits.staleMs * 2);
  tell(1, 0, pen);
  expect(live.peers(), "before it joined").toEqual([]);
  socket().tell({ joined: next });
  vi.advanceTimersByTime(limits.staleMs + 200);
  tell(1, 200, pen);
  expect(live.peers(), "as old as the limit").toEqual([]);
  tell(2, limits.staleMs + 200, pen, connection);
  expect(live.peers(), "of the connection before").toEqual([]);
  tell(3, limits.staleMs, pen);
  expect(live.peers(), "200 ms old").toMatchObject([{ at: { x: 2, y: 2 }, trail: points }]);
  tell(3, limits.staleMs + 200, hover);
  tell(2, limits.staleMs + 200, hover);
  expect(live.peers(), "repeated").toMatchObject([{ at: { x: 2, y: 2 }, trail: points }]);
  vi.advanceTimersByTime(limits.staleMs - 300);
  expect(live.peers(), "100 ms before the limit").toHaveLength(1);
  vi.advanceTimersByTime(200);
  expect(live.peers(), "its age on arrival counts").toEqual([]);
});

test("a stroke that nobody saves disappears, also while its pointer moves on", () => {
  const { live, hear } = open();

  hear(1, pen);
  vi.advanceTimersByTime(limits.staleMs - 200);
  hear(2, hover);
  expect(live.peers()).toMatchObject([{ trail: points }]);
  vi.advanceTimersByTime(300);
  expect(live.peers()).toMatchObject([{ at: { x: 3, y: 3 }, trail: [] }]);
  vi.advanceTimersByTime(limits.staleMs);
  expect(live.peers()).toEqual([]);
});

test("a cancelled stroke and a lost connection take the peer away", () => {
  const { live, hear, socket, sockets } = open();

  hear(1, pen);
  hear(2, null);
  expect(live.peers()).toEqual([]);
  hear(3, pen);
  socket().close();
  expect(live.peers()).toEqual([]);
  vi.advanceTimersByTime(limits.firstRetryMs);
  expect(sockets).toHaveLength(2);
  socket().close();
  vi.advanceTimersByTime(limits.firstRetryMs);
  expect(sockets, "the second pause is longer").toHaveLength(2);
  vi.advanceTimersByTime(limits.firstRetryMs);
  expect(sockets).toHaveLength(3);
  live.close();
  vi.advanceTimersByTime(60_000);
  expect(sockets).toHaveLength(3);
});

function draw(isJoined = true) {
  const opened = open(new Set<string>(), isJoined);
  const { live, socket } = opened;

  const move = (x: number, isDrawing: boolean, tool: "pen" | "box" = "pen") => {
    live.show({ at: { x, y: x }, tool, color: "red", drawing: isDrawing });
  };

  const sent = () => {
    vi.advanceTimersByTime(limits.sampleMs);

    return socket().sent.map((text) => parse(PresencePacket, JSON.parse(text)).sample);
  };

  return { ...opened, move, sent };
}

test("a page sends its first move at once, then the newest once per sample, and its last move when it stops", () => {
  const { move, socket } = draw();

  const sent = () =>
    socket().sent.map((text) => parse(PresencePacket, JSON.parse(text)).sample?.at[0]);

  move(1, false);
  expect(sent()).toEqual([1]);

  vi.advanceTimersByTime(limits.sampleMs / 2);
  move(2, false);
  expect(sent()).toEqual([1]);

  vi.advanceTimersByTime(limits.sampleMs / 2);
  expect(sent()).toEqual([1, 2]);

  move(3, false);
  vi.advanceTimersByTime(limits.sampleMs + 100);
  expect(sent()).toEqual([1, 2, 3]);

  vi.advanceTimersByTime(limits.sampleMs * 10);
  expect(sent()).toEqual([1, 2, 3]);
});

test("a fast movement sends its last position within one sample", () => {
  const { move, socket } = draw();

  const sent = () =>
    socket().sent.map((text) => parse(PresencePacket, JSON.parse(text)).sample?.at[0]);

  move(1, false);
  move(5, false);
  move(9, false);
  expect(sent()).toEqual([1]);

  vi.advanceTimersByTime(limits.sampleMs);
  expect(sent()).toEqual([1, 9]);
});

test("a closed cursor connection comes back with the newest position", () => {
  const { move, socket, sockets } = draw();

  move(4, false);
  socket().close();
  vi.advanceTimersByTime(limits.firstRetryMs);
  expect(sockets).toHaveLength(2);
  expect(socket().sent).toEqual([]);

  socket().tell({ joined: connection });
  expect(socket().sent.map((text) => parse(PresencePacket, JSON.parse(text)).sample?.at)).toEqual([
    [4, 4],
  ]);
});

test("the newest pointer is sent once the cursor connection is welcome", () => {
  const { live, socket } = draw(false);

  live.show({ at: { x: 4, y: 4 }, tool: "pen", color: "red", drawing: false });
  expect(socket().sent).toEqual([]);

  socket().tell({ joined: connection });
  expect(socket().sent.map((text) => parse(PresencePacket, JSON.parse(text)).sample?.at)).toEqual([
    [4, 4],
  ]);
});

test("the saved ink names the stroke of its preview, and no other ink does", () => {
  const { live, move, sent } = draw();

  move(1, true);
  move(2, true);

  const last = sent().at(-1);

  expect(last).toMatchObject({
    at: [2, 2],
    color: "red",
    trail: [
      [1, 1],
      [2, 2],
    ],
  });

  const saved = live.tag(ink);

  move(2, false);
  expect(strokeOf(saved)).toBe(last?.stroke);
  expect(JSON.parse(saved)).toMatchObject(JSON.parse(ink));
  expect(sent().at(-1)).toMatchObject({ at: [2, 2], stroke: null, trail: [] });
  move(3, true, "box");
  expect(live.tag(ink)).toBe(ink);
  expect(sent().at(-1)).toMatchObject({ at: [3, 3], stroke: null, trail: [] });
});

test("a cancelled stroke clears its preview before the pointer goes on", () => {
  const { move, sent } = draw();

  move(1, true);
  expect(sent()).toMatchObject([{ at: [1, 1], stroke: expect.any(String) }]);
  move(2, false);
  expect(sent().slice(1)).toMatchObject([null, { at: [2, 2], stroke: null }]);
});

test("a finger that leaves takes its preview away only after the answer", () => {
  const { live, move, sent } = draw();

  move(1, true);
  sent();

  const saved = live.tag(ink);

  move(1, false);
  live.show(null);
  expect(sent()).not.toContain(null);
  live.answered(saved, true);
  expect(sent().at(-1)).toBeNull();
});

test("a refused stroke clears its preview, also when the pointer has moved on", () => {
  const { live, move, sent } = draw();

  move(1, true);

  const saved = live.tag(ink);

  move(5, false);
  sent();
  live.answered(saved, false);
  sent();
  expect(sent().slice(-2)).toMatchObject([null, { at: [5, 5] }]);
});

test("somebody who may only look sees the others, and takes the own preview back", () => {
  const { live, move, sent, hear, sockets } = draw();

  move(1, true);
  sent();
  live.allow("look");
  expect(sent().at(-1)).toBeNull();

  const count = sent().length;

  move(2, true);
  expect(live.tag(ink)).toBe(ink);
  expect(sent()).toHaveLength(count);
  hear(1, hover);
  expect(live.peers()).toHaveLength(1);
  expect(sockets).toHaveLength(1);
});

test("without access there is no connection and nobody to see, until it is back", () => {
  const { live, hear, sockets } = open();

  hear(1, pen);
  live.allow("none");
  expect(live.peers()).toEqual([]);
  vi.advanceTimersByTime(limits.longestRetryMs * 2);
  expect(sockets).toHaveLength(1);
  sockets[0]?.tell({ joined: connection });
  hear(2, pen);
  expect(live.peers()).toEqual([]);
  live.allow("look");
  expect(sockets).toHaveLength(2);
});

test("who is here stays during a short loss of the connection, and goes with the access", () => {
  const { live, socket } = open();

  expect(live.here()).toEqual([]);
  socket().tell({ here: ["ann", "bob"] });
  expect(live.here()).toEqual(["ann", "bob"]);
  socket().close();
  expect(live.here()).toEqual(["ann", "bob"]);
  live.allow("none");
  expect(live.here()).toEqual([]);
});
