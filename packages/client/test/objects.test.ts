import type { Agent, Author, Value, ValueKind } from "@sanguine.build/proto/v1";
import { type Core, CoreTrapped } from "@sanguine.build/core";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";

import {
  type Changes,
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
} from "../../core/gen/core.ts";
import {
  bytesOf,
  create,
  created,
  deleted,
  edit,
  entry,
  fieldSet,
  load,
  newCore,
  object,
  plainFields,
  preview,
  set,
  shownObjects,
  tell,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import type { Difference, WrittenObject } from "../src/client.ts";
import { isEqual, newObjects } from "../src/objects.ts";
import {
  entries,
  liveTab,
  type LiveTab,
  newDevice,
  newTab,
  refused,
  welcome,
  work,
} from "./harness.ts";

const root = join(import.meta.dirname, "../../..");

const byBob = (number: number, ...changes: Parameters<typeof entry>[2]) =>
  bytesOf(entry(`B${number}/x`, "bob", changes));

const say = ({ changed, appeared, went }: Difference): string =>
  [
    ...[...changed].map((id) => `${id} changed`),
    ...[...appeared].map((id) => `${id} appeared`),
    ...[...went].map((id) => `${id} went`),
  ].join(", ") || "nothing";

const plain = (objects: Iterable<Parameters<typeof plainFields>[0]>) =>
  Object.fromEntries([...objects].map(plainFields));

function newReader({ client, watchers }: Pick<LiveTab, "client" | "watchers">) {
  const copy = new Map(client.picture().objects);
  const heard: Array<string> = [];

  watchers.push((news) => {
    heard.push(say(news));

    for (const id of [...news.changed, ...news.appeared]) {
      const now = client.picture().objects.get(id);

      if (now !== undefined) {
        copy.set(id, now);
      }
    }

    for (const id of news.went) {
      copy.delete(id);
    }
  });

  return {
    copy,
    hears: () => heard.splice(0).filter((each) => each !== "nothing"),
  };
}

function rememberCores(change: (core: Core) => Core = (core) => core) {
  const cores: Array<Core> = [];

  return {
    cores,
    open: async () => {
      const core = change(await newCore());

      cores.push(core);

      return core;
    },
  };
}

function encoded(kind: Parameters<typeof encodeCoreOutput>[0]["kind"]): Uint8Array {
  const output = encodeCoreOutput({ kind });

  if (!output.ok) {
    throw new Error(`the test made a wrong output: ${output.refusal.field}`);
  }

  return output.bytes;
}

type Stop = "traps" | "gives a fault" | "gives bytes that nobody can read";

function cut(core: Core, plan: { stop: Stop | undefined }): Core {
  let pages: Array<Changes> = [];

  function read(after: number): Array<Changes> {
    const whole: Array<Changes> = [];

    for (;;) {
      const input = encodeCoreInput({
        kind: { case: "changes", value: { after, page: whole.length } },
      });

      const output = decodeCoreOutput(core.step(input.ok ? input.bytes : new Uint8Array()));

      if (!output.ok || output.value.kind.case !== "changes") {
        throw new Error("the core does not say what changed");
      }

      whole.push(output.value.kind.value);

      if (!output.value.kind.value.more) {
        break;
      }
    }

    const [first] = whole;

    if (first === undefined) {
      return [];
    }

    const parts = [
      ...whole.flatMap(({ objects }) =>
        objects.map((each) => ({ ...first, objects: [each], removedIds: [] })),
      ),
      ...whole.flatMap(({ removedIds }) =>
        removedIds.map((id) => ({ ...first, objects: [], removedIds: [id] })),
      ),
    ];

    return (parts.length === 0 ? [first] : parts).map((part, index) => ({
      ...part,
      more: index < parts.length - 1,
    }));
  }

  return {
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (!input.ok || input.value.kind.case !== "changes") {
        return core.step(bytes);
      }

      const { after, page } = input.value.kind.value;

      if (page === 0) {
        pages = read(after);
      }

      const { stop } = plan;

      if (page === 1 && stop !== undefined) {
        plan.stop = undefined;

        switch (stop) {
          case "traps":
            throw new CoreTrapped("planted");
          case "gives a fault":
            return encoded({ case: "fault", value: 7 });
          case "gives bytes that nobody can read":
            return new Uint8Array([255, 255]);
        }
      }

      const now = pages[page];

      if (now === undefined) {
        throw new Error(`the client asks for page ${page} of ${pages.length}`);
      }

      return encoded({ case: "changes", value: now });
    },
  };
}

