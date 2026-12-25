import type { Journal, Owner, Snapshots } from "@sanguine.build/journal";
import { ask, CoreTrapped } from "@sanguine.build/core";
import { unpackPart } from "@sanguine.build/proto/v1/pack";
import { expect, test } from "vite-plus/test";

import { decodeCoreInput } from "../../core/gen/core.ts";
import { create, edit, newCore, set } from "../../core/test/words.ts";
import { snapshots as budget } from "../src/budget.ts";
import type { CheckSnapshot, Finding, Host } from "../src/rooms.ts";
import { becomes, eventually, hears, joined, openWorld, settle, type World } from "./harness.ts";

const text = "t".repeat(65_536);
const place = { canvas: "canvas", history: "history" };

const clientOf = (number: number): string => `P${String.fromCodePoint(96 + number)}`;

const largeOf = (number: number) =>
  edit(
    `${clientOf(number)}1/x`,
    `person-${number}`,
    Array.from({ length: 15 }, (_, index) => create(`${number}-${index}`, { text })),
  );

const smallOf = (number: number) => edit(`A${number}/x`, "ann", [set("1-0", "x", number)]);

const honest =
  (journal: Journal & Snapshots): CheckSnapshot =>
  async (from, name) => {
    const list = await journal.listSnapshots(from);

    if (list.tag !== "snapshots") {
      return { outcome: { tag: "over", why: list.tag }, damaged: new Set() };
    }

    const { position, parts } = list.snapshots.find((each) => each.name === name) ?? {
      position: 0,
      parts: 0,
    };

    const core = await newCore();
    let isRight = parts > 0;

    for (let after = 0; after < position;) {
      const reading = await journal.read({ ...from, log: "" }, after);

      if (reading.tag !== "entries") {
        throw new Error(reading.tag);
      }

      const entries = reading.entries.slice(0, position - after).map(({ entry }) => entry);

      ask(core, { case: "load", value: { after, entries } });
      after += entries.length;
    }

    for (let number = 0; number < parts; number += 1) {
      const part = await journal.readPart(from, name, number);

      const plain = part.tag === "part" ? await unpackPart(part.bytes) : undefined;

      const output =
        plain?.ok === true
          ? ask(core, { case: "comparePart", value: { part: plain.bytes } })
          : undefined;

      isRight &&=
        output?.case === "compared" &&
        output.value.equal &&
        output.value.more === number + 1 < parts;
    }

    return {
      outcome: isRight ? { tag: "good" } : { tag: "wrong", message: "it differs" },
      damaged: new Set(),
    };
  };

type Changed = {
  host?: Partial<Host>;
  journal?: (really: Journal & Snapshots) => Partial<Snapshots>;
  check?: (really: CheckSnapshot) => CheckSnapshot;
};

type Opened = World & {
  isPacking: () => boolean;
};

function openWith({
  host = {},
  journal = () => ({}),
  check = (really) => really,
}: Changed = {}): Opened {
  let isPacking = false;

  const world = openWorld(host, (really) => {
    const asked = { ...really, ...journal(really) };

    return {
      journal: {
        ...asked,
        beginSnapshot: async (...given) => {
          const said = await asked.beginSnapshot(...given);

          isPacking = said.tag === "done";

          return said;
        },
        writePart: async (part) => {
          isPacking = false;

          const said = await asked.writePart(part);

          isPacking = said.tag === "done";

          return said;
        },
        publishSnapshot: (...given) => {
          isPacking = false;

          return asked.publishSnapshot(...given);
        },
      },
      check: check(honest(really)),
    };
  });

  return { ...world, isPacking: () => isPacking };
}

const finds =
  (outcome: Finding): CheckSnapshot =>
  async () => ({ outcome, damaged: new Set() });

async function snapshotsIn({ journal }: World): Promise<Array<string>> {
  const list = await journal.listSnapshots(place);

  return list.tag === "snapshots"
    ? list.snapshots.map(({ position, state }) => `${state} at ${position}`)
    : [list.tag];
}

const messagesIn = ({ problems }: World): Array<string> =>
  problems.map(({ error }) => error.message);

async function fills(here: World, numbers: ReadonlyArray<number>, canvas = "canvas") {
  for (const number of numbers) {
    const person = await joined(here, clientOf(number), { author: `person-${number}`, canvas });

    person.edit(largeOf(number));
    await hears(person, `${clientOf(number)}1 saved`);
    person.leaves();
  }
}

