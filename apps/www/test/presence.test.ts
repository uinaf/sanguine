import { PresenceDelivery } from "@sanguine.build/client/drawing";
import { parse } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { presence as limits } from "../worker/limits.ts";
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

    const all = () => messages.map((text) => parse(PresenceDelivery, JSON.parse(text)));
    const { joined: connection } = JSON.parse(messages.shift() ?? "{}");

    const send = (elapsed: number, x: number | null, id = connection) => {
      const sample = x === null ? null : { at: [x, 1], stroke: null, color: "red", trail: [] };

      return stream.receive(JSON.stringify({ connection: id, elapsed, sample }));
    };

    return {
      ...{ send, connection, leave: stream.leave, receive: stream.receive },
      heard: () => all().filter((message) => !("here" in message)),
      people: () => all().flatMap((message) => ("here" in message ? [message.here] : [])),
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

test("a long unfinished line reaches viewers with the points that keep its shape", () => {
  const { a, b } = room();
  const line = Array.from({ length: 128 }, (_, index) => [index, 2]);

  const curve = Array.from({ length: 128 }, (_, index): [number, number] => [
    index,
    Math.round(Math.sin(index / 10) * 200) / 10,
  ]);

  expect(
    a.receive(
      JSON.stringify({
        connection: a.connection,
        elapsed: 100,
        sample: { at: line.at(-1), stroke: null, color: "red", trail: line },
      }),
    ),
  ).toBe(true);
  vi.advanceTimersByTime(limits.everyMs);

  const sampleOf = (messages: ReturnType<typeof b.heard>) => {
    const last = messages.at(-1);

    return last !== undefined && "sample" in last ? last.sample : undefined;
  };

  const lineTrail = sampleOf(b.heard())?.trail;

  expect(lineTrail).toEqual([
    [0, 2],
    [127, 2],
  ]);

  expect(
    a.receive(
      JSON.stringify({
        connection: a.connection,
        elapsed: 200,
        sample: { at: curve.at(-1), stroke: null, color: "red", trail: curve },
      }),
    ),
  ).toBe(true);
  vi.advanceTimersByTime(limits.everyMs);
  const curveTrail = sampleOf(b.heard())?.trail ?? [];

  expect(curveTrail.length, "keeps at most the relay cap").toBeGreaterThan(2);
  expect(curveTrail.length).toBeLessThanOrEqual(48);
  expect(curveTrail[0]).toEqual([0, 0]);
  expect(curveTrail.at(-1)).toEqual(curve.at(-1));
});

test("a line drawn there and back keeps its farthest point for viewers", () => {
  const { a, b } = room();
  const there = Array.from({ length: 11 }, (_, index) => [index * 10, 0]);
  const back = Array.from({ length: 4 }, (_, index) => [90 - index * 10, 0]);

  a.receive(
    JSON.stringify({
      connection: a.connection,
      elapsed: 100,
      sample: { at: [60, 0], stroke: null, color: "red", trail: [...there, ...back] },
    }),
  );

  expect(b.heard().at(-1)).toMatchObject({
    sample: {
      trail: [
        [0, 0],
        [100, 0],
        [60, 0],
      ],
    },
  });
});

test("compressed moves end at the newest position even when the pointer stops", () => {
  const { a, b } = room();

  a.send(100, 1);
  a.send(150, 2);
  a.send(200, 3);
  vi.advanceTimersByTime(limits.everyMs - 1);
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
  vi.advanceTimersByTime(limits.everyMs);
  expect(b.heard()).toMatchObject([{ sample: { at: [1, 1] } }, { sample: null }]);
  vi.advanceTimersByTime(limits.everyMs);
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

  vi.advanceTimersByTime(limits.everyMs);
  expect(b.heard().at(-1)).toMatchObject({ elapsed: 200, sample: { at: [2, 1] } });
  expect(late.heard()).toEqual([]);
});

test("one slow viewer gets the clear and last move without slowing the others", () => {
  const { a, b, visit } = room();
  const c = visit("cam");

  vi.advanceTimersByTime(500);
  b.block(true);
  a.send(600, 1);
  vi.advanceTimersByTime(limits.everyMs);
  a.send(650, null);
  vi.advanceTimersByTime(limits.everyMs);
  a.send(700, 2);
  vi.advanceTimersByTime(limits.everyMs);
  a.send(750, 3);
  expect(c.heard()).toHaveLength(4);
  expect(b.heard()).toHaveLength(0);
  b.block(false);
  vi.advanceTimersByTime(limits.everyMs * 2);
  expect(b.heard()).toMatchObject([{ sample: null }, { sample: { at: [3, 1] } }]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a blocked viewer gets no stale sample and leaves no timer", () => {
  const { a, b } = room();

  b.block(true);
  a.send(100, 1);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(2600 + limits.everyMs);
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
  expect(vi.getTimerCount(), "only the news of who is here").toBe(1);
  expect(a.send(200, 3)).toBe(false);
});

test("closing a viewer releases its queued updates", () => {
  const { a, b } = room();

  b.block(true);
  a.send(100, 1);
  expect(vi.getTimerCount()).toBe(1);
  b.leave();
  expect(vi.getTimerCount(), "only the news of who is here").toBe(1);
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

  for (let i = 0; i < limits.burst; i += 1) {
    expect(a.receive("{")).toBe(true);
  }

  expect(a.receive("{")).toBe(false);
});

test("a waiting position cannot outlive the sender's access", () => {
  const { b, visit } = room();
  const c = visit("cam", Date.now() + limits.everyMs * 2);

  vi.advanceTimersByTime(limits.everyMs);
  c.send(1, 1);
  c.send(2, 2);
  vi.advanceTimersByTime(limits.everyMs);
  expect(b.heard()).toMatchObject([{ sample: { at: [1, 1] } }]);
  expect(c.send(3, 3)).toBe(false);
});

test("everybody hears who is here, each writer once, and a short absence changes nothing", () => {
  const { a, b, visit } = room();

  expect(a.people()).toEqual([["ann"], ["ann", "ben"]]);
  expect(b.people()).toEqual([["ann", "ben"]]);

  const second = visit("ben");

  expect(second.people()).toEqual([["ann", "ben"]]);
  second.leave();
  b.leave();
  vi.advanceTimersByTime(limits.goneMs - 1);
  visit("ben");
  vi.advanceTimersByTime(limits.goneMs);
  expect(a.people()).toHaveLength(2);
});

test("a person who leaves is gone for the others, and a stalled page hears it later", () => {
  const { a, b, visit } = room();
  const c = visit("cem");

  c.block(true);
  b.leave();
  vi.advanceTimersByTime(limits.goneMs);
  expect(a.people().at(-1)).toEqual(["ann", "cem"]);
  expect(c.people().at(-1)).toEqual(["ann", "ben", "cem"]);
  c.block(false);
  vi.advanceTimersByTime(limits.goneMs);
  expect(c.people().at(-1)).toEqual(["ann", "cem"]);
  a.leave();
  c.leave();
  vi.advanceTimersByTime(limits.goneMs);
  expect(vi.getTimerCount()).toBe(0);
});

test("each person who leaves counts for two more seconds, whoever comes or goes meanwhile", () => {
  const { a, b, visit } = room();
  const c = visit("cem");

  b.leave();
  vi.advanceTimersByTime(limits.goneMs - 500);
  c.leave();
  visit("dee");
  expect(a.people().at(-1)).toEqual(["ann", "ben", "cem", "dee"]);
  vi.advanceTimersByTime(500);
  expect(a.people().at(-1)).toEqual(["ann", "cem", "dee"]);
  vi.advanceTimersByTime(limits.goneMs - 500);
  expect(a.people().at(-1)).toEqual(["ann", "dee"]);
  expect(vi.getTimerCount()).toBe(0);
});
