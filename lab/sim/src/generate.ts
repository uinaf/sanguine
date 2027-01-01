import { luckOf, newRandom, type Random } from "./random.ts";
import {
  claimTroubles,
  cuts,
  decisions,
  effects,
  moments,
  pageMoments,
  questionTroubles,
  stalls,
  snapshotMoments,
  snapshotTroubles,
  type runActs,
  type Step,
  type Story,
  strikesAt,
  tampers,
  troubles,
} from "./story.ts";
import { damages } from "./snapshots.ts";

type Fault = Exclude<
  Step["do"],
  | "damage"
  | "unreadable"
  | "edit"
  | "run"
  | "old copy"
  | "decide"
  | "still"
  | "outage"
  | "hold"
  | "stall"
  | "slow clock"
>;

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
  "silence",
  "silence",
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

const changing = ["adds an edit", "marks an edit", "removes an edit"] as const;

type Moment = Extract<Step, { do: "moment" }>;

function newMoment(
  { between, pick }: Random,
  at: number,
  tab: number,
  when: Moment["when"],
): Moment {
  const [change, ...others] = changing;

  const that =
    when === "at a new core"
      ? undefined
      : when.endsWith("while it starts over")
        ? pick(undefined, change, ...others)
        : pick(undefined, "removes an edit", ...effects);

  return {
    ...{ do: "moment", at, tab, when, how: pick(...strikesAt[when]), that },
    ...{ skip: pick(0, 0, 0, 1, 2), lasts: between(0, 2000) },
  };
}

function newStartOver(random: Random, at: number, tab: number): Array<Step> {
  const { between, chance, pick } = random;

  const causes: readonly [Step, ...Array<Step>] = [
    { do: "full", at, tab, times: 1, stays: false },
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
        ...{ down: between(0, 4000), vanishes: chance(30), gently: chance(35) },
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
      return {
        do: "close",
        at,
        tab,
        lasts: between(0, 5000),
        crashes: chance(70),
        forGood: chance(40),
      };
    case "silence":
      return { do: "silence", at, tab };
    case "page core":
      return { do: "page core", at, tab };
    case "device":
      return { do: "device", at, tab, ms: between(100, 1500), lasts: between(500, 5000) };
    case "moment":
      return newMoment(random, at, tab, pick(...pageMoments));
    case "full":
      return { do: "full", at, tab, times: pick(1, 2), stays: chance(30) };
  }
}

const newDecision = ({ between, pick }: Random, at: number, tab: number): Step => ({
  ...{ do: "decide", at, tab, how: pick(...decisions), item: between(0, 3), id: 0 },
});

function newHomes(seed: number, tabs: number): Array<number> | undefined {
  if (tabs === 1 || luckOf(seed, "canvases") >= 0.25) {
    return undefined;
  }

  const mix = 1 + Math.floor(luckOf(seed, "homes") * (2 ** tabs - 2));

  return Array.from({ length: tabs }, (_, index) => 1 + ((mix >> index) & 1));
}

function newAuthors(seed: number, tabs: number): Array<number> | undefined {
  if (tabs === 1 || luckOf(seed, "authors") >= 0.25) {
    return undefined;
  }

  const second = 2 + Math.floor(luckOf(seed, "second device") * (tabs - 1));
  const first = 1 + Math.floor(luckOf(seed, "first device") * (second - 1));

  return Array.from({ length: tabs }, (_, index) => (index + 1 === second ? first : index + 1));
}

function newQuestionFaults(seed: number, lengthMs: number, servers: number): Array<Step> {
  if (luckOf(seed, "questions") >= 0.25) {
    return [];
  }

  const upTo = (most: number, name: string) => Math.floor(luckOf(seed, name) * most);
  const [first, ...others] = questionTroubles;

  return [
    {
      ...{ do: "journal", at: upTo(lengthMs, "question at"), times: 1 + upTo(3, "question times") },
      server: 1 + upTo(servers, "question server"),
      how: others[upTo(questionTroubles.length, "question how") - 1] ?? first,
    },
  ];
}

function newOutage(seed: number, lengthMs: number, servers: number): Array<Step> {
  const upTo = (most: number, name: string) => Math.floor(luckOf(seed, `outage ${name}`) * most);

  return luckOf(seed, "outage") < 0.1
    ? [
        {
          ...{ do: "outage", at: upTo(lengthMs, "at"), server: 1 + upTo(servers, "server") },
          lasts: 1000 + upTo(45_000, "lasts"),
        },
      ]
    : [];
}

