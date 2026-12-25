import type { Step } from "../search.ts";
import {
  hear,
  isOwner,
  spend,
  stepDown,
  tick,
  timed,
  withClient,
  withoutConnections,
  withoutOther,
  withServer,
  askingOf,
} from "./change.ts";
import type { Asking } from "./change.ts";
import { mustWait, perform, promises } from "./journal.ts";
import { life, lockLife, nameOf, processOf, serverNames } from "./state.ts";
import type { Call, Owner, Rules, ServerName, State } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

export const stepsOf = (rules: Rules, state: State): Steps => {
  const steps = [
    ...serverNames.flatMap((name) => serverSteps(rules, state, name)),
    ...lateSteps(rules, state),
    ...lockSteps(rules, state),
    ...clientSteps(state),
    ...restoreSteps(state),
  ];

  const next = tick(rules, state, promises.time);

  return next && JSON.stringify(next) !== JSON.stringify(state)
    ? [...steps, { name: "time passes", next }]
    : steps;
};

const textOf = (call: Call): string => {
  switch (call.kind) {
    case "claim":
      return `claim ${call.id}`;
    case "extend":
    case "giveBack":
      return `${call.kind} with fence ${call.history}.${call.fence} by ${call.by}`;
    case "commit":
      return `commit of the ${call.what} with fence ${call.history}.${call.fence} by ${call.by}`;
  }
};

const isSame = (one: Call, other: Call): boolean => JSON.stringify(one) === JSON.stringify(other);

const onItsWay = (state: State, call: Call): State =>
  state.calls.some((one) => isSame(one, call))
    ? state
    : { ...state, calls: [...state.calls, call] };

/** A server calls the journal and hears the answer at once, or something goes wrong. */
const calls = (
  rules: Rules,
  state: State,
  name: ServerName,
  what: string,
  call: Call,
  then: (state: State) => State = (next) => next,
): Steps => {
  const step = (label: string, next: State, extra = 0): Step<State> => ({
    name: label,
    next: timed(state, then(next), extra),
  });

  if (mustWait(rules, state, call)) {
    const waiting = onItsWay(state, call);

    return [step(`${what}, and waits for the lock`, hear(rules, waiting, name, call, null), 1)];
  }

  const { state: after, answer } = perform(rules, state, call);

  if (rules.slow === name && call.kind === "claim") {
    const late = { to: call.by, id: call.id, answer, isDue: false };
    const next = { ...after, answers: [...after.answers, late] };

    return [step(`${what}, and the answer takes its time`, hear(rules, next, name, call, null), 1)];
  }

  const steps = [step(what, hear(rules, after, name, call, answer))];

  if (state.left.trouble === 0) {
    return steps;
  }

  const paid = spend(state, "trouble");
  const { state: done } = perform(rules, paid, call);

  steps.push(
    step(`${what}, but the call is late`, hear(rules, onItsWay(paid, call), name, call, null), 1),
    step(`${what}, but the answer is lost`, hear(rules, done, name, call, null), 1),
    step(`${what}, and a copy is on its way`, hear(rules, onItsWay(done, call), name, call, answer)),
  );

  if (call.kind === "claim") {
    const { by: to, id } = call;
    const late = { ...done, answers: [...done.answers, { to, id, answer, isDue: false }] };
    steps.push(step(`${what}, but the answer is late`, hear(rules, late, name, call, null), 1));
  }

  return steps;
};

const serverSteps = (rules: Rules, state: State, name: ServerName): Steps => {
  const server = state.servers[name];

  if (server.phase === "down") {
    return [
      {
        name: `${name} starts again`,
        next: withServer(state, name, askingOf(state, name, server.run + 1)),
      },
    ];
  }

  const steps =
    server.phase === "asking"
      ? askingSteps(rules, state, name, server)
      : ownerSteps(rules, state, name, server);

  if (state.left.crash === 0) {
    return steps;
  }


  return [
    ...steps,
    {
      name: `${name} crashes`,
      next: timed(
        state,
        ends(withoutConnections(spend(state, "crash"), name), name, server.run),
        state.wait !== null && state.row.owner === processOf(name, server) ? state.row.left : 0,
      ),
    },
  ];
};

const askingSteps = (rules: Rules, state: State, name: ServerName, server: Asking): Steps => {
  if (server.hasAsked) {
    return [];
  }

  if (!rules.has("a server claims before it reads") && server.read === "nothing yet") {
    return [
      {
        name: `${name} reads the log`,
        next: withServer(state, name, { ...server, read: state.row.stored }),
      },
    ];
  }

  const isForStop = state.stops.includes(name);

  const call: Call = {
    kind: "claim",
    by: processOf(name, server),
    id: server.id,
    isForStop,
    again: server.again,
  };

  return calls(rules, state, name, `${name} asks for the canvas with ${server.id}`, call);
};