async function filled(here: World) {
  const ann = await joined(here, "A");

  await fills(here, [1, 2]);

  return ann;
}

async function passes(here: Opened, ms: number, eachSecond = () => {}): Promise<void> {
  for (let passed = 0; passed < ms; passed += 1000) {
    await eventually("a packed part", () => !here.isPacking());
    here.clock.pass(1000);
    eachSecond();
    await settle();
  }
}

function worksOn(here: Opened, ann: Awaited<ReturnType<typeof joined>>) {
  let number = 0;

  return (ms: number): Promise<void> =>
    passes(here, ms, () => {
      number += 1;
      ann.edit(smallOf(number));
    });
}

const isChecked = async (here: World): Promise<boolean> => {
  const list = await snapshotsIn(here);

  return list.length === 1 && list[0]?.startsWith("checked") === true;
};

test("a canvas gets its first snapshot once its log has 1 MiB, and another core finds it right", async () => {
  const here = openWith();

  await fills(here, [1]);
  await settle();
  expect(await snapshotsIn(here)).toEqual([]);
  await fills(here, [2]);
  await becomes(() => snapshotsIn(here), ["checked at 2"]);
  expect(here.problems).toEqual([]);
});

test("the next snapshot waits until the log since the last one is as large as that one", async () => {
  const begun: Array<number> = [];

  const here = openWith({
    journal: (really) => ({
      beginSnapshot: (owner, name, position) => {
        begun.push(position);

        return really.beginSnapshot(owner, name, position);
      },
    }),
  });

  await filled(here);
  await becomes(() => snapshotsIn(here), ["checked at 2"]);
  await fills(here, [3, 4]);
  await settle();
  await settle();
  expect(begun).toEqual([2]);
  await fills(here, [5]);
  await becomes(() => snapshotsIn(here), ["checked at 5", "checked at 2"]);
  expect(begun).toEqual([2, 5]);
  expect(here.problems).toEqual([]);
});

test("the oldest of three goes, with its parts, after both newer ones were read", async () => {
  const calls: Array<string> = [];

  const here = openWith({
    journal: (really) => ({
      readPart: (from, name, number) => {
        calls.push(`reads ${name}`);

        return really.readPart(from, name, number);
      },
      removeSnapshot: (owner, name, why) => {
        calls.push(`removes ${name}, ${why}`);

        return really.removeSnapshot(owner, name, why);
      },
    }),
  });

  let last = 0;
  let newest: string | undefined;

  const areChecked = async (count: number): Promise<boolean> => {
    await settle();

    const list = await snapshotsIn(here);

    return list.length === count && list.every((line) => line.startsWith("checked"));
  };

  for (const [count, there] of [
    [2, 1],
    [3, 2],
    [7, 2],
  ] as const) {
    await fills(
      here,
      Array.from({ length: count }, () => (last += 1)),
    );
    await eventually(
      "a new checked snapshot",
      async () => (await areChecked(there)) && (await snapshotsIn(here))[0] !== newest,
    );
    [newest] = await snapshotsIn(here);
  }

  const read = calls.slice(0, -1);

  expect(calls.at(-1)).toMatch(/^removes .*, replaced$/u);
  expect(new Set(read).size).toBe(2);
  expect(read.length).toBeGreaterThan(new Set(read).size);
  await settle();
  expect(await here.journal.deleteLeftover("canvas")).toEqual({ tag: "nothing_left" });
  expect(here.problems).toEqual([]);
});

type Step = "beginSnapshot" | "writePart" | "publishSnapshot" | "storeVerdict" | "listSnapshots";

const steps: ReadonlyArray<Step> = [
  "beginSnapshot",
  "writePart",
  "publishSnapshot",
  "storeVerdict",
  "listSnapshots",
];

function after(
  step: Step,
  happens: (really: Journal & Snapshots) => Promise<void>,
): NonNullable<Changed["journal"]> {
  let isFirst = true;

  return (really) => {
    const once = async <Said>(name: Step, answer: Promise<Said>): Promise<Said> => {
      const said = await answer;

      if (name === step && isFirst) {
        isFirst = false;
        await happens(really);
        throw new Error("the answer is lost");
      }

      return said;
    };

    return {
      beginSnapshot: (...given) => once("beginSnapshot", really.beginSnapshot(...given)),
      writePart: (part) => once("writePart", really.writePart(part)),
      publishSnapshot: (...given) => once("publishSnapshot", really.publishSnapshot(...given)),
      storeVerdict: (...given) => once("storeVerdict", really.storeVerdict(...given)),
      listSnapshots: (from) => once("listSnapshots", really.listSnapshots(from)),
    };
  };
}

