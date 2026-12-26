import { setTimeout as sleep } from "node:timers/promises";

import { openCore } from "@sanguine.build/core";
import { defineCanvas } from "@sanguine.build/core/define";

import { readBuilt } from "../../../tools/built.ts";
import { openOn } from "../src/inside.ts";

const say = (line: string) => {
  process.stdout.write(`${line}\n`);
};

const module = await WebAssembly.compile(await readBuilt("core"));

const canvas = await openOn(defineCanvas("plan", { nodes: [] }), "plan", {
  openCore: () => openCore(module),
  device: { load: () => Promise.resolve(undefined), keep: () => Promise.resolve() },
  clock: {
    now: () => performance.now(),
    sleep: (ms, signal) => sleep(ms, undefined, { signal }).catch(() => {}),
  },
  connect: () => ({ send: () => {}, close: () => {} }),
  digest: () => Promise.resolve(new Uint8Array(32)),
  random: () => 0,
  newName: () => new Uint8Array(16),
  report: ({ message }) => {
    say(message);
  },
});

await canvas[Symbol.asyncDispose]();

void canvas.edit([]);

void canvas.sendAgain("none");

await sleep(10);

say("still here");

if (process.argv[2] === "waits") {
  try {
    await canvas.loaded;
  } catch (error) {
    say(Error.isError(error) ? error.message : "no error");
  }
}