function newSnapshotFaults(
  seed: number,
  lengthMs: number,
  servers: number,
  isTwo: boolean,
): Array<Step> {
  const luck = (name: string) => luckOf(seed, `snapshot ${name}`);

  if (luck("faults") >= 0.4) {
    return [];
  }

  const upTo = (most: number, name: string) => Math.floor(luck(name) * most);
  const at = upTo(lengthMs, "at");
  const server = 1 + upTo(servers, "server");
  const how = damages[upTo(damages.length, "damage")] ?? "changed";
  const canvas = isTwo ? 1 + upTo(2, "canvas") : 1;

  const late = Math.floor(lengthMs * (0.5 + luck("late") / 2));

  const kill: Step = {
    ...{ do: "kill", at: late + 200, server, when: "now", vanishes: false, gently: false },
    down: upTo(1000, "down"),
  };

  switch (upTo(6, "kind")) {
    case 0:
      return [{ do: "damage", at: late, canvas, which: "newest", how }, kill];
    case 1:
      return [{ do: "damage", at: late, canvas, which: "all", how }, kill];
    case 2:
      return [{ do: "trap", at, server, how: "snapshot" }];
    case 3:
      return [
        {
          ...{ do: "journal", at, server, times: 1 + upTo(2, "times") },
          how: snapshotTroubles[upTo(snapshotTroubles.length, "how")] ?? "snapshot answer lost",
        },
      ];
    default:
      return [
        {
          ...{ do: "kill", at, server, down: upTo(3000, "down"), vanishes: luck("vanishes") < 0.3 },
          ...{ gently: luck("gently") < 0.35 },
          when: snapshotMoments[upTo(snapshotMoments.length, "when")] ?? "before a snapshot step",
        },
      ];
  }
}

function newClaimFaults(
  seed: number,
  { lengthMs, tabs, servers }: { lengthMs: number; tabs: number; servers: number },
): Array<Step> {
  if (luckOf(seed, "claims") >= 0.3) {
    return [];
  }

  const upTo = (most: number, name: string) => Math.floor(luckOf(seed, `claims ${name}`) * most);
  const at = upTo(lengthMs, "at");
  const server = 1 + upTo(servers, "server");
  const how = claimTroubles[upTo(claimTroubles.length, "how")] ?? "extend fails";
  const kind = luckOf(seed, "claims kind");
  const stopsAt = (["before the commit", "during the commit", "now"] as const)[upTo(3, "stop at")];

  const stop: Step = {
    ...{ do: "kill", at: at + 1, server, when: stopsAt ?? "now", gently: true },
    ...{ down: upTo(4000, "down"), vanishes: false },
  };

  const trouble: Step = { do: "journal", at, server, how, times: 1 + upTo(9, "times") };

  const steps: Array<Step> =
    kind < 0.45
      ? [{ do: "still", at, server, lasts: 1000 + upTo(9000, "still") }]
      : kind < 0.8
        ? how.startsWith("extend")
          ? [trouble]
          : [
              { ...trouble, times: 1 },
              { ...stop, when: "now" },
            ]
        : [stop];

  if (servers === 1) {
    return steps;
  }

  const moves = Array.from({ length: tabs }, (_, index) => index + 1)
    .filter((tab) => luckOf(seed, `claims move ${tab}`) < 0.6)
    .flatMap((tab): Array<Step> => {
      const later = at + upTo(6000, `move at ${tab}`);

      return [
        { do: "route", at: later, tab, server: 3 - server },
        { do: "cut", at: later, tab, how: cuts[upTo(cuts.length, `cut ${tab}`)] ?? "clean" },
      ];
    });

  return [...steps, ...moves];
}

function newLogFaults(
  seed: number,
  lengthMs: number,
  servers: number,
  isTwo: boolean,
): Array<Step> {
  if (luckOf(seed, "unreadable entry") >= 0.1) {
    return [];
  }

  const upTo = (most: number, name: string) =>
    Math.floor(luckOf(seed, `unreadable ${name}`) * most);

  const at = Math.floor(lengthMs * (0.2 + luckOf(seed, "unreadable at") / 2));

  return [
    { do: "unreadable", at, canvas: isTwo ? 1 + upTo(2, "canvas") : 1 },
    {
      ...{ do: "kill", at: at + upTo(1000, "kill"), server: 1 + upTo(servers, "server") },
      ...{ when: "now", down: upTo(1000, "down"), vanishes: false, gently: false },
    },
  ];
}

