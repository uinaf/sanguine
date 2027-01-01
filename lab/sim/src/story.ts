import { deflateRawSync, inflateRawSync } from "node:zlib";

import type { Sender } from "@sanguine.build/proto/v1";
import {
  array,
  boolean,
  check,
  integer,
  literal,
  type InferOutput,
  maxValue,
  maxLength,
  minLength,
  minValue,
  number,
  object,
  optional,
  parse,
  picklist,
  pipe,
  variant,
} from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { damages } from "./snapshots.ts";

const whole = pipe(number(), integer(), minValue(0), maxValue(2 ** 32));
const place = pipe(number(), integer(), minValue(1), maxValue(9));

export const acts = [
  "create",
  "move",
  "delete",
  "create and delete",
  "nothing",
  "set a field twice",
  "trap",
  "spoil good changes",
  "create in a group",
  "put into a group",
  "put into itself",
  "move from anywhere",
  "take out of a group",
  "swap with its group",
  "make a group",
  "delete a group",
  "drag",
  "change the order",
] as const;

/** The name of the field that stops the core of a server. */
export const poison = "poison";

/** No story restores a canvas, so there is only this history. */
export const presentHistory = "history";

/** What happens to a run. An agent starts and finishes its own, and a person stops or undoes it. */
export const runActs = ["start", "finish", "stop", "undo"] as const;

export const cuts = ["clean", "late", "half-open"] as const;
export const stalls = ["up", "down", "both"] as const;
export const tampers = ["drop", "double"] as const;

export const moments = [
  "now",
  "before the commit",
  "during the commit",
  "after the commit",
  "at the claim",
  "at the read",
  "at a new client id",
  "at a new core",
] as const;

export const troubles = [
  "stored, answer lost",
  "stored, answer late",
  "stored, answer unknown",
  "stored, call throws",
  "not stored, answer lost",
  "not stored, answer unknown",
  "not stored, call throws",
  "lands late",
  "unavailable",
  "too large",
  "group too large",
  "claim fails",
  "read fails",
  "client id fails",
] as const;

/** The list of client ids does what it is asked, and its answer comes when the page is gone. */
export const listTroubles = ["client id answers late"] as const;

/** What can happen when a server asks the journal if its claim still holds. */
export const questionTroubles = ["question fails", "question unanswered"] as const;

/** What a server meets while it takes, checks or removes a snapshot. */
export const snapshotTroubles = ["snapshot step fails", "snapshot answer lost"] as const;

export const snapshotMoments = ["before a snapshot step", "after a snapshot step"] as const;

/** What can happen to the calls with which a server takes a canvas, keeps it and gives it back. */
export const claimTroubles = [
  "claim taken, answer lost",
  "extend fails",
  "extend unanswered",
  "extend slow",
  "extend busy",
  "give back unanswered",
] as const;

/** Between two steps of the client. Most bugs that the simulator found were here. */
export const pageMoments = [
  "during a write",
  "after a write",
  "during a write while it starts over",
  "after a write while it starts over",
  "at a new core",
] as const;

/** What a write does to the edits on the device. */
export const effects = [
  "adds an edit",
  "marks an edit",
  "removes an edit",
  "changes no edit",
] as const;

/** What a person does with an edit that ended. `see` is for a saved one, the others are not. */
export const decisions = ["send", "drop", "see"] as const;

const strikes = ["crash", "cut", "core stops", "device full", "no core"] as const;

/** A full device shows during a write, and a core can only stop when it is asked something. */
export const strikesAt: Readonly<
  Record<(typeof pageMoments)[number], readonly [Strike, ...Array<Strike>]>
> = {
  "during a write": ["crash", "cut", "device full"],
  "after a write": ["crash", "cut", "core stops"],
  "during a write while it starts over": ["crash", "cut", "device full"],
  "after a write while it starts over": ["crash", "cut", "core stops"],
  "at a new core": ["crash", "cut", "core stops", "no core"],
};

type Strike = (typeof strikes)[number];