test.for(steps)("when the answer to %s is lost, the same step again is enough", async (step) => {
  let isLost = false;

  const here = openWith({
    journal: after(step, async () => {
      isLost = true;
    }),
  });

  await filled(here);
  await eventually("a lost answer", () => isLost);
  await settle();
  here.clock.pass(100);
  await becomes(() => snapshotsIn(here), ["checked at 2"]);
  expect(here.problems).toEqual([]);
});

test.for(steps)("a server that dies after %s does not stop the next one", async (step) => {
  let isDead = false;

  const here = openWith({
    journal: after(step, async ({ claim }) => {
      isDead = true;
      await claim("canvas");
    }),
  });

  const ann = await filled(here);

  await eventually("the end of the first server", () => isDead);
  await settle();
  here.clock.pass(100);
  await eventually("a room that steps down", () => ann.connection() === "closed");

  const again = await joined(here, "A");

  again.edit(smallOf(1));
  await hears(again, "A1 saved");
  await eventually("one checked snapshot", async () => {
    const list = await snapshotsIn(here);

    return list.length === 1 && list[0]?.startsWith("checked") === true;
  });
  await settle();
  expect(await here.journal.deleteLeftover("canvas")).toEqual({ tag: "nothing_left" });
  expect(here.problems).toEqual([]);
});

test("a crowd that never pauses does not hold a snapshot back", async () => {
  const here = openWith();
  const ann = await joined(here, "A");
  let next = 2;
  let isOver = false;

  await fills(here, [1]);
  here.answer(async (batch, really) => {
    if (!isOver) {
      ann.edit(smallOf(next));
      next += 1;
    }

    await settle();

    return really(batch);
  });
  ann.edit(smallOf(1));
  await fills(here, [2]);
  await eventually("a checked snapshot", async () =>
    (await snapshotsIn(here)).some((line) => line.startsWith("checked")),
  );
  isOver = true;
  expect(here.problems).toEqual([]);
});

test("a journal that is too slow is tried again after a pause that doubles, with one alert", async () => {
  const begun: Array<number> = [];
  const { promise: never } = Promise.withResolvers<never>();
  let isSlow = true;
  let stops = 0;

  const here = openWith({
    host: {
      openCore: async () => {
        const core = await newCore();

        return {
          ...core,
          step: (bytes) => {
            const input = decodeCoreInput(bytes);

            stops += input.ok && input.value.kind.case === "stopSnapshot" ? 1 : 0;

            return core.step(bytes);
          },
        };
      },
    },
    journal: (really) => ({
      beginSnapshot: (...given) => {
        begun.push(here.clock.now());

        return really.beginSnapshot(...given);
      },
      writePart: (part) => (isSlow ? never : really.writePart(part)),
    }),
  });

  const work = worksOn(here, await filled(here));

  await eventually("the first try", () => begun.length > 0);
  await work(540_000);

  const [first = 0] = begun;

  expect(
    begun.map((at) => Math.round((at - first) / 60_000)),
    "each try takes a minute, and the pauses 1, 2 and 4",
  ).toEqual([0, 2, 5]);
  expect(stops, "the core keeps nothing in a pause").toBe(3);
  expect(messagesIn(here)).toEqual([
    "the canvas gets no snapshot for now: a snapshot took longer than 60 seconds",
  ]);
  isSlow = false;
  await work(300_000);
  await eventually("a checked snapshot", () => isChecked(here));
  expect(here.problems).toHaveLength(1);
});

test("a check without a verdict comes again after a pause, with one alert, and nothing new is taken", async () => {
  let checks = 0;

  const here = openWith({
    check: (really) => async (from, name, stopped) => {
      checks += 1;

      return checks < 3
        ? finds({ tag: "failed", message: "no memory" })(from, name, stopped)
        : really(from, name, stopped);
    },
  });

  const work = worksOn(here, await filled(here));

  await eventually("an alert", () => here.problems.length > 0);
  await work(61_000);
  expect(checks).toBe(2);
  expect(await snapshotsIn(here)).toEqual(["stored at 2"]);
  await work(121_000);
  await eventually("a checked snapshot", () => isChecked(here));
  expect(messagesIn(here)).toEqual([
    "the canvas gets no snapshot for now: a snapshot cannot be checked: no memory",
  ]);
});

