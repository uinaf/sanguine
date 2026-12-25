import {
  changeSnapshot,
  dropSnapshots,
  newNameIn,
  slip,
  spend,
  withJob,
  withJournal,
  withServer,
  withStory,
} from "./change.ts";
import type { Steps } from "./change.ts";
import {
  checkedOf,
  isAfterStart,
  isRight,
  isUsable,
  isWhole,
  noDamage,
  serverNames,
} from "./state.ts";
import type { Claim, Job, Rules, Server, ServerName, Serving, Snapshot, State } from "./state.ts";

export const serverSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    if (server.phase === "down") {
      return claims(state, name);
    }

    const crashes =
      state.story.left.crash > 0
        ? [
            {
              name: `${name} crashes`,
              next: withServer(spend(state, "crash"), name, { phase: "down" }),
            },
          ]
        : [];

    return [...ownSteps(rules, state, name, server), ...crashes];
  });

const claims = (state: State, name: ServerName): Steps => {
  const { history } = state.journal;

  const isAlone = serverNames.every((each) => {
    const server = state.servers[each];

    return server.phase === "down" || server.history !== history;
  });

  if (!isAlone && state.story.left.takeover === 0) {
    return [];
  }

  const fence = state.journal.fence + 1;
  const paid = isAlone ? state : spend(state, "takeover");

  return [
    {
      name: `${name} claims`,
      next: withServer(withJournal(paid, { fence }), name, {
        phase: "picks a snapshot",
        history,
        fence,
      }),
    },
  ];
};

const ownSteps = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: Exclude<Server, { phase: "down" }>,
): Steps => {
  const { fence, history } = state.journal;
  const isLate = server.fence !== fence || server.history !== history;
  const steps = stepsOf(rules, state, name, server);

  const mayGoOn =
    (server.fence === fence || !rules.has("every step checks the fence")) &&
    (server.history === history || !rules.has("every step checks the history id"));

  const allowed = steps.filter(
    ({ needs }) => !isLate || (needs === "fence" && mayGoOn) || needs === "nothing",
  );

  return isLate
    ? [
        ...allowed,
        {
          name: `${name} learns that it lost its claim`,
          next: withServer(state, name, { phase: "down" }),
        },
      ]
    : allowed;
};

interface OwnStep {
  readonly name: string;
  readonly next: State;
  readonly needs: "claim" | "fence" | "nothing";
}

type OwnSteps = ReadonlyArray<OwnStep>;

const stepsOf = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: Exclude<Server, { phase: "down" }>,
): OwnSteps => {
  if (server.phase === "picks a snapshot") {
    return [picks(rules, state, name, server)];
  }

  if (server.phase === "reads the log") {
    return [readsOn(state, name, server)];
  }

  const { log, history, job } = server;
  const position = log.length;

  const saves: OwnSteps =
    position < rules.edits
      ? [
          {
            name: `${name} saves entry ${position + 1}`,
            next: withServer(withJournal(state, { log: `${log}${history}` }), name, {
              ...server,
              log: `${log}${history}`,
            }),
            needs: "claim",
          },
        ]
      : [];

  return [
    ...saves,
    ...(job ? goesOn(rules, state, name, job) : begins(rules, state, name, server)),
    ...deletesOne(state, name),
  ];
};

const picks = (
  rules: Rules,
  state: State,
  name: ServerName,
  { history, fence }: Claim,
): OwnStep => {
  const { journal, story } = state;

  const candidates = rules.has("a start takes only a checked snapshot")
    ? checkedOf(journal)
    : journal.snapshots.filter(({ tag }) => tag === "checked" || tag === "stored");

  const snapshot = candidates.findLast(
    (each) =>
      (isWhole(each) || !rules.has("a start passes over a damaged snapshot")) &&
      isAfterStart(journal, each.position),
  );

  const next: Server = { phase: "reads the log", history, fence, log: snapshot?.log ?? "" };

  if (snapshot) {
    const picked = withServer(state, name, next);

    return {
      name: `${name} picks the snapshot at ${snapshot.position}`,
      next: isRight(journal, snapshot)
        ? picked
        : slip(picked, "a canvas opens with something else than its entries"),
      needs: "claim",
    };
  }

  const isWholeLog = isAfterStart(journal, 0);

  if (isWholeLog && rules.has("a start without a snapshot begins with entry 1")) {
    return {
      name: `${name} finds no snapshot and begins with entry 1`,
      next: withServer(state, name, next),
      needs: "claim",
    };
  }

  if (!isWholeLog && !rules.has("a canvas that lacks its first entries does not open")) {
    return {
      name: `${name} opens the canvas without its first entries`,
      next: slip(state, "a canvas opens with something else than its entries"),
      needs: "claim",
    };
  }

  const isExcused = story.damage.count >= story.damage.needed && !isWholeLog;
  const refused = withStory(state, { isRefused: true });

  return {
    name: `${name} does not open the canvas`,
    next: isExcused ? refused : slip(refused, "a canvas does not open, although it can"),
    needs: "claim",
  };
};