const Step = variant("do", [
  object({
    do: literal("edit"),
    at: whole,
    tab: place,
    act: picklist(acts),
    card: place,
    id: whole,
  }),
  object({
    do: literal("run"),
    at: whole,
    tab: place,
    how: picklist(runActs),
    of: place,
    id: whole,
  }),
  object({
    do: literal("remove"),
    at: whole,
    person: place,
    canvas: optional(place),
    endsRuns: boolean(),
    server: place,
    id: whole,
  }),
  object({ do: literal("cut"), at: whole, tab: place, how: picklist(cuts) }),
  object({
    do: literal("message"),
    at: whole,
    tab: place,
    way: picklist(["up", "down"]),
    how: picklist(tampers),
  }),
  object({ do: literal("slow"), at: whole, tab: place, ms: whole, lasts: whole }),
  object({
    do: literal("slow clock"),
    at: whole,
    tab: place,
    percent: pipe(whole, minValue(1), maxValue(5)),
  }),
  object({ do: literal("stall"), at: whole, tab: place, way: picklist(stalls), lasts: whole }),
  object({
    do: literal("hold"),
    at: whole,
    tab: place,
    cards: pipe(array(place), minLength(1), maxLength(2)),
    lasts: whole,
    id: whole,
  }),
  object({
    do: literal("kill"),
    at: whole,
    server: place,
    when: picklist([...moments, ...snapshotMoments]),
    down: whole,
    vanishes: boolean(),
    gently: optional(boolean(), false),
  }),
  object({
    do: literal("journal"),
    at: whole,
    server: place,
    how: picklist([
      ...troubles,
      ...listTroubles,
      ...questionTroubles,
      ...snapshotTroubles,
      ...claimTroubles,
    ]),
    times: place,
  }),
  object({ do: literal("outage"), at: whole, server: place, lasts: whole }),
  object({ do: literal("still"), at: whole, server: place, lasts: whole }),
  object({ do: literal("route"), at: whole, tab: place, server: place }),
  object({ do: literal("visit"), at: whole, server: place, canvas: optional(place) }),
  object({
    do: literal("trap"),
    at: whole,
    server: place,
    how: picklist(["any", "group", "snapshot"]),
  }),
  object({ do: literal("unreadable"), at: whole, canvas: optional(place) }),
  object({
    do: literal("damage"),
    at: whole,
    canvas: optional(place),
    which: picklist(["newest", "all"]),
    how: picklist(damages),
  }),
  object({
    do: literal("close"),
    at: whole,
    tab: place,
    lasts: whole,
    crashes: boolean(),
    forGood: optional(boolean(), false),
  }),
  object({ do: literal("old copy"), at: whole, tab: place, lasts: whole }),
  object({
    do: literal("decide"),
    at: whole,
    tab: place,
    how: picklist(decisions),
    item: whole,
    id: whole,
  }),
  object({ do: literal("silence"), at: whole, tab: place }),
  object({ do: literal("device"), at: whole, tab: place, ms: whole, lasts: whole }),
  object({ do: literal("page core"), at: whole, tab: place }),
  object({
    do: literal("full"),
    at: whole,
    tab: place,
    times: place,
    stays: optional(boolean(), false),
  }),
  object({
    do: literal("moment"),
    at: whole,
    tab: place,
    when: picklist(pageMoments),
    how: picklist(strikes),
    that: optional(picklist(effects)),
    skip: whole,
    lasts: whole,
  }),
]);

const Story = pipe(
  object({
    seed: whole,
    calm: boolean(),
    tabs: place,
    homes: optional(array(place)),
    authors: optional(array(place)),
    agents: optional(array(whole)),
    servers: place,
    last: place,
    lasts: whole,
    steps: array(Step),
  }),
  check(({ tabs, homes, authors, agents }) =>
    [homes, authors, agents].every((list) => list === undefined || list.length === tabs),
  ),
);

export type Step = InferOutput<typeof Step>;

export type Story = InferOutput<typeof Story>;

export const nameOfCanvas = (number = 1): string => (number === 1 ? "canvas" : `canvas ${number}`);

export const canvasOf = ({ homes }: Pick<Story, "homes">, tab: number): string =>
  nameOfCanvas(homes?.[tab - 1]);

