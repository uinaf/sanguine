import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { type BrowserTab, openDrawing } from "../src/browser/browser.ts";

const records = vi.hoisted(() => vi.fn(async (_id: string) => ({})));

vi.mock("../src/browser/device.ts", () => ({ newOpener: () => records }));

vi.mock("../src/drawing/open.ts", () => ({
  drawingOn: (tab: BrowserTab) => {
    tab.connect({ opened() {}, answered() {}, received() {}, closed() {} });
  },
}));

test("a drawing id separates device records without changing the server address", async () => {
  const sockets: Array<string> = [];
  vi.stubGlobal("reportError", vi.fn());
  vi.stubGlobal("location", { href: "https://example.org/" });
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), {
        headers: { "content-type": "application/wasm" },
      }),
  );
  vi.stubGlobal(
    "WebSocket",
    class extends EventTarget {
      constructor(url: URL) {
        super();
        sockets.push(url.href);
      }
    },
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const onChange = vi.fn();

  await openDrawing({ onChange, id: "room-2" });
  await openDrawing({ onChange, id: "room-3", url: "/shared/three" });
  expect(records.mock.calls.map(([id]) => id)).toEqual(["room-2", "room-3"]);
  expect(sockets).toEqual([
    "wss://example.org/sanguine/canvas/drawing",
    "wss://example.org/shared/three",
  ]);
});