type Around = {
  readonly tabs: number;
  readonly authors: ReadonlyArray<number> | undefined;
  readonly lengthMs: number;
  readonly firstId: number;
};

type Agent = {
  readonly agents: Array<number>;
  readonly steps: Array<Step>;
  readonly onlyMoves: boolean;
  readonly worksUntil: number;
};

function newAgent(seed: number, { tabs, authors, lengthMs, firstId }: Around): Agent | undefined {
  if (luckOf(seed, "agent") >= 0.3) {
    return undefined;
  }

  const upTo = (most: number, name: string) => Math.floor(luckOf(seed, `agent ${name}`) * most);
  const tab = 1 + upTo(tabs, "tab");
  const owner = authors?.[tab - 1] ?? tab;
  const other = 1 + upTo(tabs, "stops");
  const started = 100 + upTo(300, "starts");
  const over = started + upTo(lengthMs, "ends");
  const isStopped = other !== tab && luckOf(seed, "agent stopped") < 0.6;
  let id = firstId;

  const run = (how: (typeof runActs)[number], at: number, by = tab): Step => ({
    ...{ do: "run", at, tab: by, how, of: tab, id: id++ },
  });

  const steps = [run("start", started), isStopped ? run("stop", over, other) : run("finish", over)];

  if (luckOf(seed, "agent ended twice") < 0.4) {
    const again = over + upTo(400, "ends again");

    steps.push(isStopped ? run("stop", again, other) : run("finish", again));
  }

  if (luckOf(seed, "agent again") < 0.5) {
    steps.push(run("start", over + upTo(2000, "again")));
  }

  if (luckOf(seed, "agent crashes") < 0.3) {
    steps.push({
      ...{ do: "close", at: started + upTo(lengthMs, "crash"), tab, crashes: true },
      ...{ lasts: upTo(3000, "is away"), forGood: false },
    });
  }

  const people = Array.from({ length: tabs }, (_, index) => index + 1).filter(
    (each) => (authors?.[each - 1] ?? each) !== owner,
  );

  if (people.length > 0 && luckOf(seed, "agent undone") < 0.7) {
    const undone = started + upTo(lengthMs + 3000, "undone");
    const who = () => people[upTo(people.length, `undone by ${id}`)];
    const later = [0, upTo(300, "undone again"), upTo(4000, "late undo")];

    if (luckOf(seed, "agent undone after a reload") < 0.4) {
      const by = who() ?? tab;
      const lasts = upTo(300, "reload lasts");

      steps.push(
        { do: "cut", at: undone, tab: by, how: "half-open" },
        {
          ...{ do: "edit", at: undone + 10, tab: by, id: id++ },
          ...{ act: "create", card: 1 + upTo(5, "card") },
        },
        { do: "close", at: undone + 60, tab: by, crashes: true, lasts, forGood: true },
        {
          ...{ do: "slow", at: undone + 60 + lasts + upTo(200, "slow again"), tab: by },
          ...{ ms: 500 + upTo(1500, "how slow again"), lasts: 100 },
        },
        ...[100, 200, 300, 500, 1000].map((ms) => run("undo", undone + 60 + lasts + ms, by)),
      );
    } else {
      steps.push(...later.map((ms) => run("undo", undone + ms, who())));
    }
  }

  return {
    worksUntil: over,
    onlyMoves: luckOf(seed, "agent only moves") < 0.7,
    agents: Array.from({ length: tabs }, (_, index) =>
      index + 1 === owner ? 1 + (owner % Math.max(tabs, 2)) : 0,
    ),
    steps,
  };
}

type Act = Extract<Step, { do: "edit" }>["act"];

const inTrees: readonly [Act, ...Array<Act>] = [
  ...(["put into a group", "put into a group", "put into a group", "drag", "drag"] as const),
  ...(["take out of a group", "make a group", "change the order"] as const),
  ...(["swap with its group", "move from anywhere", "put into itself"] as const),
];

function withGroups(seed: number, act: Act, id: number): Act {
  const luck = luckOf(seed, `group ${id}`);

  if (luckOf(seed, "groups") >= 0.6 || id <= 2) {
    return act;
  }

  switch (act) {
    case "create":
      return luck < 0.5 ? "create in a group" : act;
    case "move":
      return inTrees[Math.floor((luck / 0.7) * inTrees.length)] ?? act;
    case "delete":
      return luck < 0.6 ? "delete a group" : act;
    default:
      return act;
  }
}

