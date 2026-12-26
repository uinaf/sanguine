import {
  answersOf,
  type Author,
  authorsOf,
  goalMs,
  type Seen,
  share,
  groupsOf,
  type Verdict,
} from "./check.ts";
import { flowOf } from "./flow.ts";
import { type Bounds, lagsOf, type Lag } from "./lag.ts";
import { type Made, wantedOf } from "./load.ts";
import type { Shown } from "./told.ts";
import type { Waited } from "./waits.ts";

export type About = {
  readonly commit: string;
  readonly host: string;
  readonly cores: string;
  readonly snapshots: string;
};

type Work = Parameters<typeof flowOf>[1];

const minuteMs = 60_000;
const round = (ms: number): string => (Number.isFinite(ms) ? ms.toFixed(0) : "endless");

const cut = (all: ReadonlyArray<number>): string =>
  all.length === 0
    ? "no edits"
    : `half ${round(share(all, 0.5))}, 95% ${round(share(all, 0.95))}, 99% ${round(share(all, 0.99))}, slowest ${round(share(all, 1))} ms, from ${all.length} edits`;

const line = (what: string, text: string): string =>
  `${(what === "" ? "" : `${what}:`).padEnd(25)}${text}`;

function ends(all: ReadonlyArray<Made>): string {
  const counts = [...Map.groupBy(all, ({ end }) => end)].map(
    ([end, list]) => `${list.length} ${end}`,
  );

  return counts.join(", ") || "none";
}

function minutes(all: ReadonlyArray<Waited>): Array<string> {
  const byMinute = Map.groupBy(all, ({ planned: { at } }) => Math.floor(at / minuteMs));

  return [...byMinute]
    .toSorted(([a], [b]) => a - b)
    .map(([minute, list]) => line(`  minute ${minute + 1}`, cut(list.map(({ whole }) => whole))));
}

const row = (cells: ReadonlyArray<string | number>): string =>
  cells
    .map((cell, at) => String(cell).padEnd(at === 0 ? 24 : 9))
    .join("")
    .trimEnd();

function actors(all: ReadonlyArray<Author>): Array<string> {
  return [
    row([
      "",
      "planned",
      "made",
      "saved",
      "after",
      "refused",
      "open",
      "half ms",
      "99% ms",
      "sent 99%",
    ]),
    ...all.map(({ name, planned, made, saved, savedAfter, open, waits }) => {
      const whole = waits.map((each) => each.whole);

      const untilSent = waits.flatMap(({ made: one, untilSent: at }) =>
        one === undefined || one.sentMs === null ? [] : [at],
      );

      return row([
        ...[name, planned, made, saved, savedAfter],
        ...[made - saved - savedAfter - open, open],
        ...[share(whole, 0.5), share(whole, 0.99)].map(round),
        untilSent.length === 0 ? "-" : round(share(untilSent, 0.99)),
      ]);
    }),
  ];
}

function flowLines(
  who: string,
  made: ReadonlyArray<Made>,
  work: Work,
  wanted: number,
): Array<string> {
  const flow = flowOf(made, work);

  return [
    line(
      `${who}, each second`,
      `${flow.made.toFixed(1)} made and ${flow.saved.toFixed(1)} saved in time, of ${(wanted / work.seconds).toFixed(1)} wanted`,
    ),
    line(
      "  waiting for an answer",
      `${flow.mostOpen} at worst, ${flow.openAtEnd} when the work was over`,
    ),
    line("  last answer", `${round(flow.lastAnswerMs)} ms after the work was over`),
  ];
}

const pagesAt = (when: string, pages: ReadonlyArray<Shown>, { head }: Seen): string => {
  const exact = pages.filter((page) => page.isSaved && page.applied >= head);
  const ahead = pages.filter(({ applied, received }) => received > applied).length;

  return `${exact.length} of ${pages.length} show the log up to entry ${head}, the last edit, ${when}${ahead === 0 ? "" : `; ${ahead} had received more than they applied`}`;
};

const spread = (all: ReadonlyArray<number>, unit: string): string =>
  all.length === 0
    ? "not measured"
    : `half ${round(share(all, 0.5))}, 95% ${round(share(all, 0.95))}, 99% ${round(share(all, 0.99))}, worst ${round(share(all, 1))}${unit}`;

function ownWaits(seen: Seen): ReadonlyMap<Made["who"], ReadonlyArray<number>> {
  const backs = new Map(
    seen.settled.flatMap((each) => each.backs.map(({ mark, at }) => [mark, at])),
  );

  const waits = answersOf(seen).flatMap(({ who, mark, at, ms, end }) =>
    end === "saved" && ms !== null && (who !== "agent" || seen.plan.agentsAre === "outside")
      ? [{ who, ms: Math.max(0, (backs.get(mark) ?? Number.POSITIVE_INFINITY) - at - ms) }]
      : [],
  );

  return new Map(
    [...Map.groupBy(waits, ({ who }) => who)].map(([who, list]) => [who, list.map(({ ms }) => ms)]),
  );
}