const readsOn = (
  state: State,
  name: ServerName,
  { history, fence, log }: Extract<Server, { phase: "reads the log" }>,
): OwnStep => {
  const { journal } = state;

  if (!isAfterStart(journal, log.length)) {
    return {
      name: `${name} hears that the log starts later`,
      next: withServer(state, name, { phase: "picks a snapshot", history, fence }),
      needs: "claim",
    };
  }

  const opened = withServer(state, name, {
    phase: "serving",
    history,
    fence,
    log: journal.log,
    job: null,
  });

  const isHole = log.length + 1 < journal.firstEntry && log.length < journal.log.length;

  return {
    name: `${name} opens the canvas`,
    next: isHole ? slip(opened, "a reader finds a hole") : opened,
    needs: "claim",
  };
};

const begins = (rules: Rules, state: State, name: ServerName, server: Serving): OwnSteps => [
  ...takesSnapshot(rules, state, name, server),
  ...installs(rules, state, name),
  ...finds(state, name),
  ...looks(rules, state, name),
];

const takesSnapshot = (
  rules: Rules,
  state: State,
  name: ServerName,
  { log }: Serving,
): OwnSteps => {
  const position = log.length;
  const { snapshots } = state.journal;
  const newest = checkedOf(state.journal).at(-1)?.position ?? 0;
  const isWaiting = snapshots.some(({ tag }) => tag === "stored");
  const wrong = snapshots.filter(({ tag }) => tag === "wrong").length;

  if (isWaiting || position <= newest || wrong >= 2) {
    return [];
  }

  const take = (from: State, isWrong: boolean): OwnStep => {
    const snapshot: Snapshot = {
      name: rules.has("a name is never used twice") ? newNameIn(from) : position,
      position,
      log,
      tag: "being written",
      parts: 0,
      isWrong,
      isDamaged: false,
    };

    const others = snapshots.filter((each) => each.name !== snapshot.name);
    const next = withJournal(from, { snapshots: [...others, snapshot] });

    return {
      name: `${name} begins a ${isWrong ? "wrong " : ""}snapshot at ${position}`,
      next: withJob(next, name, { tag: "write", name: snapshot.name, log }),
      needs: "fence",
    };
  };

  return [
    take(state, false),
    ...(state.story.left.wrong > 0 ? [take(spend(state, "wrong"), true)] : []),
  ];
};

const installs = (rules: Rules, state: State, name: ServerName): OwnSteps => {
  const { checker } = state;

  if (checker.tag !== "answers") {
    return [];
  }

  const idle: State = { ...state, checker: { tag: "idle" } };

  if (checker.found === "good") {
    const next = changeSnapshot(idle, checker.name, { tag: "checked" });

    return [
      {
        name: `${name} hears that the snapshot is good`,
        next: dropSnapshots(next, ({ tag }) => tag === "wrong"),
        needs: "fence",
      },
    ];
  }

  const isKept = checker.found === "wrong" && rules.has("two wrong snapshots in a row are enough");

  const next = isKept
    ? changeSnapshot(idle, checker.name, { tag: "wrong" })
    : dropSnapshots(idle, (each) => each.name === checker.name);

  const wrong = next.journal.snapshots.filter(({ tag }) => tag === "wrong");
  const isTooEarly = wrong.length >= 2 && wrong.some((each) => each.isDamaged && !each.isWrong);

  return [
    {
      name: `${name} hears that the snapshot is ${checker.found}`,
      next: isTooEarly ? slip(next, "snapshots stop, because a part was damaged") : next,
      needs: "fence",
    },
  ];
};

const finds = (state: State, name: ServerName): OwnSteps => {
  const checked = checkedOf(state.journal);
  const damaged = checked.find((each) => !isWhole(each));

  const canCheckNext =
    checked.some((each) => isUsable(state.journal, each)) || isAfterStart(state.journal, 0);

  return damaged && canCheckNext
    ? [
        {
          name: `${name} finds the snapshot at ${damaged.position} damaged`,
          next: dropSnapshots(state, (each) => each.name === damaged.name),
          needs: "fence",
        },
      ]
    : [];
};