type Shared = Pick<Around, "tabs" | "firstId"> & {
  readonly worksUntil: number;
  readonly homes: ReadonlyArray<number> | undefined;
  readonly isAgent: (tab: number) => boolean;
};

function newHolds(
  seed: number,
  { tabs, homes, worksUntil, firstId, isAgent }: Shared,
): Array<Step> {
  const upTo = (most: number, name: string) => Math.floor(luckOf(seed, `hold ${name}`) * most);
  const all = Array.from({ length: tabs }, (_, index) => index + 1);
  const agents = all.filter(isAgent);

  const people = all.filter(
    (tab) =>
      !isAgent(tab) &&
      agents.some((agent) => (homes?.[agent - 1] ?? 1) === (homes?.[tab - 1] ?? 1)),
  );

  if (people.length === 0 || luckOf(seed, "hold") >= 0.3) {
    return [];
  }

  let id = firstId;

  return Array.from({ length: 1 + upTo(3, "count") }, (_, index) => index).flatMap((nth) => {
    const at = 500 + upTo(worksUntil, `at ${nth}`);

    const lasts =
      1000 + upTo(luckOf(seed, `hold long ${nth}`) < 0.5 ? 4000 : 19_000, `lasts ${nth}`);

    const tab = people[upTo(people.length, `by ${nth}`)] ?? 1;
    const card = 1 + upTo(5, `card ${nth}`);
    const other = 1 + ((card + upTo(4, `other ${nth}`)) % 5);

    const near = agents.filter((agent) => (homes?.[agent - 1] ?? 1) === (homes?.[tab - 1] ?? 1));
    const agent = near[upTo(near.length, `agent ${nth}`)] ?? 1;

    const wishes =
      luckOf(seed, `hold wanted ${nth}`) < 0.5
        ? Array.from({ length: 1 + upTo(4, `wishes ${nth}`) }, (__, wish): Step => ({
            ...{ do: "edit", at: at + upTo(lasts + 500, `wish ${nth} ${wish}`), tab: agent },
            ...{ act: "move", card, id: id++ },
          }))
        : [];

    const stalled = upTo(lasts, `stall at ${nth}`);

    const stall: Step = {
      ...{
        do: "stall",
        at: at + stalled,
        tab,
        way: stalls[upTo(stalls.length, `way ${nth}`)] ?? "up",
      },
      lasts: 500 + upTo(5500, `stall lasts ${nth}`),
    };

    const hold: Step = {
      ...{ do: "hold", at, tab, lasts, id: id++ },
      cards: luckOf(seed, `hold two ${nth}`) < 0.3 ? [card, other] : [card],
    };

    const create: Step = { do: "edit", at: at - 200, tab, act: "create", card, id: id++ };

    const late: Step = {
      ...{ do: "edit", at: at + lasts + 1000 + upTo(9000, `late ${nth}`), tab: agent },
      ...{ act: "move", card, id: id++ },
    };

    const undo: Step = {
      ...{ do: "run", at: at + upTo(lasts, `undo ${nth}`), tab, how: "undo", of: agent, id: id++ },
    };

    const slow: Step = {
      ...{ do: "slow clock", at, tab, percent: 1 + upTo(5, `slow ${nth}`) },
    };

    const isSometimes = (name: string, share: number) =>
      luckOf(seed, `hold ${name} ${nth}`) < share;

    return [
      ...[create, hold, ...wishes],
      ...(isSometimes("stalled", 0.5) ? [stall] : []),
      ...(isSometimes("wanted late", 0.5) ? [late] : []),
      ...(isSometimes("undone", 0.4) ? [undo] : []),
      ...(isSometimes("counted slowly", 0.3) ? [slow] : []),
    ];
  });
}

