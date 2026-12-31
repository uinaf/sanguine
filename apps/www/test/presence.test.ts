import { PresenceDelivery } from "@sanguine.build/client/drawing";
import { parse } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openPresence } from "../worker/presence.ts";

function room() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const join = openPresence();

  function visit(writer: string, expires = Infinity) {
    const messages: Array<string> = [];
    let blocked = false;

    const stream = join(
      writer,
      (text) => {
        if (!blocked) {
          messages.push(text);
        }

        return !blocked;
      },
      expires,
    );

    const { joined: connection } = JSON.parse(messages.shift() ?? "{}");

    const send = (elapsed: number, x: number | null, id = connection) => {
      const sample = x === null ? null : { at: [x, 1], stroke: null, color: "red", trail: [] };

      return stream.receive(JSON.stringify({ connection: id, elapsed, sample }));
    };

    return {
      ...{ send, connection, leave: stream.leave, receive: stream.receive },
      heard: () => messages.map((text) => parse(PresenceDelivery, JSON.parse(text))),
      block: (value: boolean) => {
        blocked = value;
      },
    };
  }

  const a = visit("ann");
  const b = visit("ben");
  vi.advanceTimersByTime(500);

  return { a, b, visit };
}

test("compressed moves end at the newest position even when the pointer stops", () => {
  const { a, b } = room();

  a.send(100, 1);
  a.send(150, 2);
  a.send(200, 3);
  vi.advanceTimersByTime(24);
  expect(b.heard()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(b.heard()).toMatchObject([
    { sample: { at: [1, 1] } },
    { sample: { at: [3, 1] }, elapsed: 200 },
  ]);
  expect(a.heard()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a clear reaches the viewer before later movement, even in one burst", () => {
  const { a, b } = room();

  a.send(100, 1);
  a.send(150, 2);
  a.send(200, null);
  a.send(250, 3);
  a.send(300, 4);
  vi.advanceTimersByTime(25);
  expect(b.heard()).toMatchObject([{ sample: { at: [1, 1] } }, { sample: null }]);
  vi.advanceTimersByTime(25);
  expect(b.heard().at(-1)).toMatchObject({ elapsed: 300, sample: { at: [4, 1] } });
});

test("invalid, replayed, future and foreign packets cannot replace a waiting position", () => {
  const { a, b, visit } = room();

  a.send(100, 1);
  a.send(200, 2);
  a.receive("{");
  a.send(200, 3);
  a.send(150, 4);
  a.send(501, 5);
  a.send(300, 6, b.connection);
  const late = visit("lee");

  vi.advanceTimersByTime(50);
  expect(b.heard().at(-1)).toMatchObject({ elapsed: 200, sample: { at: [2, 1] } });
  expect(late.heard()).toEqual([]);
});

test("one slow viewer gets the clear and last move without slowing the others", () => {
  const { a, b, visit } = room();
  const c = visit("cam");

  vi.advanceTimersByTime(500);
  b.block(true);
  a.send(600, 1);
  vi.advanceTimersByTime(50);
  a.send(650, null);
  vi.advanceTimersByTime(50);
  a.send(700, 2);
  vi.advanceTimersByTime(50);
  a.send(750, 3);
  expect(c.heard()).toHaveLength(4);
  expect(b.heard()).toHaveLength(0);
  b.block(false);
  vi.advanceTimersByTime(50);
  expect(b.heard()).toMatchObject([{ sample: null }, { sample: { at: [3, 1] } }]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a blocked viewer gets no stale sample and leaves no timer", () => {
  const { a, b } = room();

  b.block(true);
  a.send(100, 1);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(2600);
  expect(vi.getTimerCount()).toBe(0);
  b.block(false);
  a.send(100, 2);
  vi.advanceTimersByTime(100);
  expect(b.heard()).toEqual([]);
});

test("leaving clears queued movement and cancels the viewer’s retry", () => {
  const { a, b } = room();

  a.send(100, 1);
  a.send(150, 2);
  b.block(true);
  a.leave();
  b.block(false);
  vi.advanceTimersByTime(100);
  expect(b.heard()).toMatchObject([{ sample: { at: [1, 1] } }, { sample: null }]);
  expect(vi.getTimerCount()).toBe(0);
  expect(a.send(200, 3)).toBe(false);
});

test("closing a viewer releases its queued updates", () => {
  const { a, b } = room();

  b.block(true);
  a.send(100, 1);
  expect(vi.getTimerCount()).toBe(1);
  b.leave();
  expect(vi.getTimerCount()).toBe(0);
});

test("a four-second stall keeps the connection, cancellation and final move", () => {
  const { a, b } = room();

  vi.advanceTimersByTime(3500);

  for (let i = 1; i <= 80; i += 1) {
    expect(a.send(i * 50, i === 79 ? null : i), `packet ${i}`).toBe(true);
  }

  vi.advanceTimersByTime(50);
  expect(b.heard()).toMatchObject([
    { sample: { at: [21, 1] } },
    { sample: null },
    { sample: { at: [80, 1] } },
  ]);
});

test("malformed input spends the same burst allowance as valid moves", () => {
  const { a } = room();

  for (let i = 0; i < 120; i += 1) {
    expect(a.receive("{")).toBe(true);
  }

  expect(a.receive("{")).toBe(false);
});

test("a waiting position cannot outlive the sender's access", () => {
  const { b, visit } = room();
  const c = visit("cam", Date.now() + 20);

  vi.advanceTimersByTime(10);
  c.send(1, 1);
  c.send(2, 2);
  vi.advanceTimersByTime(25);
  expect(b.heard()).toMatchObject([{ sample: { at: [1, 1] } }]);
  expect(c.send(3, 3)).toBe(false);
});