test("after two wrong ones the canvas takes no more, and the operator hears why", async () => {
  const here = openWith({ check: () => finds({ tag: "wrong", message: "part 0 differs" }) });

  const work = worksOn(here, await filled(here));

  await eventually("three alerts", () => here.problems.length === 3);
  await work(600_000);
  expect(await snapshotsIn(here)).toEqual(["wrong at 2", "wrong at 2"]);
  expect(messagesIn(here).at(-1)).toContain("until the operator allows it");
  expect(here.problems).toHaveLength(3);
});

test("once the operator allows it, the canvas gets a snapshot again", async () => {
  let isWrong = true;

  const here = openWith({
    check: (really) => (from, name, stopped) =>
      isWrong
        ? finds({ tag: "wrong", message: "part 0 differs" })(from, name, stopped)
        : really(from, name, stopped),
  });

  const work = worksOn(here, await filled(here));

  await eventually("three alerts", () => here.problems.length === 3);
  await work(600_000);
  isWrong = false;

  const list = await here.journal.listSnapshots(place);

  if (list.tag !== "snapshots") {
    throw new Error(list.tag);
  }

  await here.journal.allowSnapshots(
    place,
    list.snapshots.map(({ name }) => name),
  );
  await work(budget.pauseMs + 1000);
  await eventually("a checked snapshot", () => isChecked(here));
  await settle();
  expect(await here.journal.deleteLeftover("canvas")).toEqual({ tag: "nothing_left" });
});

test("a damaged snapshot goes, and the next one is taken after a pause", async () => {
  let isDamaged = true;

  const here = openWith({
    check: (really) => (from, name, stopped) =>
      isDamaged ? finds({ tag: "damaged" })(from, name, stopped) : really(from, name, stopped),
  });

  const work = worksOn(here, await filled(here));

  await eventually("the alerts", () => here.problems.length === 2);
  expect(await snapshotsIn(here)).toEqual([]);
  expect(await here.journal.deleteLeftover("canvas")).toEqual({ tag: "nothing_left" });
  isDamaged = false;
  await work(budget.pauseMs + 1000);
  await eventually("a checked snapshot", () => isChecked(here));
});

const stopsAt = (wanted: string) => async () => {
  const core = await newCore();
  let isTaking = false;
  let isDead = false;

  return {
    ...core,
    step: (bytes: Uint8Array) => {
      const input = decodeCoreInput(bytes);
      const kind = input.ok ? input.value.kind.case : undefined;

      isTaking ||= kind === "snapshot";

      isDead ||= isTaking && kind === wanted;

      if (isDead) {
        throw new CoreTrapped("planted");
      }

      return core.step(bytes);
    },
  };
};

test("a core that stops at a snapshot costs the canvas its snapshots, and nothing else", async () => {
  const here = openWith({ host: { openCore: stopsAt("snapshot") } });
  const ann = await filled(here);

  await eventually("a room that steps down", () => ann.connection() === "closed");

  const again = await joined(here, "A");

  again.edit(smallOf(1));
  await hears(again, "A1 saved");
  await settle();
  expect(again.connection()).toBe("open");
  expect(await snapshotsIn(here)).toEqual([]);
  expect(messagesIn(here)).toHaveLength(1);
});

test("an edit that stops the core during a snapshot is not to blame, and the next room saves it", async () => {
  const { promise: never } = Promise.withResolvers<never>();

  const here = openWith({
    host: { openCore: stopsAt("decide") },
    journal: () => ({ writePart: () => never }),
  });

  const ann = await filled(here);

  await eventually("a snapshot that has begun", () => here.clock.sleeping().includes(5000));
  await settle();
  ann.edit(smallOf(1));
  await eventually("a room that steps down", () => ann.connection() === "closed");

  const again = await joined(here, "A");

  again.edit(smallOf(1));
  await hears(again, "A1 saved");
  expect(await snapshotsIn(here)).toEqual([]);
});

test("a check that never ends and hears no stop lets the next canvas go on", async () => {
  const { promise: never } = Promise.withResolvers<never>();

  const here = openWith({
    check: (really) => (from, name, stopped) =>
      from.canvas === "canvas" ? never : really(from, name, stopped),
  });

  await filled(here);
  await becomes(() => snapshotsIn(here), ["stored at 2"]);
  await fills(here, [1, 2], "other");
  await settle();
  here.clock.pass(budget.checkMs);
  await eventually("a snapshot of the other canvas", async () => {
    const list = await here.journal.listSnapshots({ ...place, canvas: "other" });

    return list.tag === "snapshots" && list.snapshots[0]?.state === "checked";
  });
  expect(messagesIn(here)).toEqual([expect.stringContaining("took longer than 600 seconds")]);
});

