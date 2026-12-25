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
        open: {
          canvas: null,
          page: null,
          ...(kept && { [kept.log]: { ...kept, fence, history: claimed.history } }),
        },
      }),
    },
  ];
};

const reads = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { oldCopy, left } = state.story;
  const log: LogName = server.phase === "reads canvas" ? "canvas" : "page";
  const step = `${name} reads the ${log}`;
  const newest = verdictOn(rules, server, log, state.journal);
  const steps: Array<Steps[number]> = [];

  if (newest !== "reads again") {
    steps.push({ name: step, next: follow(state, name, server, state.journal, newest) });
  }

  if (!oldCopy) {
    return steps;
  }

  const verdict = verdictOn(rules, server, log, oldCopy);

  if (!rules.has("a read is one snapshot") && verdict.startsWith("takes")) {
    const isEnd = state.journal.logs[log].length <= server.known[log].length + 1;

    steps.push({
      name: `${step}, but checked the history and the fence earlier`,
      next: follow(state, name, server, state.journal, isEnd ? "takes it as the end" : "takes it"),
    });
  }

  if (rules.oldReads !== "owners") {
    return steps;
  }

  const isPaid = verdict === "steps down" && oldCopy.history !== server.history;

  if (verdict !== "reads again" && !(isPaid && left.giveUp === 0)) {
    steps.push({
      name: `${step} from an older copy`,
      next: follow(isPaid ? spend(state, "giveUp") : state, name, server, oldCopy, verdict),
    });
  }

  return steps;
};

type Verdict = "reads again" | "steps down" | "takes it" | "takes it as the end";

const verdictOn = (
  rules: Rules,
  { history, fence, head, known }: UpServer,
  log: LogName,
  copy: Copy,
): Verdict => {
  const after = known[log].length;

  const isEnd =
    after + 1 >= copy.logs[log].length || !rules.has("a server reads on until the head");

  const taken = isEnd ? "takes it as the end" : "takes it";
  const isRestored = copy.history !== history;

  if (
    (after > 0 && !rules.has("every part of a read is checked")) ||
    (isRestored && !rules.has("a read checks the history"))
  ) {
    return taken;
  }

  if (isRestored && rules.has("a read checks the history before the fence")) {
    return "steps down";
  }

  if (copy.fence < fence && rules.has("an owner reads again when a read has a lower fence")) {
    return "reads again";
  }

  if (
    isRestored ||
    (copy.fence > fence && rules.has("an owner steps down when a read has a higher fence"))
  ) {
    return "steps down";
  }

  const least = log === "canvas" ? head : after;

  return copy.logs[log].length < least &&
    rules.has("an owner reads again when a read has a lower head")
    ? "reads again"
    : taken;
};

const follow = (
  state: State,
  name: ServerName,
  server: UpServer,
  copy: Copy,
  verdict: Exclude<Verdict, "reads again">,
): State => {
  if (verdict === "steps down") {
    return stepDown(state, name);
  }

  const log: LogName = server.phase === "reads canvas" ? "canvas" : "page";
  const after = server.known[log].length;
  const known = [...server.known[log], ...copy.logs[log].slice(after, after + 1)];
  const next: UpServer = { ...server, known: { ...server.known, [log]: known } };

  if (verdict === "takes it") {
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