test("the picture has what the core shows after each step, and names each difference once", async () => {
  const { cores, open } = rememberCores();
  const tab = await liveTab(newDevice(), open);
  const { client, server } = tab;
  const reader = newReader(tab);

  const steps: ReadonlyArray<
    [what: string, step: () => Promise<void> | void, news: Array<string>]
  > = [
    ["an own move", () => client.add(work([set("card", "x", 64)])), ["card changed"]],
    ["an own new card", () => client.add(work([create("pin", { x: 1 })])), ["pin appeared"]],
    [
      "another card by bob",
      () => {
        server.tell(entries(1, byBob(1, created("note", { x: 5 }))));
      },
      ["note appeared"],
    ],
    [
      "the refusal of the new card",
      () => {
        server.tell(refused(2, "objectExists"));
      },
      ["pin went"],
    ],
    [
      "a move of the same card by bob, under the own one",
      () => {
        server.tell(entries(2, byBob(2, fieldSet("card", "x", 7, 0, "ann"))));
      },
      [],
    ],
    [
      "the refusal of the own move",
      () => {
        server.tell(refused(1, "objectMissing"));
      },
      ["card changed"],
    ],
    [
      "the end of a card",
      () => {
        server.tell(
          entries(3, byBob(3, deleted(object("note", { x: [5, "bob"] }, "card", "bob")))),
        );
      },
      ["note went"],
    ],
  ];

  for (const [what, step, news] of steps) {
    await step();
    await settle();

    const [core] = cores;

    expect(reader.hears(), what).toEqual(news);
    expect(plain(client.picture().objects.values()), what).toEqual(
      plain(core === undefined ? [] : shownObjects(core)),
    );
    expect(reader.copy, what).toEqual(new Map(client.picture().objects));
  }

  expect(tab.problems).toEqual([]);
});

test("a changed object is a new value, and all others stay the same value", async () => {
  const { client, server } = await liveTab();

  server.tell(entries(1, byBob(1, created("note", { x: 5 }))));
  await settle();

  const { objects } = client.picture();
  const [card, note] = [objects.get("card"), objects.get("note")];
  const before = structuredClone(card);

  await client.add(work([set("card", "x", 64)]));
  expect(client.picture().objects === objects ? "the same map" : "another map").toBe(
    "the same map",
  );
  expect(objects.get("card") === card ? "the same value" : "a new value").toBe("a new value");
  expect(card, "the old value").toEqual(before);
  expect(objects.get("note") === note ? "the same value" : "a new value").toBe("the same value");

  const mine = objects.get("card");

  await client.add(work([set("card", "x", 64)]));
  expect(objects.get("card") === mine ? "the same value" : "a new value", "the same move").toBe(
    "the same value",
  );
});

test("the map cannot be written to, says its type", async () => {
  const folder = await mkdtemp(join(root, "packages/client/node_modules/types-"));

  try {
    await writeFile(
      join(folder, "write.ts"),
      `import type { Client } from "../../src/client.ts";
declare const client: Client;
client.picture().objects.clear();
`,
    );
    await writeFile(
      join(folder, "tsconfig.json"),
      JSON.stringify({ extends: join(root, "tsconfig.json"), include: ["write.ts"] }),
    );

    const said = await new Promise<string>((resolve) => {
      execFile(
        join(root, "node_modules/.bin/tsc"),
        ["--noEmit", "--pretty", "false", "--project", folder],
        (_, output) => {
          resolve(output);
        },
      );
    });

    expect(/write\.ts.*error \w+: (.*)/u.exec(said)?.[1] ?? "it compiles").toBe(
      "Property 'clear' does not exist on type 'ReadonlyMap<string, WrittenObject>'.",
    );
  } finally {
    await rm(folder, { recursive: true });
  }
});

