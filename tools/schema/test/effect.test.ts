import assert from "node:assert/strict";
import { glob, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { looseObject, optional, parse, record, string } from "valibot";
import { test } from "vite-plus/test";
import { effectOf, jsonSchemaTakes, readJson } from "./json.ts";

const root = resolve(import.meta.dirname, "../../..");
const types = dirname(fileURLToPath(import.meta.resolve("effect")));

const tagsOf = (declarations: string, name: string): ReadonlyArray<string> => {
  const found = declarations.matchAll(
    new RegExp(
      `^(?:export (?:declare )?(?:const|function|interface|type) ${name}|\\w+ as ${name})\\b`,
      "gmu",
    ),
  );

  return [...found].flatMap(({ index }) => {
    const before = declarations.slice(0, index).trimEnd();
    const doc = before.endsWith("*/") ? before.slice(before.lastIndexOf("/**")) : "";

    return /^export /mu.test(doc) || doc === ""
      ? []
      : [/@stability (?<tag>\w+)/u.exec(doc)?.groups?.["tag"] ?? "untagged"];
  });
};

const usesOf = async (path: string): Promise<ReadonlyArray<readonly [string, string]>> => {
  const source = await readFile(join(root, path), "utf8");
  const [, modules = ""] = /import (?:type )?\{([^}]*)\} from "effect";/u.exec(source) ?? [];

  return modules.split(",").flatMap((item) => {
    const module = item.trim();

    return module === ""
      ? []
      : [...source.matchAll(new RegExp(`\\b${module}\\.(?<name>\\w+)`, "gu"))].map(
          ({ groups }) => [module, groups?.["name"] ?? ""] as const,
        );
  });
};

const unstable = async (
  uses: ReadonlyArray<readonly [string, string]>,
): Promise<ReadonlyArray<string>> => {
  const found: Array<string> = [];

  for (const [module, name] of new Map(uses.map((use) => [use.join("."), use])).values()) {
    const tags = tagsOf(await readFile(join(types, `${module}.d.ts`), "utf8"), name);

    if (tags.length === 0 || tags.some((tag) => tag !== "stable")) {
      found.push(`${module}.${name}: ${tags.join()}`);
    }
  }

  return found;
};

test("the Effect Schemas use only stable exports of Effect", async () => {
  const uses = [
    ...(await usesOf("proto/effect/ts/schema.ts")),
    ...(await usesOf("proto/effect/gen/v1.ts")),
  ];

  assert.ok(new Set(uses.map((use) => use.join("."))).size > 12);
  assert.deepEqual(await unstable(uses), []);
});

test("the SDK for Effect uses only stable exports of Effect, and no other entry", async () => {
  const uses: Array<readonly [string, string]> = [];

  for await (const path of glob("packages/effect/src/**/*.ts", { cwd: root })) {
    const source = await readFile(join(root, path), "utf8");

    assert.doesNotMatch(source, /"(?:effect\/|@effect\/)/u);
    uses.push(...(await usesOf(path)));
  }

  assert.ok(new Set(uses.map((use) => use.join("."))).size > 12);
  assert.deepEqual(await unstable(uses), []);
});

test("an export that is not stable or not there is found", async () => {
  assert.deepEqual(
    await unstable([
      ["Schema", "String"],
      ["Schema", "nothingLikeThis"],
      ["Stream", "limitBytes"],
    ]),
    ["Schema.nothingLikeThis: ", "Stream.limitBytes: unstable"],
  );
});

const names = optional(record(string(), string()), {});

const manifest = looseObject({
  dependencies: names,
  peerDependencies: names,
  optionalDependencies: names,
});

test("only the packages for Effect and the demo of both SDKs bring Effect along", async () => {
  const found: Array<string> = [];

  for await (const path of glob("**/package.json", {
    cwd: root,
    exclude: (name) => /(?:^|\/)(?:node_modules|dist|\.[^/]+)$/u.test(name),
  })) {
    const text = await readFile(join(root, path), "utf8");
    const read = parse(manifest, JSON.parse(text));

    if (
      "effect" in { ...read.dependencies, ...read.peerDependencies, ...read.optionalDependencies }
    ) {
      found.push(path);
    }
  }

  assert.deepEqual(found.toSorted(), [
    "examples/main-demo/package.json",
    "packages/effect/package.json",
    "proto/effect/package.json",
  ]);
});

const value = '{"kind":{"case":"flag","value":true}}';

const editWith = (field: string): string =>
  `{"changes":[{"kind":{"case":"setField","value":{"objectId":"o","field":${field}}}}],"run":0}`;

const refused: ReadonlyArray<readonly [what: string, field: string, why: string]> = [
  [
    "a key that the protocol does not have",
    `{"name":"n","value":${value},"nmae":"m"}`,
    'The protocol has no such key\n  at ["changes"][0]["kind"]["value"]["field"]["nmae"]',
  ],
  [
    "a name that is too long",
    `{"name":"${"x".repeat(65)}","value":${value}}`,
    'Expected text of 1 to 64 bytes in UTF-8\n  at ["changes"][0]["kind"]["value"]["field"]["name"]',
  ],
  [
    "a null",
    `{"name":"n","value":null}`,
    'Expected Value\n  at ["changes"][0]["kind"]["value"]["field"]["value"]',
  ],
];

for (const [what, field, why] of refused) {
  test(`${what} is refused with its place`, () => {
    const json = readJson(editWith(field));
    assert.equal(jsonSchemaTakes("EditContent", json), false);
    assert.deepEqual(effectOf("EditContent").fromJson(json), { ok: false, why });
  });
}

test("what the codec alone can count is refused with its reason", () => {
  const change = '{"kind":{"case":"unknown"},"seenUpTo":0}';
  const field = `{"name":"n","value":{"kind":{"case":"unknown"}}}`;
  const create = `{"kind":{"case":"create","value":{"objectId":"o","type":"t","place":{"parentId":"","order":"gA=="},"point":{"x":0,"y":0},"fields":[${Array(1014).fill(field).join()}]}},"seenUpTo":0}`;
  const changes = [...Array(4).fill(create), ...Array(17).fill(change)].join();

  const json = readJson(
    `{"changes":[${changes}],"run":0,"countsIn":"","madeIn":"history","madeAt":0,"random":"AAAAAAAAAAAAAAAAAAAAAA=="}`,
  );

  assert.deepEqual(effectOf("EditContent").fromJson(json), {
    ok: false,
    why: "the codec refuses it: too_many in EditContent",
  });
});
