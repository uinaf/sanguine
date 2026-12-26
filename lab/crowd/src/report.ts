import { type Author, authorsOf, goalMs, type Seen, share, tookOf, type Verdict } from "./check.ts";
import { flowOf } from "./flow.ts";
import { type Made, wantedOf } from "./load.ts";
import type { TimedMade } from "./told.ts";

export type About = {
  readonly commit: string;
  readonly host: string;
  readonly cores: string;
  readonly closes: number;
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

const line = (what: string, text: string): string => `${`${what}:`.padEnd(25)}${text}`;

function ends(all: ReadonlyArray<Made>): string {
  const counts = [...Map.groupBy(all, ({ end }) => end)].map(
    ([end, list]) => `${list.length} ${end}`,
  );

  return counts.join(", ") || "none";
}

function minutes(made: ReadonlyArray<TimedMade>): Array<string> {
  const first = Math.min(...made.map(({ at }) => at));
  const byMinute = Map.groupBy(made, ({ at }) => Math.floor((at - first) / minuteMs));

  return [...byMinute]
    .toSorted(([a], [b]) => a - b)
    .map(([minute, list]) => line(`  minute ${minute + 1}`, cut(list.map(tookOf))));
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

function worst(all: ReadonlyArray<Author>): string {
  const [last] = all.toSorted(
    (one, other) => one.saved / one.planned - other.saved / other.planned,
  );

  return last === undefined
    ? "nobody"
    : `${last.name}: ${last.saved} saved of ${last.made} made and ${last.planned} planned`;
}

/** What a person reads. Every number says how many edits it rests on. */
export function describe(seen: Seen, about: About, { broken, unsure, isSlow }: Verdict): string {
  const { plan, timed, others, crowd, end } = seen;
  const wanted = wantedOf(plan);
  const agents = others.filter(({ who }) => who === "agent");
  const people = others.filter(({ who }) => who === "person");

  const [withAgent, alone] = [true, false].map((has) =>
    timed.made.filter(({ hasAgent }) => hasAgent === has).map(tookOf),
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
    ...(isSlow
      ? [`TOO SLOW: fewer than 99 of 100 timed edits were saved within ${goalMs} ms`]
      : []),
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
    line("Timed edits", cut(timed.made.map(tookOf))),
    line("  with an agent", cut(withAgent ?? [])),
    line("  without one", cut(alone ?? [])),
    line("  until it is sent", cut(timed.made.map(({ before }) => before))),
    line("  server and way", cut(timed.made.map(({ way }) => way))),
    line("  after the answer", cut(timed.made.map(({ after }) => after))),
    ...minutes(timed.made),
    line(
      "Its own process",
      `late by ${round(timed.late.most99)} ms in 99%, at worst ${round(timed.late.longest)}`,
    ),
    "",
    line("People made", `${timed.made.length + people.length} of ${wanted.people} edits`),
    line("  timed", ends(timed.made)),
    line("  others", ends(people)),
    line("Agents made", `${agents.length} of ${wanted.agents} edits: ${ends(agents)}`),
    line("Least saved", worst(authors.filter(({ name }) => name.startsWith("person")))),
    line("  of the agents", worst(authors.filter(({ name }) => name.startsWith("agent")))),
    line(
      "  each agent",
      authors.flatMap((one) => (one.name.startsWith("agent") ? [one.saved] : [])).join(" "),
    ),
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
    line("Lost connections", String(about.closes)),
    line("Made anew", "never: whoever is refused goes on with the next edit of the list"),
    line("Snapshots", about.snapshots),
    "",
    ...(judged.length === 0
      ? [
          "GOOD: no edit is lost or doubled, everybody has the same canvas, and it was still there after a kill.",
        ]
      : judged),
  ].join("\n");
}
