import type { Change } from "@sanguine.build/proto/v1";
import { object, parse } from "valibot";

import { editsOf } from "./edits.ts";
import { type Made, ownersOf, type Who } from "./load.ts";
import { openShippedPage, type ShippedPage } from "./page.ts";
import { serve } from "./part.ts";
import { openReader, type Reader } from "./reader.ts";
import { type Member, pageMember, readerMember, settle, watch } from "./settle.ts";
import { type Back, Filled, Head, Setting, Start } from "./told.ts";
import { inGroups, lateFault, pace, settleFor } from "./work.ts";

const withACore = 3;
const atOnce = 20;
const pages: Array<ShippedPage> = [];
const people: Array<Reader> = [];
const agents: Array<Reader> = [];
const viewers: Array<Reader> = [];
const backs: Array<Back> = [];
let lateMs = 0;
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

const members = (): ReadonlyArray<Member> => [
  ...people.map((reader, at) => readerMember(`person ${about().plan.timed + at}`, reader)),
  ...agents.map((reader, at) => readerMember(`agent ${at}`, reader)),
  ...pages.map((page, at) => pageMember(`viewer ${at}`, page)),
  ...viewers.map((reader, at) => readerMember(`viewer ${withACore + at}`, reader)),
];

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
        const mine = { mark, cards: cards.length, who, at: Date.now(), sentMs: null };
        const began = performance.now();

        made.set(mark, { ...mine, end: "open", ms: null });

        const { end, position, sentMs } = await reader.edit(
          cards.map((card) => moveTo(ids[card] ?? "", mark, y)),
        );

        made.set(mark, { ...mine, end, ms: performance.now() - began, sentMs });

        if (end === "saved") {
          reader.when(position, (at) => {
            backs.push({ mark, at });
          });
        }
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

    pages.push(
      ...(await inGroups(shown, 1, (at) => openShippedPage(doorOf(at), { lateMs: () => lateMs }))),
    );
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

    if (plan.fault === "late") {
      lateMs = lateFault(plan);
    }

    const stop = watch(members());

    const made = await Promise.all([
      work(from, { who: "person", readers: people }),
      work(from, { who: "agent", readers: agents }),
    ]);

    return { made: made.flat(), samples: stop() };
  },

  settle: async (given) => {
    const { position, at } = parse(Head, given);

    return settle(members(), {
      ...{ last: position, since: at, backs },
      forMs: settleFor(about().plan),
    });
  },
});
