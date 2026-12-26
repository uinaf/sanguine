import { expect, test } from "vite-plus/test";

import { endOfAnswer, sendWhenOpen, withWireOf } from "../src/wire.ts";

test("the answer names what saved, refused or undecided means", () => {
  expect(endOfAnswer({ case: "saved", value: { position: 3 } })).toBe("saved");
  expect(endOfAnswer({ case: "refused", value: { reason: 3 } })).toBe("canvasFull");
  expect(endOfAnswer({ case: "forgotten", value: { upTo: 3 } })).toBe("forgotten");
  expect(endOfAnswer({ case: "cannotTell", value: {} })).toBe("cannotTell");
});

const made = {
  mark: 7,
  cards: 1,
  who: "timed" as const,
  at: 1000,
  end: "saved",
  ms: 120,
  sentMs: null,
  answeredMs: null,
  hasAgent: false,
};

test("a refusal on the wire wins over a client that settled the edit as saved", () => {
  const timed = withWireOf(made, 900, {
    sent: new Map([[7, 910]]),
    answered: new Map([[7, { at: 1050, end: "canvasFull" }]]),
  });

  expect(timed.end).toBe("canvasFull");
  expect(timed.ms).toBe(120);
  expect(timed.answeredMs).toBe(150);
  expect(timed.sentMs).toBe(10);
});

test("a closing socket leaves the first send time for the retry", () => {
  const sent: Array<Uint8Array> = [];
  const socket = { readyState: 2, OPEN: 1, send: (bytes: Uint8Array) => sent.push(bytes) };
  const bytes = new Uint8Array([1]);
  const skipped = sendWhenOpen(socket, bytes);

  expect(skipped).toBeNull();
  expect(sent).toEqual([]);
  socket.readyState = socket.OPEN;
  const before = performance.now();
  const retry = sendWhenOpen(socket, bytes);

  expect(retry).toBeGreaterThanOrEqual(before);
  expect(sent).toEqual([bytes]);
});

test("a save on the wire wins over a client that gave up on the edit", () => {
  const timed = withWireOf({ ...made, end: "refused" }, 900, {
    sent: new Map([[7, 910]]),
    answered: new Map([[7, { at: 960, end: "saved" }]]),
  });

  expect(timed.end).toBe("saved");
  expect(timed.answeredMs).toBe(60);
});

test("no answer on the wire leaves the edit open, whatever the client did", () => {
  const timed = withWireOf(made, 900, {
    sent: new Map([[7, 910]]),
    answered: new Map(),
  });

  expect(timed.end).toBe("open");
  expect(timed.answeredMs).toBeNull();
});

test("an edit that never went out stays unsent", () => {
  const timed = withWireOf({ ...made, end: "saved" }, 900, {
    sent: new Map(),
    answered: new Map(),
  });

  expect(timed.end).toBe("open");
  expect(timed.sentMs).toBeNull();
  expect(timed.answeredMs).toBeNull();
});
