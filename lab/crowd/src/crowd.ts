import type { Change } from "@sanguine.build/proto/v1";
import { object, parse } from "valibot";

import { editsOf } from "./edits.ts";
import { type Made, ownersOf, type Who } from "./load.ts";
import { openShippedPage, type ShippedPage } from "./page.ts";
import { serve } from "./part.ts";
import { openReader, type Reader } from "./reader.ts";
import { Filled, Head, Setting, Start } from "./told.ts";
import { inGroups, pace, until } from "./work.ts";

const withACore = 3;
const atOnce = 20;
const pages: Array<ShippedPage> = [];
const people: Array<Reader> = [];
const agents: Array<Reader> = [];
const viewers: Array<Reader> = [];
let known: (Setting & { readonly ids: ReadonlyArray<string> }) | undefined;

const about = () => {
  if (known === undefined) {
    throw new Error("the crowd is not here yet");
  }

  return known;
};

const upTo = (count: number, from = 0) =>
  Array.from({ length: count - from }, (_, at) => from + at);

const moveTo = (objectId: string, x: number, y: number): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setPoint",
    value: {
      ...{ objectId, from: { parentId: "" } },
      point: { x, y },
    },
  },
});

async function work(
  from: number,
  { who, readers }: { readonly who: Who; readonly readers: ReadonlyArray<Reader> },
): Promise<Array<Made>> {
  const { plan, ids } = about();
  const kind = who === "agent" ? "agent" : "person";
  const made = new Map<number, Made>();

  await Promise.all(
    readers.map((reader, at) => {
      const edits = editsOf(plan, kind, who === "agent" ? at : plan.timed + at);

      return pace({ from, seconds: plan.seconds, edits }, async ({ mark, cards, y }) => {
        const mine = { mark, cards: cards.length, who, at: Date.now(), sentMs: 0 };
        const began = performance.now();

        made.set(mark, { ...mine, end: "open", ms: null });

        const { end } = await reader.edit(cards.map((card) => moveTo(ids[card] ?? "", mark, y)));

        made.set(mark, { ...mine, end, ms: performance.now() - began });
      });
    }),
  );

  return [...made.values()];
}

serve({
  enter: async (given) => {
    const { plan, doors, ids } = parse(object({ ...Setting.entries, ...Filled.entries }), given);

    known = { plan, doors, ids };

    const doorOf = (at: number) => doors[at % doors.length] ?? { origin: "", headers: {} };

    const come = async (at: number) => {
      const reader = openReader(doorOf(at));

      await reader.loaded;

      return reader;
    };

    const owners = plan.agentsAre === "outside" ? ownersOf(plan) : [];

    people.push(...(await inGroups(upTo(plan.people, plan.timed), atOnce, come)));
    agents.push(...(await inGroups(owners, atOnce, come)));
    viewers.push(...(await inGroups(upTo(plan.viewers, withACore), atOnce, come)));

    const shown = upTo(Math.min(withACore, plan.viewers));

    pages.push(...(await inGroups(shown, 1, (at) => openShippedPage(doorOf(at)))));
  },

  work: async (given) => {
    const { from } = parse(Start, given);
    const { plan } = about();

    if (plan.fault === "away") {
      const [viewer] = viewers;

      if (viewer === undefined) {
        throw new Error("there is no viewer who can leave");
      }

      setTimeout(viewer.leave, from - Date.now() + (plan.seconds * 1000) / 4);
    }

    const made = await Promise.all([
      work(from, { who: "person", readers: people }),
      work(from, { who: "agent", readers: agents }),
    ]);

    return { made: made.flat() };
  },

  look: async (given) => {
    const { position } = parse(Head, given);
    const readers = [...people, ...agents, ...viewers];
    const isBehind = (reader: Reader) => reader.position() < position;

    await until(() => !readers.some(isBehind));
    await until(() => pages.every((page) => page.isAtTheEnd()));

    const [there = [], late = []] = [true, false].map((isThere) =>
      pages.filter((page) => page.isAtTheEnd() === isThere),
    );

    const all = [
      ...people.map((reader, at) => ({
        name: `person ${about().plan.timed + at}`,
        lost: reader.closes(),
      })),
      ...agents.map((reader, at) => ({ name: `agent ${at}`, lost: reader.closes() })),
      ...pages.map(({ wire }, at) => ({ name: `viewer ${at}`, lost: wire.closes })),
      ...viewers.map((reader, at) => ({ name: `viewer ${withACore + at}`, lost: reader.closes() })),
    ];

    return {
      pictures: there.map((page) => page.picture()),
      behind: readers.filter(isBehind).length + late.length,
      gone: all.filter(({ lost }) => lost > 0),
      again:
        readers.reduce((sum, reader) => sum + reader.again(), 0) +
        pages.reduce((sum, { wire }) => sum + wire.again, 0),
      waits: readers.reduce((sum, reader) => sum + reader.waits(), 0),
    };
  },
});