test.each<Stop>(["traps", "gives a fault", "gives bytes that nobody can read"])(
  "a core that %s between two pages changes nothing on the screen",
  async (stop) => {
    const plan: { stop: Stop | undefined } = { stop: undefined };
    const { open } = rememberCores((core) => cut(core, plan));
    const tab = await liveTab(newDevice(), open);
    const { client, clock, server } = tab;

    const log = [
      byBob(1, created("note", { x: 5 }), created("pin", { x: 6 })),
      byBob(2, fieldSet("card", "x", 7, 0, "ann"), fieldSet("note", "x", 8, 5, "bob")),
    ];

    server.tell(entries(1, ...log.slice(0, 1)));
    await settle();

    const reader = newReader(tab);
    const before = [...client.picture().objects];

    plan.stop = stop;
    server.tell(entries(2, ...log.slice(1)));
    await settle();
    expect(server.state, "after the stop").toBe("closed");
    expect([...client.picture().objects], "after the stop").toEqual(before);
    expect(reader.hears(), "after the stop").toEqual([]);
    clock.pass(patience.longestPauseMs);

    const again = await tab.line(1);

    again.tell(welcome(3));
    again.tell(entries(0, bytesOf(entry("S1/s", "ann", [created("card", { x: 0 })])), ...log));
    await settle();
    expect(reader.hears(), "with a new core").toEqual(["card changed, note changed"]);
    expect(tab.shows()).toEqual({ card: { x: 7 }, note: { x: 8 }, pin: { x: 6 } });
    expect(client.picture().objects.get("pin")).toBe(new Map(before).get("pin"));
  },
);

test("another history names exactly what differs", async () => {
  const tab = await liveTab();
  const { clock, server } = tab;

  server.tell(entries(1, byBob(1, created("note", { x: 5 }), created("pin", { x: 6 }))));
  await settle();

  const reader = newReader(tab);

  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await tab.line(1);

  again.tell({
    case: "welcome",
    value: { clientId: "A", historyId: "another", position: 1, you: { id: "ann" }, unreadUpTo: 0 },
  });
  again.tell(
    entries(
      0,
      byBob(1, created("note", { x: 5 }), created("card", { x: 0 }), created("new", { x: 1 })),
    ),
  );
  await settle();
  expect(reader.hears()).toEqual(["card changed, new appeared, pin went"]);
  expect(tab.shows()).toEqual({ card: { x: 0 }, note: { x: 5 }, new: { x: 1 } });
});

test("a picture of more than one page of the real core comes at once", async () => {
  const long = "x".repeat(60_000);
  const count = 90;
  const tab = await newTab(newDevice());
  const line = await tab.line(0);
  const reader = newReader(tab);

  line.tell(welcome(count));

  for (let index = 0; index < count; index += 1) {
    line.tell(entries(index, byBob(index + 1, created(`card${index}`, { text: long }))));
  }

  await settle();
  await settle();
  expect(tab.client.picture().objects.size).toBe(count);
  expect(reader.hears().map((each) => each.split(", ").length)).toEqual([count]);
});

test("after an answer that stopped, the next one still has what the first had", async () => {
  const plan: { stop: Stop | undefined } = { stop: undefined };
  const core = cut(await newCore(), plan);
  const { all, follow, takeDifference } = newObjects();

  tell(core, load(0, byBob(1, created("card", { x: 0 }), created("note", { x: 5 }))));
  follow(core);
  takeDifference();
  tell(core, load(1, byBob(2, fieldSet("card", "x", 1, 0, "bob"), created("pin", { x: 6 }))));
  plan.stop = "gives a fault";
  expect(() => {
    follow(core);
  }).toThrow();
  expect(say(takeDifference()), "after the stop").toBe("nothing");
  follow(core);
  expect(say(takeDifference()), "asked again").toBe("card changed, pin appeared");
  expect(plain(all.values())).toEqual({ card: { x: 1 }, note: { x: 5 }, pin: { x: 6 } });
});

test.each([false, true])(
  "confirmed changes wait for the whole preview, interrupted: %s",
  async (interrupt) => {
    const plan: { stop: Stop | undefined } = { stop: undefined };
    const core = cut(await newCore(), plan);
    const { all, follow, stage, takeDifference } = newObjects();
    tell(core, load(0, byBob(1, created("card", { x: 0 }))));
    follow(core);
    takeDifference();
    tell(core, load(1, byBob(2, created("peer", { x: 1 }))));
    const saved = stage(core);
    tell(core, preview(edit("A1/x", "ann", [set("card", "x", 64), create("mine", { x: 2 })])));

    if (interrupt) {
      plan.stop = "gives a fault";
      expect(() => follow(core)).toThrow();
    }

    expect(plain(all.values())).toEqual({ card: { x: 0 } });
    expect(say(takeDifference())).toBe("nothing");
    follow(core);
    expect(plain(saved.values())).toEqual({ card: { x: 0 }, peer: { x: 1 } });
    expect(plain(all.values())).toEqual({ card: { x: 64 }, peer: { x: 1 }, mine: { x: 2 } });
    const diff = takeDifference();
    expect([...diff.changed]).toEqual(["card"]);
    expect([...diff.appeared].sort()).toEqual(["mine", "peer"]);
  },
);

