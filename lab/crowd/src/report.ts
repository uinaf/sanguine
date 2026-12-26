import type { CrowdSeen } from "./told.ts";
import {
  type Author,
  authorsOf,
  goalMs,
  type Seen,
  share,
  groupsOf,
  type Verdict,
} from "./check.ts";
import { flowOf } from "./flow.ts";
import { type Made, wantedOf } from "./load.ts";
import type { Waited } from "./waits.ts";

export type About = {
  readonly commit: string;
  readonly host: string;
  readonly cores: string;
  readonly again: number;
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
    .map((cell, at) => String(cell).padEnd(at === 0 ? 11 : 9))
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
      const untilSent = waits.map((each) => each.untilSent);

      return row([
        ...[name, planned, made, saved, savedAfter],
        ...[made - saved - savedAfter - open, open],
        ...[share(whole, 0.5), share(whole, 0.99), share(untilSent, 0.99)].map(round),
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

const pagesAt = (when: string, pages: CrowdSeen["pages"], last: number): string => {
  const exact = pages.filter((page) => page.isAtTheEnd && page.received === last);

  return `${exact.length} of ${pages.length} compared at exactly entry ${last}, the last edit, ${when}`;
};

export function describe(seen: Seen, about: About, { broken, unsure, slow }: Verdict): string {
  const { plan, timed, others, crowd, end } = seen;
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
    ...flowLines("People", [...timed.made, ...people], work, wanted.people),
    ...flowLines("Agents", agents, work, wanted.agents),
    line(
      "Saved later",
      `${crowd.waits} times, because somebody saved too much or the server was quiet`,
    ),
    line(
      "The server heard nobody",
      `for ${round(timed.deaf.longest)} ms at worst, 99% ${round(timed.deaf.most99)}, half ${round(timed.deaf.half)}`,
    ),
    line(
      "Sent again",
      `${about.again} edits${plan.agentsAre === "inside" ? ". What agents inside send again, nobody sees" : ""}`,
    ),
    line(
      "Lost connections",
      `${seen.gone.reduce((sum, { lost }) => sum + lost, 0)} before the server was killed`,
    ),
    line("Pages", pagesAt("before the kill", crowd.pages, end.last)),
    line("", pagesAt("after it", end.pages, end.last)),
    line("Made anew", "never: whoever is refused goes on with the next edit of the list"),
    line("Snapshots", about.snapshots),
    "",
    ...actors(authors),
    "",
    ...(judged.length === 0
      ? [
          "GOOD: no edit is lost or doubled, everybody has the same canvas, and it was still there after a kill.",
        ]
      : judged),
  ].join("\n");
}
