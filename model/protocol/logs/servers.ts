import { send, spend, stepDown, withServer } from "./change.ts";
import type { Steps } from "./change.ts";
import { logNames, nameOf, newServer, rivalOf, serverNames } from "./state.ts";
import type {
  Batch,
  Copy,
  Entry,
  LogName,
  Person,
  Rules,
  ServerName,
  State,
  UpServer,
} from "./state.ts";

export const serverSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    if (server.phase === "down") {
      return claims(state, name);
    }

    const own =
      server.phase === "serving"
        ? [
            ...decides(rules, state, name, server),
            ...removes(rules, state, name, server),
            ...sendsAgain(state, name, server),
          ]
        : reads(rules, state, name, server);

    return state.story.left.crash > 0
      ? [...own, { name: `${name} crashes`, next: stepDown(spend(state, "crash"), name) }]
      : own;
  });

const claims = (state: State, name: ServerName): Steps => {
  const isAlone = state.servers[rivalOf(name)].phase === "down";

  if (!isAlone && state.story.left.takeover === 0) {
    return [];
  }

  const fence = state.journal.fence + 1;
  const server = state.servers[name];
  const kept = server.phase === "down" ? server.kept : null;
  const claimed = newServer({ ...state.journal, fence });
  const journal = { ...state.journal, fence };
  const paid = isAlone ? state : spend(state, "takeover");

  return [
    {
      name: `${name} claims`,
      next: withServer({ ...paid, journal }, name, {
        ...claimed,
        open: { canvas: null, page: kept && { ...kept, fence, history: claimed.history } },
      }),
    },
  ];
};

const reads = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { oldCopy } = state.story;
  const log: LogName = server.phase === "reads canvas" ? "canvas" : "page";

  return [
    { name: `${name} reads the ${log}`, next: readFrom(rules, state, name, server, state.journal) },
    ...(rules.oldReads === "owners" && oldCopy && !isTooOld(rules, server, log, oldCopy)
      ? [
          {
            name: `${name} reads the ${log} from an older copy`,
            next: readFrom(rules, state, name, server, oldCopy),
          },
        ]
      : []),
  ];
};

const isTooOld = (
  rules: Rules,
  { history, fence, head, known }: UpServer,
  log: LogName,
  copy: Copy,
): boolean => {
  if (copy.history !== history) {
    return rules.has("a read checks the history");
  }

  const least = log === "canvas" ? head : known.page.length;

  return (
    (rules.has("an owner reads again when a read has a lower fence") && copy.fence < fence) ||
    (rules.has("an owner reads again when a read has a lower head") &&
      copy.logs[log].length < least)
  );
};

const readFrom = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  copy: Copy,
): State => {
  const isRestored = copy.history !== server.history;

  const isOvertaken =
    copy.fence > server.fence && rules.has("an owner steps down when a read has a higher fence");

  if (isRestored ? rules.has("a read checks the history") : isOvertaken) {
    return stepDown(state, name);
  }

  const log: LogName = server.phase === "reads canvas" ? "canvas" : "page";
  const after = server.known[log].length;
  const known = [...server.known[log], ...copy.logs[log].slice(after, after + 1)];
  const isWhole = known.length >= copy.logs[log].length;

  const next: UpServer = { ...server, known: { ...server.known, [log]: known } };

  if (!isWhole) {
    return withServer(state, name, next);
  }

  return withServer(state, name, { ...next, phase: log === "canvas" ? "reads page" : "serving" });
};

const decide = (
  state: State,
  name: ServerName,
  server: UpServer,
  log: LogName,
  entry: Entry,
): State => {
  const { history, fence, known } = server;
  const batch: Batch = { log, history, fence, head: known[log].length, entry };

  return send(
    withServer(state, name, {
      ...server,
      waiting: server.waiting.filter((person) => person !== entry),
      open: { ...server.open, [log]: batch },
    }),
    batch,
  );
};

const decides = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const mayPass = (person: Person): boolean =>
    person !== "Ann" ||
    (!server.known.canvas.includes("removal") &&
      !(server.isDoorClosed && rules.has("a removal closes the door first")));

  return server.open.page
    ? []
    : server.waiting.filter(mayPass).map((person) => ({
        name: `${name} decides the save of ${person}`,
        next: decide(state, name, server, "page", person),
      }));
};

const removes = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  if (!server.isDoorClosed || server.open.canvas) {
    return [];
  }

  const isWaiting =
    server.open.page?.entry === "Ann" &&
    rules.has("a removal waits for the open batch of every log");

  if (!isWaiting) {
    return [
      {
        name: `${name} decides the removal`,
        next: decide(state, name, server, "canvas", "removal"),
      },
    ];
  }

  return state.story.left.giveUp > 0
    ? [
        {
          name: `${name} waits too long and steps down`,
          next: stepDown(spend(state, "giveUp"), name),
        },
      ]
    : [];
};

const sendsAgain = (state: State, name: ServerName, { open }: UpServer): Steps =>
  logNames.flatMap((log) => {
    const batch = open[log];

    if (!batch) {
      return [];
    }

    const isOnItsWay = state.journal.requests.some((each) => nameOf(each) === nameOf(batch));

    if (isOnItsWay && state.story.left.copy === 0) {
      return [];
    }

    return [
      {
        name: `${name} sends ${nameOf(batch)} again`,
        next: send(isOnItsWay ? spend(state, "copy") : state, batch),
      },
    ];
  });