const ownerSteps = (rules: Rules, state: State, name: ServerName, server: Owner): Steps => {
  const { history, fence, phase, batch, knowsEdit } = server;
  const { client, stops, left, row } = state;
  const by = processOf(name, server);
  const isHere = client.at === name && client.heard === null;
  const steps: Array<Step<State>> = [];

  if (phase === "closed") {
    const call: Call = { kind: "giveBack", by, history, fence };

    return calls(rules, state, name, `${name} gives the canvas back and ends`, call, (next) =>
      ends(next, name, server.run),
    );
  }

  if (isHere && knowsEdit) {
    const told = withClient(state, { heard: { what: "saved", history } });

    steps.push({
      name: `${name} tells Ann that her edit is saved`,
      next: phase === "gave back" ? { ...told, broken: told.broken ?? promises.quiet } : told,
    });
  }

  if (phase === "gave back") {
    return [
      ...steps,
      {
        name: `${name} closes its connections and ends`,
        next: ends(withoutConnections(state, name), name, server.run),
      },
    ];
  }

  if (!server.hasExtended) {
    const call: Call = { kind: "extend", by, history, fence };
    steps.push(...calls(rules, state, name, `${name} extends its claim`, call));
  }

  const isStopOpen = stops.includes(name);
  const wanted = batch ?? (isStopOpen ? "Stop" : isHere && !knowsEdit ? "edit" : null);
  const mayCommit = batch !== null || phase === "owner";

  if (wanted !== null && mayCommit && row.lock === null) {
    const call: Call = { kind: "commit", by, history, fence, what: wanted };
    const label = `${name} stores the ${wanted}${batch === null ? "" : " again"}`;
    steps.push(...calls(rules, state, name, label, call));

    const isNewest = row.history === history && row.fence === fence;

    if (left.hang > 0 && isNewest) {
      const locked = {
        ...spend(state, "hang"),
        row: { ...row, lock: { call, left: lockLife } },
      };

      steps.push({ name: `${label}, and it hangs`, next: hear(rules, locked, name, call, null) });
    }
  }

  if (phase === "owner" && left.refusal > 0 && isHere && !knowsEdit && batch === null) {
    const isHeld = row.history === history && row.fence === fence;
    const paid = spend(state, "refusal");

    if (row.lock === null) {
      steps.push({
        name: `${name} asks if its claim holds, and refuses the edit of Ann`,
        next: isHeld
          ? withClient(paid, { heard: { what: "refused", history } })
          : timed(state, stepDown(paid, name, server.run)),
      });
    }
  }

  if (phase === "owner" && left.stop > 0) {
    steps.push({
      name: `${name} takes no new edit, because it stops`,
      next: withServer(spend(state, "stop"), name, { ...server, phase: "closing" }),
    });
  }

  if (phase === "closing") {
    steps.push(...closingSteps(rules, state, name, server));
  }

  return steps;
};

const ends = (state: State, name: ServerName, run: number): State =>
  withServer(withoutOther(state, name), name, { phase: "down", run });

const closingSteps = (rules: Rules, state: State, name: ServerName, server: Owner): Steps => {
  const { batch, history, fence, run } = server;

  if (!rules.has("a server closes its connections before it gives back")) {
    const call: Call = { kind: "giveBack", by: processOf(name, server), history, fence };

    return batch === null
      ? calls(rules, state, name, `${name} gives the canvas back`, call, (next) =>
          withServer(next, name, { ...server, phase: "gave back" }),
        )
      : [];
  }

  const alone = withoutConnections(state, name);

  const closed: Step<State> = {
    name: `${name} closes its connections`,
    next: timed(state, withServer(alone, name, { ...server, phase: "closed" })),
  };

  const without: Step<State> = {
    name: `${name} closes its connections and ends, because its batch has no answer`,
    next: timed(state, ends(alone, name, run)),
  };

  if (batch === null) {
    return [closed];
  }

  return rules.isHasty ? [closed, without] : [without];
};

/** What was late arrives. The answer to such a call may be lost too. */
const lateSteps = (rules: Rules, state: State): Steps => [
  ...state.calls.flatMap((call): Steps => {
    if (mustWait(rules, state, call)) {
      return [];
    }

    const rest = { ...state, calls: state.calls.filter((one) => one !== call) };
    const { state: after, answer } = perform(rules, rest, call);
    const extra = after.row === rest.row ? 0 : life + 1;
    const arrives = { name: `the late ${textOf(call)} arrives`, next: timed(state, after, extra) };

    const heard = hear(rules, after, nameOf(call.by), call, answer, true);
    const isHeard = heard !== after;

    return isHeard
      ? [
          arrives,
          { name: `${arrives.name}, and so does its answer`, next: timed(state, heard, extra) },
        ]
      : [arrives];
  }),
  ...state.answers.map((late): Step<State> => {
    const { to, id, answer } = late;
    const rest = { ...state, answers: state.answers.filter((one) => one !== late) };
    const call: Call = { kind: "claim", by: to, id, isForStop: false, again: null };
    const known = answer.tag === "held" ? answer.living : answer.tag === "claimed" ? answer : null;
    const fence = known ? `${known.history}.${known.fence}` : "nobody";

    return {
      name: `the late answer to ${id} arrives: ${answer.tag}, ${fence}`,
      next: timed(state, hear(rules, rest, nameOf(to), call, answer, true)),
    };
  }),
];

const lockSteps = (rules: Rules, state: State): Steps => {
  const { lock } = state.row;

  if (!lock) {
    return [];
  }

  const free: State = { ...state, row: { ...state.row, lock: null } };
  const { state: stored } = perform(rules, free, lock.call);

  return [
    { name: "the commit that hung is stored", next: timed(state, stored, life + 1) },
    { name: "the commit that hung is taken back", next: timed(state, free) },
  ];
};

const clientSteps = (state: State): Steps => {
  const { client, servers } = state;

  return client.at === "offline" && client.heard === null
    ? serverNames.flatMap((name) => {
        const server = servers[name];

        return isOwner(server) && server.phase === "owner"
          ? [{ name: `Ann connects to ${name}`, next: withClient(state, { at: name }) }]
          : [];
      })
    : [];
};

const restoreSteps = (state: State): Steps => {
  const { row, left } = state;

  if (left.restore === 0 || row.lock) {
    return [];
  }

  const paid = spend(state, "restore");

  return [
    {
      name: "the canvas is restored",
      next: timed(state, {
        ...paid,
        givenBack: null,
        row: {
          history: row.history + 1,
          fence: 1,
          owner: null,
          left: 0,
          isForStop: false,
          claim: null,
          isClaimNewest: false,
          stored: null,
          lock: null,
        },
      }),
    },
  ];
};