function newUndoStory(seed: number, servers: number): Story {
  const { between, chance, pick } = newRandom(seed);
  const tabs = pick(3, 3, 4);
  const people = Array.from({ length: tabs - 1 }, (_, index) => index + 1);
  const agent = tabs;
  const steps: Array<Step> = [];
  let id = 1;
  const person = (index: number): number => people[index % people.length] ?? 1;

  const edit = (at: number, tab: number, act: Act, card: number): Step => ({
    do: "edit",
    at,
    tab,
    act,
    card,
    id: id++,
  });

  const run = (
    at: number,
    tab: number,
    how: "start" | "finish" | "stop" | "undo",
    of: number,
  ): Step => ({
    do: "run",
    at,
    tab,
    how,
    of,
    id: id++,
  });

  const undoAt = 7000 + Math.floor(luckOf(seed, "undo at") * 1200);
  const hold = luckOf(seed, "undo hold") < 0.5;
  const holdAt = undoAt - 400;
  const holdLasts = 2200 + Math.floor(luckOf(seed, "undo hold lasts") * 1000);
  const killAt = undoAt - 50 - Math.floor(luckOf(seed, "undo kill at") * 250);
  const killWhen = pick("before the commit", "during the commit", "after the commit");
  const undoBy = (): number => between(1, tabs - 1);

  steps.push(
    edit(100, person(0), "create", 1),
    edit(300, person(1), "create", 2),
    edit(500, person(0), "create", 3),
    edit(700, person(1), "create", 4),
    edit(900, person(0), "create", 5),
    run(1500, agent, "start", agent),
    edit(1700, agent, "create", 6),
    edit(1900, agent, "create", 7),
    edit(2100, agent, "create", 8),
    edit(2300, agent, "move", 2),
    edit(2350, agent, "move", 5),
    edit(2500, agent, "drag", 5),
    edit(2700, agent, "make a group", 1),
    edit(2900, agent, "make a group", 2),
    edit(3100, agent, "delete", 3),
    edit(3300, agent, "delete", 4),
    edit(4600, person(1), "move", 2),
    edit(4700, person(0), "move", 6),
    edit(4800, person(0), "drag", 2),
    edit(5000, person(1), "delete", 7),
    edit(5200, person(1), "take out of a group", 1),
  );

  if (chance(50)) {
    steps.push(run(3500, agent, "finish", agent));
  }

  if (hold) {
    steps.push({
      do: "hold",
      at: holdAt,
      tab: person(2),
      cards: [5],
      lasts: holdLasts,
      id: id++,
    });
  }

  steps.push(run(undoAt, undoBy(), "undo", agent));

  if (luckOf(seed, "undo twice") < 0.35) {
    steps.push(
      run(undoAt + Math.floor(luckOf(seed, "undo again at") * 300), undoBy(), "undo", agent),
    );
  }

  if (luckOf(seed, "undo late") < 0.15) {
    steps.push(
      run(undoAt + 700 + Math.floor(luckOf(seed, "undo late at") * 1000), undoBy(), "undo", agent),
    );
  }

  steps.push({
    do: "kill",
    at: killAt,
    server: 1,
    when: killWhen,
    down: 100 + Math.floor(luckOf(seed, "undo kill down") * 700),
    vanishes: luckOf(seed, "undo kill vanishes") < 0.3,
    gently: false,
  });

  const lastAt = Math.max(...steps.map((step) => step.at + (step.do === "hold" ? step.lasts : 0)));

  return {
    seed,
    calm: true,
    tabs,
    servers,
    last: between(1, servers),
    agents: Array.from({ length: tabs }, (_, index) => (index + 1 === agent ? 1 : 0)),
    lasts: lastAt + 2500,
    steps: steps.toSorted((one, other) => one.at - other.at),
  };
}