test("a failed second staging cannot hide a newer peer change", async () => {
  const plan: { stop: Stop | undefined } = { stop: undefined };
  const core = cut(await newCore(), plan);
  const { all, follow, stage } = newObjects();
  follow(core);
  tell(core, load(0, byBob(1, created("first", { x: 1 }))));
  stage(core);
  tell(core, load(1, byBob(2, created("second", { x: 2 }))));
  plan.stop = "gives a fault";
  expect(() => stage(core)).toThrow();
  expect(all.size).toBe(0);
  follow(core);
  expect(plain(all.values())).toEqual({ first: { x: 1 }, second: { x: 2 } });
});

test("a preview interrupted before its last page keeps the staged peer on a partial retry", async () => {
  const core = await newCore();
  const { all, follow, stage } = newObjects();
  let stop = true;
  let whole = true;

  const interrupted = {
    ...core,
    step(bytes: Uint8Array) {
      const input = decodeCoreInput(bytes);

      if (
        stop &&
        input.ok &&
        input.value.kind.case === "changes" &&
        input.value.kind.value.page === 1
      ) {
        throw new Error("stopped before page two");
      }

      const result = core.step(bytes);
      const output = decodeCoreOutput(result);

      if (output.ok && output.value.kind.case === "changes") {
        whole = output.value.kind.value.whole;
      }

      return result;
    },
  };

  follow(interrupted);
  tell(core, load(0, byBob(1, created("peer", { x: 1 }))));
  stage(interrupted);
  const text = "x".repeat(60_000);

  const edits = Array.from({ length: 90 }, (_, i) =>
    edit(`A${i + 1}/x`, "ann", [create(`mine${i}`, { text })]),
  );

  tell(core, preview(...edits));
  expect(() => follow(interrupted)).toThrow("stopped before page two");
  expect(all.size).toBe(0);
  stop = false;
  follow(interrupted);
  expect(whole).toBe(false);
  expect(all.has("peer")).toBe(true);
  expect(all.size).toBe(91);
});

test("two answers before the page hears make one difference", async () => {
  const core = await newCore();
  const { all, follow, takeDifference } = newObjects();

  const takes = (input: Parameters<typeof tell>[1]) => {
    tell(core, input);
    follow(core);
  };

  takes(load(0, byBob(1, created("card", { x: 0 }), created("note", { x: 5 }))));
  expect(say(takeDifference())).toBe("card appeared, note appeared");

  const card = all.get("card");

  takes(load(1, byBob(2, created("pin", { x: 1 }), created("short", { x: 1 }))));
  takes(load(2, byBob(3, fieldSet("note", "x", 6, 5, "bob"))));
  takes(load(3, byBob(4, deleted(object("short", { x: [1, "bob"] }, "card", "bob")))));
  takes(load(4, byBob(5, fieldSet("card", "x", 9, 0, "bob"))));
  takes(load(5, byBob(6, fieldSet("card", "x", 0, 9, "bob"))));
  expect(say(takeDifference())).toBe("note changed, pin appeared");
  expect(all.get("card") === card ? "the same value" : "a new value").toBe("the same value");
  takes(preview());
  expect(say(takeDifference())).toBe("nothing");
});

const bytes = (...each: ReadonlyArray<number>) => new Uint8Array(each);

type WrittenField = WrittenObject["fields"][number];

const field: WrittenField = {
  ...{ name: "x", value: { kind: { case: "whole", value: 1 } }, writer: { id: "ann" } },
};

const card: WrittenObject = {
  ...{ id: "card", type: "card", fields: [field] },
  ...{ place: { parentId: "", order: Uint8Array.of(128) }, placeWriter: { id: "ann" } },
  ...{ point: { x: 1, y: 2 }, pointWriter: { id: "ann" } },
};

const withField = (change: Partial<WrittenField>): WrittenObject => ({
  ...card,
  fields: [{ ...field, ...change }],
});

const withKind = (kind: ValueKind) => withField({ value: { kind } });

const withAgent = (change: Partial<Agent>) =>
  withField({ writer: { id: "ann", agent: { run: 4, personId: "ann", ...change } } });

