import { newRandom, type Random } from "./random.ts";
import {
  cuts,
  moments,
  pageMoments,
  type Step,
  type Story,
  strikesAt,
  tampers,
  troubles,
} from "./story.ts";

type Fault = Exclude<Step["do"], "edit">;

const faults: readonly [Fault, ...Array<Fault>] = [
  "cut",
  "cut",
  "cut",
  "message",
  "slow",
  "kill",
  "kill",
  "kill",
  "journal",
  "journal",
  "journal",
  "journal",
  "route",
  "route",
  "visit",
  "trap",
  "close",
  "close",
  "full",
  "device",
  "page core",
  "moment",
  "moment",
  "moment",
];

const whileStartingOver = [
  "during a write while it starts over",
  "after a write while it starts over",
  "at a new core",
] as const;

type Moment = Extract<Step, { do: "moment" }>;

function newMoment(
  { between, pick }: Random,
  at: number,
  tab: number,
  when: Moment["when"],
): Moment {
  return {
    ...{ do: "moment", at, tab, when, how: pick(...strikesAt[when]) },
    ...{ skip: pick(0, 0, 0, 1, 2), lasts: between(0, 2000) },
  };
}

function newStartOver(random: Random, at: number, tab: number): Array<Step> {
  const { between, chance, pick } = random;

  const causes: readonly [Step, ...Array<Step>] = [
    { do: "full", at, tab, times: 1 },
    { do: "page core", at, tab },
    { do: "message", at, tab, way: "down", how: pick(...tampers) },
    newMoment(random, at, tab, "after a write"),
  ];

  const device: Step = { do: "device", at, tab, ms: between(100, 1500), lasts: 5000 };

  return [
    pick(...causes),
    ...Array.from({ length: between(1, 2) }, () =>
      newMoment(random, at, tab, pick(...whileStartingOver)),
    ),
    ...(chance(40) ? [device] : []),
  ];
}

function newFault(random: Random, at: number, tabs: number, servers: number): Step {
  const { between, chance, pick } = random;
  const tab = between(1, tabs);
  const server = between(1, servers);

  switch (pick(...faults)) {
    case "cut":
      return { do: "cut", at, tab, how: pick(...cuts) };
    case "message":
      return { do: "message", at, tab, way: pick("up", "down"), how: pick(...tampers) };
    case "slow":
      return { do: "slow", at, tab, ms: between(500, 6000), lasts: between(2000, 15_000) };
    case "kill":
      return {
        ...{ do: "kill", at, server, when: pick(...moments) },
        ...{ down: between(0, 4000), vanishes: chance(30) },
      };
    case "journal":
      return { do: "journal", at, server, how: pick(...troubles), times: pick(1, 1, 2, 5, 6) };
    case "route":
      return { do: "route", at, tab, server };
    case "visit":
      return { do: "visit", at, server };
    case "trap":
      return { do: "trap", at, server, how: pick("any", "group") };
    case "close":
      return { do: "close", at, tab, lasts: between(0, 5000), crashes: chance(70) };
    case "page core":
      return { do: "page core", at, tab };
    case "device":
      return { do: "device", at, tab, ms: between(100, 1500), lasts: between(500, 5000) };
    case "moment":
      return newMoment(random, at, tab, pick(...pageMoments));
    case "full":
      return { do: "full", at, tab, times: pick(1, 2) };
  }
}

/** The same seed always gives the same story. */
export function newStory(seed: number, servers: number): Story {
  const random = newRandom(seed);
  const { between, chance, pick } = random;
  const lengthMs = pick(3000, 10_000, 30_000);
  const steps: Array<Step> = [];
  const editCount = between(3, 24);
  const tabs = between(1, 4);

  for (let id = 1; id <= editCount; id += 1) {
    steps.push({
      ...{ do: "edit", at: between(200, lengthMs), tab: between(1, tabs), id },
      act:
        id <= 2
          ? "create"
          : pick(
              ...(["create", "create", "move", "move", "move", "move", "move", "move"] as const),
              ...([
                "delete",
                "create and delete",
                "nothing",
                "set a field twice",
                chance(20) ? "trap" : "move",
              ] as const),
            ),
      card: id <= 2 ? id : between(1, 5),
    });
  }

  for (let count = between(0, 9); count > 0; count -= 1) {
    steps.push(newFault(random, between(0, lengthMs), tabs, servers));
  }

  for (let count = pick(0, 0, 1, 2); count > 0; count -= 1) {
    steps.push(...newStartOver(random, between(0, lengthMs), between(1, tabs)));
  }

  return {
    ...{ seed, calm: false, tabs, servers, last: between(1, servers) },
    lasts: lengthMs + between(1, 3000),
    steps: steps.toSorted((one, other) => one.at - other.at),
  };
}