/** The same seed always gives the same story. */
export function newStory(seed: number, servers: number, undo = false): Story {
  if (undo) {
    return newUndoStory(seed, servers);
  }

  const random = newRandom(seed);
  const { between, chance, pick } = random;
  const lengthMs = pick(3000, 10_000, 30_000);
  const steps: Array<Step> = [];
  const edits: Array<Extract<Step, { do: "edit" }>> = [];
  const editCount = between(3, 24);
  const tabs = between(1, 4);
  const homes = newHomes(seed, tabs);
  const authors = newAuthors(seed, tabs);

  for (let id = 1; id <= editCount; id += 1) {
    edits.push({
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

  const moveOne = (where: { readonly at: number; readonly tab?: number }): void => {
    const index = between(0, editCount - 1);
    const edit = edits[index];

    if (edit !== undefined) {
      edits[index] = { ...edit, ...where };
    }
  };

  for (let count = between(0, 9); count > 0; count -= 1) {
    steps.push(newFault(random, between(0, lengthMs), tabs, servers));
  }

  for (let count = pick(0, 0, 1, 2); count > 0; count -= 1) {
    const at = between(0, lengthMs);
    const tab = between(1, tabs);

    for (const later of [0, between(50, 1000), between(500, 3000)]) {
      moveOne({ at: at + later, tab });
    }

    steps.push(...newStartOver(random, at, tab));
  }

  if (chance(20)) {
    const at = between(0, lengthMs);

    for (const later of [0, 20, 25, 30]) {
      moveOne({ at: at + later });
    }

    steps.push({
      ...{ do: "journal", at: at + 20, server: between(1, servers), times: pick(5, 6) },
      how: pick("group too large", "unavailable"),
    });
  }

  if (chance(10)) {
    const tab = between(1, tabs);

    for (let count = pick(1, 1, 2); count > 0; count -= 1) {
      const at = between(0, lengthMs);
      const lasts = between(100, 8000);

      steps.push(
        { do: "old copy", at, tab, lasts },
        newDecision(random, at + lasts + between(500, 6000), tab),
      );
    }
  }

  if (chance(35)) {
    const tab = between(1, tabs);
    const at = between(200, lengthMs);
    const lasts = between(0, 2000);

    for (const later of [30, 60, 90]) {
      moveOne({ at: at + later, tab });
    }

    moveOne({ at: at + between(200, 4000), tab: between(1, tabs) });

    const isCut = chance(50);
    const away: Step = { do: "cut", at: at + between(0, 80), tab, how: pick(...cuts) };
    const slow: Step = { do: "slow", at, tab, ms: between(200, 3000), lasts: 1000 };

    steps.push(isCut ? away : slow, {
      ...{ do: "close", at: at + between(90, 400), tab, lasts },
      ...{ crashes: chance(70), forGood: true },
    });

    for (let count = between(1, 4); count > 0; count -= 1) {
      steps.push(newDecision(random, at + lasts + between(500, 9000), tab));
    }
  }

  for (let count = pick(0, 0, 1, 2, 4); count > 0; count -= 1) {
    steps.push(newDecision(random, between(500, lengthMs + 3000), between(1, tabs)));
  }

  const spoil = (edit: Extract<Step, { do: "edit" }>): Step => {
    if (
      agent?.onlyMoves === true &&
      agent.agents[(authors?.[edit.tab - 1] ?? edit.tab) - 1] !== 0
    ) {
      return { ...edit, act: "move" };
    }

    return edit.act === "move" && luckOf(seed, `spoil ${edit.id}`) < 0.1
      ? { ...edit, act: "spoil good changes" }
      : { ...edit, act: withGroups(seed, edit.act, edit.id) };
  };

  const claimFaults = newClaimFaults(seed, { lengthMs, tabs, servers });

  const lasts =
    Math.max(lengthMs, ...[...steps, ...claimFaults].map(({ at }) => at)) + between(1, 3000);

  const agent = newAgent(seed, { tabs, authors, lengthMs, firstId: editCount + steps.length + 1 });

  const decided = steps.map((step, index): Step => {
    if (step.do === "visit" && homes !== undefined) {
      return { ...step, canvas: luckOf(seed, `visit ${index}`) < 0.5 ? 1 : 2 };
    }

    if (step.do !== "decide") {
      return step;
    }

    return { ...step, id: editCount + 1 + index };
  });

  const holds = newHolds(seed, {
    ...{ tabs, homes, worksUntil: agent?.worksUntil ?? 0 },
    firstId: editCount + steps.length + 1 + (agent?.steps.length ?? 0),
    isAgent: (tab) => (agent?.agents[(authors?.[tab - 1] ?? tab) - 1] ?? 0) > 0,
  });

  return {
    ...{ seed, calm: false, tabs, servers, last: between(1, servers) },
    ...(homes && { homes }),
    ...(authors && { authors }),
    ...(agent && { agents: agent.agents }),
    lasts: Math.max(
      lasts,
      ...(agent?.steps ?? []).map(({ at }) => at + 1),
      ...holds.map((step) => step.at + (step.do === "hold" ? step.lasts : 0) + 1),
    ),
    steps: [
      ...edits.map(spoil),
      ...decided,
      ...newQuestionFaults(seed, lengthMs, servers),
      ...newOutage(seed, lengthMs, servers),
      ...newSnapshotFaults(seed, lengthMs, servers, homes !== undefined),
      ...claimFaults,
      ...newLogFaults(seed, lengthMs, servers, homes !== undefined),
      ...(agent?.steps ?? []),
      ...holds,
    ].toSorted((one, other) => one.at - other.at),
  };
}
