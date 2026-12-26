import type { Change } from "@sanguine.build/proto/v1";
import { object, parse } from "valibot";

import { type Made, markOf, ownersOf, sizeOf, type Who } from "./load.ts";
import { openShippedPage, type ShippedPage } from "./page.ts";
import { serve } from "./part.ts";
import { openReader, type Reader } from "./reader.ts";
import { Filled, Head, Setting } from "./told.ts";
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

const moveTo = (objectId: string, mark: number): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setPoint",
    value: {
      ...{ objectId, from: { parentId: "" } },
      point: { x: mark, y: Math.floor(Math.random() * 600_000) },
    },
  },
});

async function work(
  from: number,
  { who, readers }: { readonly who: Who; readonly readers: ReadonlyArray<Reader> },
): Promise<Array<Made>> {
  const { plan, ids } = about();
  const kind = who === "agent" ? "agent" : "person";
  const everyMs = who === "agent" ? plan.agentEveryMs : plan.personEveryMs;
  const made = new Map<number, Made>();

  await Promise.all(
    readers.map((reader, at) =>
      pace({ from, seconds: plan.seconds, everyMs }, async (turn) => {
        const mark = markOf(kind, who === "agent" ? at : plan.timed + at, turn);
        const first = Math.floor(Math.random() * ids.length);

        const changes = upTo(sizeOf(kind, plan, Math.random())).map((next) =>
          moveTo(ids[(first + next) % ids.length] ?? "", mark),
        );

        const mine = { mark, cards: changes.length, who, at: Date.now() };
        const began = performance.now();

        made.set(mark, { ...mine, end: "open", ms: null });

        const { end } = await reader.edit(changes);

        made.set(mark, { ...mine, end, ms: performance.now() - began });
      }),
    ),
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

  work: async () => {
    const from = Date.now();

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
    await until(() => new Set(pages.map((page) => page.picture())).size < 2);

    return {
      pictures: pages.map((page) => page.picture()),
      behind: readers.filter(isBehind).length,
      closes:
        readers.reduce((sum, reader) => sum + reader.closes(), 0) +
        pages.reduce((sum, { wire }) => sum + wire.closes, 0),
      again:
        readers.reduce((sum, reader) => sum + reader.again(), 0) +
        pages.reduce((sum, { wire }) => sum + wire.again, 0),
      waits: readers.reduce((sum, reader) => sum + reader.waits(), 0),
    };
  },
});
