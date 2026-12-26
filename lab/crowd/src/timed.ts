import { setTimeout as sleep } from "node:timers/promises";

import type { NodeId } from "@sanguine.build/core/define";
import { number, object, parse, string } from "valibot";

import { Card, inOrder, partsOfAPixel, placeAtFirst, Sign, workIsOver } from "./board.ts";
import { share } from "./check.ts";
import { editsOf, planOf, type Planned } from "./edits.ts";
import { readLog, type Stored } from "./log.ts";
import { openShippedPage, type ShippedPage } from "./page.ts";
import { serve } from "./part.ts";
import { openReader, type Reader } from "./reader.ts";
import { Setting, Start, type TimedMade } from "./told.ts";
import { inGroups, pace, until } from "./work.ts";

type CardId = NodeId<"card">;

const inOneEdit = 100;
const tickMs = 10;
const askMs = 50;
const pages: Array<ShippedPage> = [];
const heard: Array<Uint8Array> = [];
let ids: ReadonlyArray<CardId> = [];
let planned: ReturnType<typeof planOf> | undefined;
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

function isAsPlanned({ mark, ids: moved }: Stored): boolean {
  planned ??= planOf(known().plan);

  const wanted = new Set<string | undefined>(planned.get(mark)?.cards.map((card) => ids[card]));

  return moved.length === wanted.size && moved.every((id) => wanted.has(id));
}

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
    });
    pages.push(await openShippedPage(doorOf(0)));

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

    pages.push(...(await inGroups(others, 1, (at) => openShippedPage(doorOf(at)))));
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

    const withSent = [...made.values()].map((each) => {
      const start = starts.get(each.mark);
      const sent = start && pageOf(start.at).wire.sent.get(each.mark);

      return sent === undefined || start === undefined
        ? each
        : { ...each, sentMs: sent - start.began };
    });

    return { made: withSent, late: stop(), deaf: await stopAsking() };
  },

  head: async () => {
    const { canvas } = pageOf(0);
    const [sign] = canvas.list(Sign);

    if (sign === undefined || witness === undefined) {
      throw new Error("the sign is gone");
    }

    const before = witness.position();

    await save(canvas.edit(Sign.update(sign, { says: workIsOver })));
    await until(() => (witness?.position() ?? 0) > before);

    return {
      position: witness.position(),
      gone: [
        ...pages.map(({ wire }, at) => ({ name: `person ${at}`, lost: wire.closes })),
        { name: "the reader of the log", lost: witness.closes() },
      ].filter(({ lost }) => lost > 0),
      again: pages.reduce((sum, { wire }) => sum + wire.again, 0),
    };
  },

  look: async (given) => {
    const { position: last } = parse(object({ position: number() }), given);
    const kept: Array<Uint8Array> = [];

    const reader = openReader(doorOf(0), {
      keep: (entry) => {
        kept.push(entry);
      },
    });

    const fresh = await openShippedPage(doorOf(0));

    await reader.loaded;
    await until(() => pages.every(({ canvas }) => canvas.saveState().state === "saved"));
    await until(() => [...pages, fresh].every((page) => page.isAtTheEnd()));

    const stored = readLog(kept, last);
    const live = readLog(heard, last).prints;
    const changedAt = live.findIndex((print, at) => print !== stored.prints[at]) + 1;

    return {
      stored: stored.stored.map((each) => ({
        ...{ mark: each.mark, position: each.position, cards: each.ids.length },
        isAsPlanned: isAsPlanned(each),
      })),
      ...{ last, pictures: stored.pictures },
      pages: [...pages, fresh].map((page) => page.shown()),
      ...{ changedAt, heard: heard.length, kept: kept.length },
    };
  },
});
