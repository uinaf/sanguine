import { setTimeout as sleep } from "node:timers/promises";

import type { NodeId } from "@sanguine.build/core/define";
import { parse, string } from "valibot";

import { Card, inOrder, partsOfAPixel, placeAtFirst, Sign, workIsOver } from "./board.ts";
import { share } from "./check.ts";
import { editsOf, graceMs, planOf, type Planned } from "./edits.ts";
import { differsAt, matchesPlan, readLog } from "./log.ts";
import { openShippedPage, type ShippedPage } from "./page.ts";
import { serve } from "./part.ts";
import { openReader, type Reader } from "./reader.ts";
import { type Member, pageMember, readerMember, settle, watch } from "./settle.ts";
import { type Back, Head, Setting, Start, type TimedMade } from "./told.ts";
import { inGroups, lateFault, pace, settleFor, until, waitForAnswers } from "./work.ts";

type CardId = NodeId<"card">;

const inOneEdit = 100;
const tickMs = 10;
const askMs = 50;
const pages: Array<ShippedPage> = [];
const heard: Array<Uint8Array> = [];
const backs: Array<Back> = [];
let lateMs = 0;
let ids: ReadonlyArray<CardId> = [];
let setting: Setting | undefined;
let witness: Reader | undefined;

const known = () => setting ?? parse(Setting, undefined);

const pageOf = (at: number): ShippedPage => {
  const page = pages[at];

  if (page === undefined) {
    throw new Error(`the timed person ${at} is not here`);
  }

  return page;
};

const doorOf = (at: number) => {
  const { doors } = known();
  const door = doors[at % doors.length];

  if (door === undefined) {
    throw new Error("nobody can come in");
  }

  return door;
};

const back = (each: Back) => {
  backs.push(each);
};

const members = (): ReadonlyArray<Member> => [
  ...pages.map((page, at) => pageMember(`person ${at}`, page)),
  ...(witness === undefined ? [] : [readerMember("the reader of the log", witness)]),
];

async function save(edited: Promise<{ readonly status: string }>): Promise<void> {
  const answer = await edited;

  if (answer.status !== "saved") {
    throw new Error(`the crowd cannot prepare its canvas: ${JSON.stringify(answer)}`);
  }
}

function watchTicks() {
  const late: Array<number> = [];
  let last = performance.now();

  const timer = setInterval(() => {
    const now = performance.now();

    late.push(Math.max(0, now - last - tickMs));
    last = now;
  }, tickMs);

  return () => {
    clearInterval(timer);
    late.sort((a, b) => a - b);

    return { most99: late[Math.floor(late.length * 0.99)] ?? 0, longest: late.at(-1) ?? 0 };
  };
}

function askTheRoom() {
  const times: Array<number> = [];
  let isOver = false;

  const asking = (async () => {
    while (!isOver) {
      times.push((await witness?.ask()) ?? 0);
      await sleep(askMs);
    }
  })();

  return async () => {
    isOver = true;
    await asking;

    return { half: share(times, 0.5), most99: share(times, 0.99), longest: share(times, 1) };
  };
}

async function edit(at: number, { mark, cards, y }: Planned): Promise<string> {
  const { canvas } = pageOf(at);
  const id = ids[cards[0] ?? 0];
  const card = id === undefined ? undefined : canvas.get(Card, id);

  if (card === undefined) {
    throw new Error("a card is gone");
  }

  const answer = await canvas.edit(
    Card.move(card, { x: mark / partsOfAPixel, y: y / partsOfAPixel }),
  );

  return answer.status === "refused" ? answer.code : answer.status;
}