const looks = (rules: Rules, state: State, name: ServerName): OwnSteps => {
  const { journal } = state;
  const checked = checkedOf(journal);
  const [newer, older] = checked.toReversed();
  const canSkip = !rules.has("both snapshots are looked at before anything is deleted");

  if (!newer || !older || !(canSkip || (isUsable(journal, newer) && isUsable(journal, older)))) {
    return [];
  }

  const looked = withStory(state, { damage: noDamage });
  const step = `${name} looks at both snapshots`;
  const least = rules.has("a snapshot goes only when two newer ones are checked") ? 3 : 2;
  const [oldest] = checked;

  const drops: OwnSteps =
    oldest && checked.length >= least
      ? [
          {
            name: `${step} to drop the one at ${oldest.position}`,
            next: withJob(looked, name, { tag: "drop", name: oldest.name }),
            needs: "claim",
          },
        ]
      : [];

  const last = rules.has("only entries below the older snapshot are deleted") ? older : newer;
  const count = Math.max(0, last.position - journal.start);

  return [
    ...drops,
    ...Array.from({ length: count }, (_, before) => journal.start + before + 1).map(
      (start): OwnStep => ({
        name: `${step} to delete the entries before ${start}`,
        next: withJob(looked, name, { tag: "delete", start }),
        needs: "claim",
      }),
    ),
  ];
};

const goesOn = (rules: Rules, state: State, name: ServerName, job: Job): OwnSteps => {
  const steps = job.tag === "write" ? writes(state, name, job) : ends(rules, state, name, job);

  return state.story.left.lostAnswer > 0
    ? steps.flatMap((step) => [
        step,
        {
          ...step,
          name: `${step.name}. It hears no answer`,
          next: withJob(spend(step.next, "lostAnswer"), name, job),
        },
      ])
    : steps;
};

const writes = (state: State, name: ServerName, job: Extract<Job, { tag: "write" }>): OwnSteps => {
  const snapshot = state.journal.snapshots.find((each) => each.name === job.name);

  if (snapshot?.tag !== "being written") {
    return [
      {
        name: `${name} finds the snapshot finished`,
        next: withJob(state, name, null),
        needs: "nothing",
      },
    ];
  }

  const { parts, position } = snapshot;

  return parts < 2
    ? [
        {
          name: `${name} writes part ${parts + 1} of the snapshot at ${position}`,
          next: changeSnapshot(state, job.name, {
            parts: parts + 1,
            isDamaged: snapshot.isDamaged || snapshot.log !== job.log,
          }),
          needs: "nothing",
        },
      ]
    : [
        {
          name: `${name} publishes the snapshot at ${position}`,
          next: withJob(changeSnapshot(state, job.name, { tag: "stored" }), name, null),
          needs: "fence",
        },
      ];
};

const ends = (
  rules: Rules,
  state: State,
  name: ServerName,
  job: Exclude<Job, { tag: "write" }>,
): OwnSteps => {
  const idle = withJob(state, name, null);

  if (job.tag === "drop") {
    return [
      {
        name: `${name} drops the oldest snapshot`,
        next: dropSnapshots(idle, (each) => each.name === job.name),
        needs: "fence",
      },
    ];
  }

  const { start, firstEntry } = state.journal;

  if (job.tag === "clear") {
    return [
      firstEntry < job.start
        ? {
            name: `${name} deletes entry ${firstEntry}`,
            next: withJournal(state, { firstEntry: firstEntry + 1 }),
            needs: "nothing",
          }
        : { name: `${name} has deleted every piece`, next: idle, needs: "nothing" },
    ];
  }

  if (
    firstEntry < job.start &&
    !rules.has("the start of the log moves before an entry is deleted")
  ) {
    return [
      {
        name: `${name} deletes entry ${firstEntry}`,
        next: withJournal(state, { firstEntry: firstEntry + 1 }),
        needs: "fence",
      },
    ];
  }

  return [
    {
      name: `${name} moves the start of the log to ${job.start}`,
      next: withJournal(
        rules.has("a piece is deleted only before the start in the database")
          ? idle
          : withJob(state, name, { tag: "clear", start: job.start }),
        { start: Math.max(start, job.start) },
      ),
      needs: "fence",
    },
  ];
};

const deletesOne = (state: State, name: ServerName): OwnSteps => {
  const { start, firstEntry } = state.journal;

  return firstEntry < start
    ? [
        {
          name: `${name} deletes entry ${firstEntry}`,
          next: withJournal(state, { firstEntry: firstEntry + 1 }),
          needs: "nothing",
        },
      ]
    : [];
};
