import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { type InferOutput, object, optional, parse, record, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { newDevice, newWires } from "../../client/test/harness.ts";
import { Plan as PromisePlan } from "../../client/test/plan.ts";
import type { Now } from "../src/effect.ts";
import { newClient, openIn, Plan as EffectPlan } from "./live.ts";

const promiseKeys = [
  "canvas",
  "drop",
  "edit",
  "get",
  "hold",
  "id",
  "initialize",
  "leftOut",
  "list",
  "loaded",
  "runs",
  "saveState",
  "sendAgain",
  "stop",
  "subscribe",
  "undo",
  "unsaved",
  "you",
];

const effectKeys = [
  "canvas",
  "drop",
  "edit",
  "get",
  "hold",
  "id",
  "initialize",
  "leftOut",
  "list",
  "loaded",
  "sendAgain",
  "stop",
  "undo",
  "watch",
];

const promiseOnly = ["runs", "saveState", "subscribe", "unsaved", "you"];
const effectOnly = ["watch"];
const nowKeys = ["get", "leftOut", "list", "runs", "saveState", "unsaved", "you"];

test("the two adapters expose the same live canvas surface, with explicit differences", async () => {
  const wires = newWires(newDevice());
  const promise = await openOn(PromisePlan, "plan", wires.tab);
  const effect = await openIn(EffectPlan, newClient().layer);

  onTestFinished(() => promise[Symbol.asyncDispose]());

  expect(Object.keys(promise).toSorted()).toEqual(promiseKeys);
  expect(Object.keys(effect.canvas).toSorted()).toEqual(effectKeys);
  expect(
    Object.keys(promise)
      .filter((key) => !effectKeys.includes(key))
      .toSorted(),
  ).toEqual(promiseOnly);
  expect(Object.keys(effect.canvas).filter((key) => !promiseKeys.includes(key))).toEqual(
    effectOnly,
  );
  expect(Object.hasOwn(promise, Symbol.asyncDispose)).toBe(true);
  expect(Object.hasOwn(effect.canvas, Symbol.asyncDispose)).toBe(false);

  type Keys = keyof Now<typeof EffectPlan>;

  const readers: Record<Keys, true> = {
    get: true,
    leftOut: true,
    list: true,
    runs: true,
    saveState: true,
    unsaved: true,
    you: true,
  };

  expect(Object.keys(readers).toSorted()).toEqual(nowKeys);

  for (const key of nowKeys) {
    expect(key in promise, key).toBe(true);
  }
});

test("both SDKs expose the definition, canvas and agent entry points", async () => {
  const effect = await import("../src/effect.ts");
  const browser = await import("../../client/src/browser/browser.ts");
  const agent = await import("../../client/src/agent.ts");
  const define = await import("@sanguine.build/core/define");

  const pairs = [
    ["openCanvas", effect.openCanvas, browser.openCanvas],
    ["defineAgent", effect.defineAgent, agent.defineAgent],
    ["defineNode", effect.defineNode, define.defineNode],
    ["defineCanvas", effect.defineCanvas, define.defineCanvas],
    ["field", effect.field, define.field],
  ] as const;

  for (const [name, one, other] of pairs) {
    expect(one, name).toBeDefined();
    expect(other, name).toBeDefined();
  }
});

const Manifest = object({
  name: string(),
  dependencies: optional(record(string(), string())),
  optionalDependencies: optional(record(string(), string())),
  peerDependencies: optional(record(string(), string())),
  devDependencies: optional(record(string(), string())),
});

type Manifest = InferOutput<typeof Manifest>;

const root = join(import.meta.dirname, "../../..");

async function manifests(): Promise<ReadonlyMap<string, Manifest & { readonly dir: string }>> {
  const found = new Map<string, Manifest & { readonly dir: string }>();
  const folders = glob(["packages/*/package.json", "proto/package.json"], { cwd: root });

  for await (const file of folders) {
    const manifest = parse(Manifest, JSON.parse(await readFile(join(root, file), "utf8")));

    found.set(manifest.name, { ...manifest, dir: file.replace(/\/package\.json$/u, "") });
  }

  return found;
}

test("the Promise install does not depend on or import Effect", async () => {
  const all = await manifests();
  const start = all.get("@sanguine.build/client");

  expect(start).toBeDefined();

  const seen = new Set<string>();
  const queue = ["@sanguine.build/client"];

  while (queue.length > 0) {
    const name = queue.pop() ?? "";

    if (seen.has(name)) {
      continue;
    }

    seen.add(name);

    const found = all.get(name);

    if (found === undefined) {
      continue;
    }

    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"] as const) {
      for (const dependency of Object.keys(found[field] ?? {})) {
        expect(dependency, `${name} ${field}`).not.toMatch(/(?:^|\/)effect$/u);

        if (all.has(dependency)) {
          queue.push(dependency);
        }
      }
    }

    for await (const file of glob(["src/**/*.ts", "ts/**/*.ts", "gen/**/*.ts"], {
      cwd: join(root, found.dir),
    })) {
      const code = await readFile(join(root, found.dir, file), "utf8");

      expect(
        /(?:from\s+|import\s*\(\s*)["'](?:effect(?:\/[^"']*)?|@sanguine\.build\/effect(?:\/[^"']*)?)["']/u.test(
          code,
        ),
        `${found.dir}/${file}`,
      ).toBe(false);
    }
  }

  expect([...seen].toSorted()).toEqual([
    "@sanguine.build/client",
    "@sanguine.build/core",
    "@sanguine.build/proto",
  ]);
});