const highOf = (all: ReadonlyArray<Bounds>): Array<number> => all.map(({ high }) => high);
const lowOf = (all: ReadonlyArray<Bounds>): Array<number> => all.map(({ low }) => low);

function lagLines(seen: Seen): Array<string> {
  const lags = lagsOf(answersOf(seen), seen.end.stored, seen.samples, seen.end.savedAt);
  const own = ownWaits(seen);

  const isTimed = ({ name }: Lag) =>
    name.startsWith("person ") && Number(name.slice("person ".length)) < seen.plan.timed;

  const kindOf = (lag: Lag): string =>
    isTimed(lag)
      ? "timed people"
      : lag.name.startsWith("the ")
        ? lag.name
        : `${lag.name.split(" ")[0]}s`;

  const atOf: Array<ReadonlyArray<number>> = [];

  for (const { at, who } of seen.samples) {
    for (let count = 0; count < who.length; count += 1) {
      atOf.push(at);
    }
  }

  let [ahead, total] = [0, 0];

  for (const { who } of seen.samples) {
    for (const each of who) {
      for (const [at, applied] of each.applied.entries()) {
        total += 1;
        ahead += (each.received[at] ?? 0) > applied ? 1 : 0;
      }
    }
  }

  const byMinute = Map.groupBy(
    lags.flatMap(({ ms }, who) => ms.map((bounds, at) => ({ bounds, at: atOf[who]?.[at] ?? 0 }))),
    ({ at }) => Math.floor((at - seen.from) / minuteMs),
  );

  return [
    line(
      "Own page has it",
      "how long after the server's answer the page of the author had applied the entry",
    ),
    ...[...own].map(([who, all]) => line(`  ${who}`, spread(all, " ms"))),
    line(
      "Client settled",
      "how long after the wire answer the timed client's promise resolved; below 0 if from its entry first",
    ),
    line(
      "",
      spread(
        seen.timed.made.flatMap(({ ms, answeredMs }) =>
          ms === null || answeredMs === null ? [] : [ms - answeredMs],
        ),
        " ms",
      ),
    ),
    line(
      "Others see it",
      "once a second: the oldest saved entry that somebody had not applied, in bounds",
    ),
    line("", "at most: from saved_at, which the server gives before it decides and commits"),
    line(
      "",
      "at least: from the answer that first showed an entry saved, which comes after commit",
    ),
    line(
      "  received ahead",
      `${ahead} of ${total} samples had received more than they had applied`,
    ),
    ...[...Map.groupBy(lags, kindOf)].flatMap(([kind, list]) => [
      line(`  ${kind}`, `at most ${spread(highOf(list.flatMap(({ ms }) => ms)), " ms")}`),
      line(
        "",
        `at least ${spread(lowOf(list.flatMap(({ ms }) => ms)), " ms")}; behind at most ${round(
          share(
            list.flatMap(({ entries }) => highOf(entries)),
            1,
          ),
        )} entries, at least ${round(
          share(
            list.flatMap(({ entries }) => lowOf(entries)),
            1,
          ),
        )}`,
      ),
    ]),
    ...[...byMinute]
      .filter(([minute]) => minute >= 0)
      .toSorted(([a], [b]) => a - b)
      .map(([minute, list]) =>
        line(
          `  minute ${minute + 1}`,
          `at most ${spread(
            list.map(({ bounds }) => bounds.high),
            " ms",
          )}`,
        ),
      ),
    line(
      "Everybody had the end",
      seen.settled.some(({ unobserved }) => unobserved)
        ? "not confirmed by the deadline"
        : seen.settled.some(({ late }) => late.length > 0)
          ? `no: ${seen.settled.reduce((sum, { late }) => sum + late.length, 0)} were behind at their last check`
          : `${round(Math.max(...seen.settled.map(({ tookMs }) => tookMs)))} ms after the last edit's answer arrived`,
    ),
    "",
    row(["", "half ms", "99% ms", "worst ms", "entries"]),
    line("", "up to, from saved_at; the exact commit lies between this and the answers above"),
    ...lags.map(({ name, ms, entries }) =>
      row([
        name,
        ...[
          share(highOf(ms), 0.5),
          share(highOf(ms), 0.99),
          share(highOf(ms), 1),
          share(highOf(entries), 1),
        ].map(round),
      ]),
    ),
  ];
}