serve({
  begin: async (given) => {
    setting = parse(Setting, given);
    witness = openReader(doorOf(0), {
      keep: (entry) => {
        heard.push(entry);
      },
      lateMs: () => lateMs,
    });
    pages.push(await openShippedPage(doorOf(0), { back }));

    const { canvas } = pageOf(0);
    const { cards, cardBytes } = setting.plan;

    await save(canvas.edit(Sign.create({ says: "wait" })));

    for (let from = 0; from < cards; from += inOneEdit) {
      const [first, ...others] = Array.from(
        { length: Math.min(inOneEdit, cards - from) },
        (_, at) =>
          Card.create(
            { title: `Ask the neighbours ${from + at} `.padEnd(cardBytes, "and again ") },
            placeAtFirst(from + at),
          ),
      );

      if (first !== undefined) {
        await save(canvas.edit([first, ...others]));
      }
    }

    ids = inOrder(canvas.list(Card)).map(({ id }) => id);

    return { ids, sign: canvas.list(Sign)[0]?.id ?? "" };
  },

  enter: async () => {
    const others = Array.from({ length: known().plan.timed - 1 }, (_, at) => at + 1);

    pages.push(...(await inGroups(others, 1, (at) => openShippedPage(doorOf(at), { back }))));
    await witness?.loaded;
  },

  sign: async (given) => {
    const { canvas } = pageOf(0);
    const [sign] = canvas.list(Sign);

    if (sign === undefined) {
      throw new Error("the sign is gone");
    }

    await save(canvas.edit(Sign.update(sign, { says: parse(string(), given) })));
  },

  work: async (given) => {
    const { plan } = known();

    const made = new Map<number, TimedMade>();
    const starts = new Map<number, { readonly at: number; readonly began: number }>();
    const stop = watchTicks();
    const { from } = parse(Start, given);
    const stopAsking = askTheRoom();
    const stopWatching = watch(members());

    if (plan.fault === "late") {
      lateMs = lateFault(plan);
    }

    await Promise.all(
      pages.map((_, at) =>
        pace({ from, seconds: plan.seconds, edits: editsOf(plan, "person", at) }, async (next) => {
          const { mark } = next;
          const began = performance.now();

          const mine: TimedMade = {
            ...{
              mark,
              cards: 1,
              who: "timed",
              at: Date.now(),
              ms: null,
              end: "open",
              sentMs: null,
              answeredMs: null,
            },
            hasAgent: at < plan.timedWithAgent,
          };

          starts.set(mark, { at, began });
          made.set(mark, mine);

          const end = await edit(at, next);

          made.set(mark, { ...mine, end, ms: performance.now() - began });
        }),
      ),
    );

    await waitForAnswers(
      [...made.keys()],
      (mark) => {
        const start = starts.get(mark);

        return start === undefined ? true : pageOf(start.at).wire.answered.has(mark);
      },
      graceMs,
    );

    const withWire = [...made.values()].map((each) => {
      const start = starts.get(each.mark);
      const wire = start && pageOf(start.at).wire;
      const sent = wire?.sent.get(each.mark);
      const answered = wire?.answered.get(each.mark);

      return start === undefined
        ? each
        : {
            ...each,
            sentMs: sent === undefined ? null : sent - start.began,
            answeredMs: answered === undefined ? null : answered - start.began,
          };
    });

    return { made: withWire, samples: stopWatching(), late: stop(), deaf: await stopAsking() };
  },

  head: async () => {
    const { canvas, wire } = pageOf(0);
    const [sign] = canvas.list(Sign);

    if (sign === undefined) {
      throw new Error("the sign is gone");
    }

    await save(canvas.edit(Sign.update(sign, { says: workIsOver })));
    await until(wire.isAnswered);

    return { position: wire.lastSaved(), at: wire.lastSavedAt() };
  },

  settle: async (given) => {
    const { position, at } = parse(Head, given);

    return settle(members(), {
      ...{ last: position, since: at, backs },
      forMs: settleFor(known().plan),
    });
  },

  look: async () => {
    const kept: Array<Uint8Array> = [];

    const reader = openReader(doorOf(0), {
      keep: (entry) => {
        kept.push(entry);
      },
    });

    const fresh = await openShippedPage(doorOf(0));

    await reader.loaded;

    const stored = readLog(kept);
    const live = readLog(heard).prints;

    const after = await settle([...members(), pageMember("a fresh page", fresh)], {
      ...{ last: stored.last, since: Date.now(), backs: [] },
      forMs: settleFor(known().plan),
    });

    const changedAt = differsAt(live, stored.prints);
    const wanted = planOf(known().plan);

    return {
      stored: stored.stored.map((each) => ({
        ...{ mark: each.mark, position: each.position, cards: each.moves.length },
        isAsPlanned: matchesPlan(each, wanted.get(each.mark), ids),
      })),
      ...{
        last: stored.last,
        pictures: stored.pictures,
        savedAt: stored.savedAt,
        pages: after.pages,
      },
      ...{ changedAt, heard: heard.length, kept: kept.length },
    };
  },
});
