import {
  decodeServerMessage,
  encodeClientMessage,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import {
  holdObjects,
  openEdits,
  pageBytes,
  protocol,
  stopPlaces,
} from "@sanguine.build/proto/protocol";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { eventually, openWorld } from "../../room/test/harness.ts";
import {
  holdObjects as roomHoldObjects,
  openEdits as roomOpenEdits,
  stopPlaces as roomStopPlaces,
} from "../../room/src/budget.ts";
import { openTab } from "../src/browser/browser.ts";
import { holdObjects as clientHoldObjects, places } from "../src/budget.ts";
import { openOn } from "../src/inside.ts";
import { newDevice, newWires } from "./harness.ts";
import { Plan } from "./plan.ts";

vi.mock("../src/browser/device.ts", () => ({
  newOpener: () => async () => ({
    device: {},
    closedTabs: { free: async () => {} },
  }),
}));

test("the client and room share the protocol and its limits", async () => {
  expect({ protocol, pageBytes, openEdits, stopPlaces, holdObjects }).toEqual({
    protocol: 7,
    pageBytes: 16,
    openEdits: 64,
    stopPlaces: 4,
    holdObjects: 100,
  });
  expect(places).toEqual({ edits: openEdits, requests: stopPlaces, questions: 16 });
  expect([clientHoldObjects, roomHoldObjects]).toEqual([holdObjects, holdObjects]);
  expect([roomOpenEdits, roomStopPlaces]).toEqual([openEdits, stopPlaces]);

  const wires = newWires(newDevice());
  const canvas = await openOn(Plan, "plan", wires.tab);

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const hello = (await wires.line(0)).said[0]?.kind;

  expect(hello?.case).toBe("hello");
  expect(hello?.case === "hello" ? hello.value.protocol : undefined).toBe(protocol);
});

test("the browser makes page names of the shared size", async () => {
  const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const compiling = vi.spyOn(WebAssembly, "compileStreaming").mockResolvedValue(module);

  vi.stubGlobal("location", { href: "http://localhost/" });
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), {
        headers: { "content-type": "application/wasm" },
      }),
  );
  onTestFinished(() => {
    compiling.mockRestore();
    vi.unstubAllGlobals();
  });

  const tab = await openTab({ url: "/canvas", id: "protocol", report: () => {} });

  onTestFinished(() => tab.close());
  expect(tab.newName()).toHaveLength(pageBytes);
});

test("the room accepts the shared protocol and page size", async () => {
  const here = openWorld();
  const heard: Array<ServerMessageKind | "closed"> = [];

  const seat = here.rooms.join("canvas", {
    sender: { id: "ann" },
    send: (bytes) => {
      const message = decodeServerMessage(bytes);

      if (message.ok) {
        heard.push(message.value.kind);
      }
    },
    close: () => {
      heard.push("closed");
    },
  });

  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: {
        protocol,
        clientId: "",
        historyId: "",
        position: 0,
        pass: "",
        page: new Uint8Array(pageBytes),
      },
    },
  });

  if (!hello.ok) {
    throw new Error("the schema refuses the hello");
  }

  seat.receive(hello.bytes);
  await eventually("the welcome", () =>
    heard.some((kind) => kind !== "closed" && kind.case === "welcome"),
  );
  expect(heard.filter((kind) => kind === "closed" || kind.case === "reconnect")).toEqual([]);
});