export function describe(seen: Seen, about: About, { broken, unsure, slow }: Verdict): string {
  const { plan, timed, others, settled, end } = seen;

  const count = (of: (each: Seen["settled"][number]) => number) =>
    settled.reduce((sum, each) => sum + of(each), 0);

  const wanted = wantedOf(plan);
  const agents = others.filter(({ who }) => who === "agent");
  const people = others.filter(({ who }) => who === "person");

  const groups = groupsOf(seen);
  const waits = groups.at(-1)?.waits ?? [];

  const [withAgent, alone] = [true, false].map((has) =>
    waits.flatMap(({ planned, whole }) =>
      planned.author < plan.timedWithAgent === has ? [whole] : [],
    ),
  );

  const work = { from: seen.from, seconds: plan.seconds };
  const authors = authorsOf(seen);
  const allAnswers = answersOf(seen);
  const timedAnswers = allAnswers.slice(0, timed.made.length);
  const otherAnswers = allAnswers.slice(timed.made.length);
  const answeredPeople = otherAnswers.filter(({ who }) => who === "person");
  const answeredAgents = otherAnswers.filter(({ who }) => who === "agent");

  const missing = [
    "no slow link",
    "no artifacts",
    "no sign-in",
    ...(plan.host === "workerd" ? ["no real Cloudflare", "memory not measured"] : []),
    ...(about.cores === "" ? ["the processes share all processors"] : []),
  ];

  const judged = [
    ...broken.map((each) => `BROKEN: ${each}`),
    ...unsure.map((each) => `COULD NOT MEASURE: ${each}`),
    ...slow.map(
      (who) => `TOO SLOW: fewer than 99 of 100 edits of ${who} were saved within ${goalMs} ms`,
    ),
  ];

  return [
    line("Run", `${about.host}, commit ${about.commit}, ${plan.seconds} s, seed ${plan.seed}`),
    line("Canvas", `${plan.cards} cards, ${end.kept} entries at the end`),
    line(
      "There",
      `${plan.people} people, ${plan.agents} agents ${plan.agentsAre} the server, each of one of the people, and ${plan.viewers} viewers`,
    ),
    line("Processors", about.cores || "not divided"),
    line("NOT in this run", missing.join(", ")),
    "",
    ...groups.flatMap(({ name, waits: mine, fast }) => [
      line(`Edits of ${name}`, `${fast} of ${mine.length} saved within ${goalMs} ms`),
      line("", cut(mine.map(({ whole }) => whole))),
    ]),
    "",
    line("Timed people", cut(waits.map(({ whole }) => whole))),
    line("  with an agent", cut(withAgent ?? [])),
    line("  without one", cut(alone ?? [])),
    line("  planned until sent", cut(waits.map(({ untilSent }) => untilSent))),
    line("  sent until saved", cut(waits.map(({ untilSaved }) => untilSaved))),
    ...minutes(waits),
    line(
      "Its own process",
      `late by ${round(timed.late.most99)} ms in 99%, at worst ${round(timed.late.longest)}`,
    ),
    "",
    line("People made", `${timed.made.length + people.length} of ${wanted.people} edits`),
    line("  timed", ends(timed.made)),
    line("  others", ends(people)),
    line("Agents made", `${agents.length} of ${wanted.agents} edits: ${ends(agents)}`),
    ...flowLines("People", [...timedAnswers, ...answeredPeople], work, wanted.people),
    ...flowLines("Agents", answeredAgents, work, wanted.agents),
    line(
      "Saved later",
      `${count(({ waits: times }) => times)} times, because somebody saved too much or the server was quiet`,
    ),
    line(
      "The server heard nobody",
      `for ${round(timed.deaf.longest)} ms at worst, 99% ${round(timed.deaf.most99)}, half ${round(timed.deaf.half)}`,
    ),
    line(
      "Sent again",
      `${count(({ again }) => again)} edits${plan.agentsAre === "inside" ? ". What agents inside send again, nobody sees" : ""}`,
    ),
    line(
      "Lost connections",
      `${count(({ gone }) => gone.reduce((sum, { lost }) => sum + lost, 0))} before the server was killed`,
    ),
    line(
      "Pages",
      pagesAt(
        "before the kill",
        settled.flatMap(({ pages }) => pages),
        seen,
      ),
    ),
    line("", pagesAt("after it", end.pages, seen)),
    line("Made anew", "never: whoever is refused goes on with the next edit of the list"),
    line("Snapshots", about.snapshots),
    "",
    ...actors(authors),
    line("", "sent 99% is the wire send; for agents inside the server it is not seen, and is -"),
    "",
    ...lagLines(seen),
    "",
    ...(judged.length === 0
      ? [
          "GOOD: no edit is lost or doubled, everybody has the same canvas, and it was still there after a kill.",
        ]
      : judged),
  ].join("\n");
}