type Pairs<T> = { readonly [Name in keyof Required<T>]: readonly [WrittenObject, WrittenObject] };

const pairs: {
  readonly object: Pairs<WrittenObject>;
  readonly field: Pairs<WrittenField>;
  readonly writer: Pairs<Author>;
  readonly agent: Pairs<Agent>;
  readonly value: Pairs<Value>;
  readonly kind: Readonly<Record<ValueKind["case"], readonly [WrittenObject, WrittenObject]>>;
  readonly detail: Readonly<Record<string, readonly [WrittenObject, WrittenObject]>>;
} = {
  object: {
    id: [card, { ...card, id: "note" }],
    type: [card, { ...card, type: "note" }],
    fields: [card, { ...card, fields: [field, { ...field, name: "y" }] }],
    place: [card, { ...card, place: { ...card.place, parentId: "group" } }],
    placeWriter: [card, { ...card, placeWriter: { id: "bob" } }],
    point: [card, { ...card, point: { ...card.point, x: 2 } }],
    pointWriter: [card, { ...card, pointWriter: { id: "bob" } }],
  },
  field: {
    name: [card, withField({ name: "y" })],
    value: [card, withKind({ case: "whole", value: 2 })],
    writer: [card, withField({ writer: { id: "bob" } })],
  },
  writer: {
    id: [card, withField({ writer: { id: "bob" } })],
    agent: [card, withAgent({})],
    unknown: [card, withField({ writer: { id: "ann", unknown: bytes(1) } })],
  },
  agent: {
    run: [withAgent({}), withAgent({ run: 5 })],
    personId: [withAgent({}), withAgent({ personId: "bob" })],
    unknown: [withAgent({}), withAgent({ unknown: bytes(1) })],
  },
  value: {
    kind: [card, withKind({ case: "text", value: "1" })],
    unknown: [card, withField({ value: { ...field.value, unknown: bytes(1) } })],
  },
  kind: {
    nothing: [
      withKind({ case: "nothing", value: {} }),
      withKind({ case: "nothing", value: { unknown: bytes(1) } }),
    ],
    flag: [withKind({ case: "flag", value: true }), withKind({ case: "flag", value: false })],
    whole: [withKind({ case: "whole", value: 1 }), withKind({ case: "whole", value: 2 })],
    text: [withKind({ case: "text", value: "a" }), withKind({ case: "text", value: "b" })],
    data: [
      withKind({ case: "data", value: bytes(1, 2) }),
      withKind({ case: "data", value: bytes(1, 3) }),
    ],
    unknown: [withKind({ case: "unknown" }), withKind({ case: "nothing", value: {} })],
  },
  detail: {
    "one more byte": [
      withKind({ case: "data", value: bytes(1) }),
      withKind({ case: "data", value: bytes(1, 2) }),
    ],
    "a capital letter": [
      withKind({ case: "text", value: "a" }),
      withKind({ case: "text", value: "A" }),
    ],
    "the order key": [card, { ...card, place: { ...card.place, order: Uint8Array.of(128, 1) } }],
    "y of the point": [card, { ...card, point: { ...card.point, y: 3 } }],
    "unknown bytes of a place": [card, { ...card, place: { ...card.place, unknown: bytes(1) } }],
    "unknown bytes of a point": [card, { ...card, point: { ...card.point, unknown: bytes(1) } }],
    "the second field": [
      { ...card, fields: [field, { ...field, name: "y" }] },
      { ...card, fields: [field, { ...field, name: "z" }] },
    ],
    "unknown bytes of a value": [
      withField({ value: { ...field.value, unknown: bytes(1) } }),
      withField({ value: { ...field.value, unknown: bytes(2) } }),
    ],
  },
};

const verdict = (first: WrittenObject, second: WrittenObject) =>
  isEqual(first, second) ? "equal" : "not equal";

test.each(
  Object.entries(pairs).flatMap(([part, all]) =>
    Object.entries(all).map(([name, [one, other]]) => ({ what: `${part}.${name}`, one, other })),
  ),
)("two objects that differ in $what are not equal", ({ one, other }) => {
  expect(verdict(one, other)).toBe("not equal");
  expect(verdict(other, one), "the other way round").toBe("not equal");
  expect(verdict(one, structuredClone(one)), "a copy").toBe("equal");
  expect(verdict(other, structuredClone(other)), "a copy").toBe("equal");
});
