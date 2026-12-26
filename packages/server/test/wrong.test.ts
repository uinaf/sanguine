import { defineCanvas, defineNode } from "@sanguine.build/core/define";
import { expect, test } from "vite-plus/test";

import { type LocalServerOptions, startLocalServer, type Storage } from "../src/start.ts";

const Task = defineNode("task", { fields: {}, size: { width: 1, height: 1 } });
const Plan = defineCanvas("plan", { nodes: [Task] });

const canvases: LocalServerOptions["canvases"] = [Plan];

const wrong = [
  // @ts-expect-error a server needs a canvas
  () => startLocalServer({ canvases: [] }),
  // @ts-expect-error a node is no canvas
  () => startLocalServer({ canvases: [Task] }),
  // @ts-expect-error a name alone keeps nothing
  () => startLocalServer({ canvases, storage: "postgres" }),
  // @ts-expect-error nobody can open this storage
  () => startLocalServer({ canvases, storage: { name: "mine" } }),
  (storage: Storage) =>
    // @ts-expect-error one server keeps its canvases in one place
    startLocalServer({ canvases, storage, file: "canvas.db" }),
];

test("wrong uses of the local server do not compile", () => {
  expect(wrong).toHaveLength(5);
});