test("one canvas of a server takes and checks at a time, and one that closes lets the next one go", async () => {
  const begun: Array<string> = [];
  const { promise: never } = Promise.withResolvers<never>();

  const here = openWith({
    journal: (really) => ({
      beginSnapshot: (owner: Owner, ...rest) => {
        begun.push(owner.canvas);

        return really.beginSnapshot(owner, ...rest);
      },
      writePart: (part) => (part.canvas === "canvas" ? never : really.writePart(part)),
    }),
  });

  const ann = await filled(here);

  await eventually("the first snapshot", () => begun.length > 0);
  await fills(here, [1, 2], "other");
  await settle();
  expect(begun).toEqual(["canvas"]);
  await here.journal.claim("canvas");
  ann.edit(smallOf(1));
  await eventually("the second snapshot", () => begun.includes("other"));
});

test("a quiet canvas has no timer after a failure, and the next edit goes on", async () => {
  let isDamaged = true;

  const here = openWith({
    check: (really) => (from, name, stopped) =>
      isDamaged ? finds({ tag: "damaged" })(from, name, stopped) : really(from, name, stopped),
  });

  const ann = await filled(here);

  await eventually("the alerts", () => here.problems.length === 2);
  ann.leaves();
  await settle();
  isDamaged = false;
  expect(here.clock.sleeping()).toEqual([]);
  await passes(here, 600_000);
  expect(await snapshotsIn(here)).toEqual([]);

  const again = await joined(here, "A");

  again.edit(smallOf(1));
  await becomes(() => snapshotsIn(here), ["checked at 3"]);
});

test("an opening asks nothing about snapshots, and the first edit after it does", async () => {
  const calls: Array<string> = [];
  let isOn = false;

  const here = openWith({
    host: { openCore: newCore },
    journal: (really) => ({
      listSnapshots: (from) => {
        calls.push("list");

        return isOn ? really.listSnapshots(from) : new Promise(() => {});
      },
    }),
  });

  await filled(here);
  await eventually("a first look", () => calls.length > 0);
  await here.journal.claim("canvas");
  isOn = true;
  calls.length = 0;

  const bob = await joined(here, "B", { author: "bob" });

  bob.edit(edit("B1/x", "bob", [set("1-0", "x", 1)]));
  await eventually("the end of the first room", () => bob.connection() === "closed");

  const ann = await joined(here, "A");

  await settle();
  expect(calls).toEqual([]);
  ann.edit(smallOf(1));
  await eventually("a checked snapshot", () => isChecked(here));
});

test("no edit is to blame for a core that stopped at a snapshot while edits were waiting", async () => {
  const here = openWith({ host: { openCore: stopsAt("snapshot") } });
  const ann = await joined(here, "A");
  let number = 0;

  here.answer(async (batch, really) => {
    number += 1;
    ann.edit(smallOf(number));
    await settle();

    return really(batch);
  });
  await fills(here, [1, 2]);
  await eventually("a room that steps down", () => ann.connection() === "closed");
  here.answer((batch, really) => really(batch));
  await settle();

  const coming = joined(here, "A");

  await eventually("a pause between two pages of the log", () => here.clock.sleeping().includes(0));
  here.clock.pass(0);

  const again = await coming;

  for (let each = 1; each <= number; each += 1) {
    again.edit(smallOf(each));
    await hears(again, `A${each} saved`);
  }

  expect(messagesIn(here)).toEqual([expect.stringContaining("while it gave a snapshot")]);
});

test.each(["other_fence", "restored"] as const)(
  "a check that hears %s ends the room, without an alert",
  async (why) => {
    const here = openWith({ check: () => finds({ tag: "over", why }) });
    const ann = await filled(here);

    await eventually("a room that steps down", () => ann.connection() === "closed");
    expect(messagesIn(here)).toEqual([]);
  },
);

test("a part that finds no place any more, because another server has the canvas, ends the room", async () => {
  const here = openWith({
    journal: () => ({
      writePart: async () => {
        await here.journal.claim("canvas");

        return { tag: "not_now" };
      },
    }),
  });

  const ann = await filled(here);

  await eventually("a room that steps down", () => ann.connection() === "closed");
  expect(messagesIn(here)).toEqual([]);
});
