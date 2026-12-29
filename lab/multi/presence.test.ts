import { expect, test, vi } from "vite-plus/test";
import { presence } from "./presence.ts";
import { staleMs } from "./limits.ts";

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
