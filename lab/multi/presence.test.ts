import { expect, test, vi } from "vite-plus/test";
import { presence } from "./presence.ts";
import { staleMs } from "./limits.ts";

test("presence parses only new or changed ink and forgets departed marks", () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      close() {}
    },
  );
  vi.stubGlobal("window", new EventTarget());
  const live = presence({ addEventListener() {}, append() {}, getScreenCTM: () => null });
  const first = { id: "a", writer: "Ann", ink: JSON.stringify({ stroke: crypto.randomUUID() }) };
  const next = { ...first, ink: JSON.stringify({ stroke: crypto.randomUUID() }) };
  const parse = vi.spyOn(JSON, "parse");

  try {
    live.reconcile([first]);
    live.reconcile([{ ...first }]);
    live.reconcile([next]);
    live.reconcile([]);
    live.reconcile([next]);
    expect(parse.mock.calls.map(([ink]) => ink)).toEqual([first.ink, next.ink, next.ink]);
  } finally {
    parse.mockRestore();
    live.leave();
    vi.unstubAllGlobals();
  }
});

test("presence reconnects after two failed handshakes and stops on leave", () => {
  vi.useFakeTimers();
  const sockets: Array<Socket> = [];

  class Socket {
    onclose?: () => void;
    constructor() {
      sockets.push(this);
    }
    close() {
      this.onclose?.();
    }
  }

  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("window", new EventTarget());
  const live = presence({ addEventListener() {}, append() {}, getScreenCTM: () => null });

  try {
    for (const attempt of [1, 2]) {
      sockets.at(-1)?.close();
      expect(sockets).toHaveLength(attempt);
      vi.advanceTimersByTime(staleMs);
      expect(sockets).toHaveLength(attempt + 1);
    }
  } finally {
    live.leave();
    vi.advanceTimersByTime(staleMs);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }

  expect(sockets).toHaveLength(3);
});