/** Every canvas that somebody opens. */
export const canvasesOf = ({ homes = [], steps }: Story): ReadonlyArray<string> => {
  const visited = steps.flatMap((step) => (step.do === "visit" ? [step.canvas] : []));

  return [...new Set([1, ...homes, ...visited].map(nameOfCanvas))];
};

export const toToken = (story: Story): string =>
  `sim1_${deflateRawSync(JSON.stringify(story), { level: 9 }).toString("base64url")}`;

export function fromToken(token: string): Story {
  if (!token.startsWith("sim1_")) {
    throw new CouldNotRun("a token starts with sim1_");
  }

  try {
    const text = inflateRawSync(Buffer.from(token.slice(5), "base64url"), {
      maxOutputLength: 1_000_000,
    });

    return parse(Story, JSON.parse(text.toString("utf8")));
  } catch (cause) {
    throw new CouldNotRun("this token does not hold a story", { cause });
  }
}

/** From the thread that runs the stories: the one that starts, or the exit code of the run. */
export const Message = object({ story: optional(Story), code: optional(number()) });

const names = ["Ann", "Bo", "Cem", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy"];

export const nameOf = (tab: number): string => names[tab - 1] ?? `tab ${tab}`;

const ownerOf = ({ authors }: Pick<Story, "authors">, tab: number): number =>
  authors?.[tab - 1] ?? tab;

export function senderOf(story: Pick<Story, "authors" | "agents">, tab: number): Sender {
  const owner = ownerOf(story, tab);
  const person = story.agents?.[owner - 1] ?? 0;

  return {
    id: nameOf(owner),
    ...(person > 0 && { agent: { personId: nameOf(person) } }),
  };
}

const whenKilled: Record<(typeof moments | typeof snapshotMoments)[number], string> = {
  "before a snapshot step": " before its next step of a snapshot",
  "after a snapshot step": " after its next step of a snapshot is stored, and before it hears that",
  now: "",
  "before the commit": " as it sends its next batch, which never arrives",
  "during the commit": " while its next batch is on its way, and the batch still lands",
  "after the commit": " after its next batch is stored and before it hears that",
  "at the claim": " during its next claim",
  "at the read": " while it reads the log",
  "at a new client id": " while it stores a new client id",
  "at a new core": " while it opens a core",
};

const seconds = (ms: number): string => `${ms / 1000} s`;

export function inWords(step: Step): string {
  switch (step.do) {
    case "edit":
      return `${nameOf(step.tab)} makes edit ${step.id}: ${step.act}${step.act === "nothing" ? "" : `, card ${step.card}`}`;
    case "run":
      return `${nameOf(step.tab)} ${{ start: "starts a run", finish: "finishes the run", stop: `stops the run of ${nameOf(step.of)}`, undo: `undoes the run of ${nameOf(step.of)}` }[step.how]}, as edit ${step.id}`;
    case "remove":
      return `the operator removes ${nameOf(step.person)} from "${nameOfCanvas(step.canvas)}"${step.endsRuns ? " and ends their runs" : ""}`;
    case "cut":
      return {
        clean: `${nameOf(step.tab)}'s connection is cut, and both sides notice`,
        late: `${nameOf(step.tab)}'s connection is cut. What was sent still reaches the server later`,
        "half-open": `${nameOf(step.tab)}'s connection goes dead, and nobody notices`,
      }[step.how];
    case "message": {
      const way = step.way === "up" ? "from" : "to";

      return {
        drop: `the next message ${way} ${nameOf(step.tab)} is lost`,
        double: `the next message ${way} ${nameOf(step.tab)} arrives twice`,
      }[step.how];
    }

    case "slow":
      return `${nameOf(step.tab)} reads one message in ${seconds(step.ms)}, for ${seconds(step.lasts)}`;
    case "slow clock":
      return `the clock of ${nameOf(step.tab)} runs ${step.percent}% too slow from now on`;
    case "stall":
      return `nothing gets ${{ up: "from", down: "to", both: "from or to" }[step.way]} ${nameOf(step.tab)} for ${seconds(step.lasts)}, and then everything in its order`;
    case "hold":
      return `${nameOf(step.tab)} takes card ${step.cards.join(" and card ")} in the hand for ${seconds(step.lasts)}, moves card ${step.cards[0]} as edit ${step.id} and lets go`;
    case "kill":
      return `server ${step.server} ${step.gently ? "closes its rooms, and dies later," : "is killed"}${whenKilled[step.when]}. It is back after ${seconds(step.down)}${step.vanishes ? ", and nobody notices the dead connections" : ""}`;
    case "journal":
      return `the journal of server ${step.server}, next ${step.times} time(s): ${step.how}`;
    case "outage":
      return `server ${step.server} cannot reach the journal for ${seconds(step.lasts)}`;
    case "still":
      return `server ${step.server} stands still for ${seconds(step.lasts)}`;
    case "route":
      return `the next connection of ${nameOf(step.tab)} goes to server ${step.server}`;
    case "visit":
      return `a stranger knocks at server ${step.server}, so it opens ${step.canvas === undefined ? "the canvas" : `"${nameOfCanvas(step.canvas)}"`}`;
    case "trap":
      return `the core of server ${step.server} stops ${{ any: "on the next group", group: "on the next group of two or more edits", snapshot: "at the next part of a snapshot" }[step.how]}`;
    case "unreadable":
      return `from now on every core that loads the last entry of "${nameOfCanvas(step.canvas)}" stops`;
    case "damage":
      return `${step.which === "all" ? "every checked snapshot" : "the newest checked snapshot"} of "${nameOfCanvas(step.canvas)}" loses a part: ${step.how}`;
    case "close":
      return `${nameOf(step.tab)}'s page ${step.crashes ? "crashes" : "closes"} and opens again after ${seconds(step.lasts)}${step.forGood ? ", in a new tab" : ""}`;
    case "old copy":
      return `after ${seconds(step.lasts)}, the device of ${nameOf(step.tab)} is again as it is now`;
    case "decide":
      return `${nameOf(step.tab)} ${{ send: `sends an edit that was not saved again, as edit ${step.id}`, drop: "drops an edit that was not saved", see: "sees that an edit is saved" }[step.how]} (number ${step.item + 1} of them)`;
    case "silence":
      return `${nameOf(step.tab)}'s connection is cut. On the next one, the server says welcome and nothing more`;
    case "page core":
      return `the core in ${nameOf(step.tab)}'s page stops at its next input`;
    case "device":
      return `the device of ${nameOf(step.tab)} needs ${seconds(step.ms)} for each write, for ${seconds(step.lasts)}`;
    case "moment": {
      const what = {
        crash: `page crashes, and opens again after ${seconds(step.lasts)}`,
        cut: "connection closes",
        "core stops": "core stops",
        "device full": "device is full",
        "no core": "page gets no core",
      }[step.how];

      return `${nameOf(step.tab)}'s ${what}: ${step.when}${step.that === undefined ? "" : ` that ${step.that}`}${step.skip > 0 ? `, after ${step.skip} others` : ""}`;
    }

    case "full":
      return step.stays
        ? `the device of ${nameOf(step.tab)} is full, until the page was live again after the bad day`
        : `the device of ${nameOf(step.tab)} is full, ${step.times} time(s)`;
  }
}

export const tell = (story: Story): string => {
  const { tabs, homes = [], authors = [], agents = [], servers, last, lasts, calm, steps } = story;

  return [
    `${tabs} tab(s), ${servers} server(s)${calm ? ", every delay is the same" : ""}`,
    ...homes.map((home, index) => `  ${nameOf(index + 1)} is on "${nameOfCanvas(home)}"`),
    ...authors.flatMap((author, index) =>
      author === index + 1
        ? []
        : [`  ${nameOf(index + 1)} is another device of ${nameOf(ownerOf(story, index + 1))}`],
    ),
    ...agents.flatMap((person, index) =>
      person === 0 ? [] : [`  ${nameOf(index + 1)} is an agent and works for ${nameOf(person)}`],
    ),
    ...steps.map((step) => `  ${(step.at / 1000).toFixed(3)} s  ${inWords(step)}`),
    `  ${(lasts / 1000).toFixed(3)} s  the bad day is over${servers > 1 ? `, everyone goes to server ${last}, and the other one stops for good` : ""}`,
  ].join("\n");
};
