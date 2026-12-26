import type { Journal, Snapshots } from "@sanguine.build/journal";
import { ask } from "@sanguine.build/core";
import { unpackPart } from "@sanguine.build/proto/v1/pack";

import { create, edit, newCore, set } from "../../core/test/words.ts";
import type { CheckSnapshot, Finding, Host } from "../src/rooms.ts";
import { eventually, hears, joined, openWorld, settle, type World } from "./harness.ts";

export const text = "t".repeat(65_536);
export const place = { canvas: "canvas", history: "history" };

export const clientOf = (number: number): string => `P${String.fromCodePoint(96 + number)}`;

export const largeOf = (number: number) =>
  edit(
    `${clientOf(number)}1/x`,
    `person-${number}`,
    Array.from({ length: 15 }, (_, index) => create(`${number}-${index}`, { text })),
  );

export const smallOf = (number: number) => edit(`A${number}/x`, "ann", [set("1-0", "x", number)]);

export const honest =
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

export type Changed = {
  host?: Partial<Host>;
  journal?: (really: Journal & Snapshots) => Partial<Snapshots>;
  check?: (really: CheckSnapshot) => CheckSnapshot;
  /** Each room reads it when it opens. */
  growth?: { leastBytes: number };
};

export type Opened = World & {
  isPacking: () => boolean;
};

export function openWith({
  host = {},
  journal = () => ({}),
  check = (really) => really,
  growth,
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
      ...(growth && { growth }),
    };
  });

  return { ...world, isPacking: () => isPacking };
}

export const finds =
  (outcome: Finding): CheckSnapshot =>
  async () => ({ outcome, damaged: new Set() });

export async function snapshotsIn({ journal }: World): Promise<Array<string>> {
  const list = await journal.listSnapshots(place);

  return list.tag === "snapshots"
    ? list.snapshots.map(({ position, state }) => `${state} at ${position}`)
    : [list.tag];
}

export const messagesIn = ({ problems }: World): Array<string> =>
  problems.map(({ error }) => error.message);

export async function fills(here: World, numbers: ReadonlyArray<number>, canvas = "canvas") {
  for (const number of numbers) {
    const person = await joined(here, clientOf(number), { author: `person-${number}`, canvas });

    person.edit(largeOf(number));
    await hears(person, `${clientOf(number)}1 saved`);
    person.leaves();
  }
}

export async function filled(here: World) {
  const ann = await joined(here, "A");

  await fills(here, [1, 2]);

  return ann;
}

export async function passes(here: Opened, ms: number, eachSecond = () => {}): Promise<void> {
  for (let passed = 0; passed < ms; passed += 1000) {
    await eventually("a packed part", () => !here.isPacking());
    here.clock.pass(1000);
    eachSecond();
    await settle();
  }
}

export function worksOn(here: Opened, ann: Awaited<ReturnType<typeof joined>>) {
  let number = 0;

  return (ms: number): Promise<void> =>
    passes(here, ms, () => {
      number += 1;
      ann.edit(smallOf(number));
    });
}

export const isChecked = async (here: World): Promise<boolean> => {
  const list = await snapshotsIn(here);

  return list.length === 1 && list[0]?.startsWith("checked") === true;
};
