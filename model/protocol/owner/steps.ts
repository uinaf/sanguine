import type { Step } from "../search.ts";
import { people } from "./state.ts";
import type { Budget, Client, Person, Rules, Server, ServerName, State } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

export const stepsOf = (rules: Rules, state: State): Steps => [
  ...claimSteps(rules, state),
  ...rules.servers.flatMap((name) => [
    ...serverSteps(rules, state, name),
    ...people.flatMap((person) => personSteps(rules, state, name, person)),
    ...stopSteps(rules, state, name),
  ]),
];

const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: { ...state.servers, [name]: server },
});

const withClient = (state: State, person: Person, change: Partial<Client>): State => ({
  ...state,
  clients: { ...state.clients, [person]: { ...state.clients[person], ...change } },
});

const spend = (state: State, fault: keyof Budget): State => ({
  ...state,
  left: { ...state.left, [fault]: state.left[fault] - 1 },
});

const leave = (state: State, name: ServerName, server: Server): State =>
  people.reduce(
    (next, person) =>
      next.clients[person].at === name ? withClient(next, person, { at: "offline" }) : next,
    withServer(state, name, server),
  );

const claimSteps = (rules: Rules, state: State): Steps => {
  const { claim, servers, left } = state;

  if (claim.owner === null || claim.age === "over") {
    return [];
  }

  const { owner, age } = claim;

  const isRenewed =
    servers[owner] === "owner" &&
    (!claim.isForStop || rules.has("the timer extends a claim for a Stop"));

  if (isRenewed && age !== "renewed") {
    return [
      {
        name: `${owner} renews its claim`,
        next: { ...state, claim: { ...claim, age: "renewed" } },
      },
    ];
  }

  if (isRenewed && left.stall === 0) {
    return [];
  }

  const paid = isRenewed ? spend(state, "stall") : state;

  return age === "renewed"
    ? [
        {
          name: `the claim of ${owner} misses a renewal`,
          next: { ...paid, claim: { ...claim, age: "missed a renewal" } },
        },
      ]
    : [
        {
          name: `the claim of ${owner} runs out`,
          next: { ...paid, claim: { ...claim, age: "over" } },
        },
      ];
};

const serverSteps = (rules: Rules, state: State, name: ServerName): Steps => {
  const { servers, left } = state;
  const server = servers[name];
  const steps: Array<Step<State>> = [];

  if (server === "down") {
    return [{ name: `${name} starts again`, next: withServer(state, name, "idle") }];
  }

  if (server === "lost") {
    steps.push({ name: `${name} learns that it lost its claim`, next: leave(state, name, "idle") });

    if (!rules.has("only the owner claims again at once")) {
      steps.push({ name: `${name} claims the canvas again`, next: claimFor(state, name, false) });
    }
  }

  if (left.crash > 0) {
    steps.push({ name: `${name} crashes`, next: leave(spend(state, "crash"), name, "down") });
  }

  if (server === "owner" && left.trap > 0) {
    const { claim } = state;

    steps.push({
      name: `${name} traps and claims again`,
      next: { ...leave(spend(state, "trap"), name, "owner"), claim: { ...claim, age: "renewed" } },
    });
  }

  if (server === "owner" && left.giveBack > 0) {
    const free = leave(spend(state, "giveBack"), name, "idle");

    steps.push({
      name: `${name} gives the canvas back`,
      next: { ...free, claim: { owner: null, age: "renewed", isForStop: false } },
    });
  }

  return steps;
};

const mayClaim = (rules: Rules, { claim, servers }: State, name: ServerName): boolean => {
  const { owner, age, isForStop } = claim;

  if (owner === null || age === "over" || !rules.has("a claim is held while it lives")) {
    return true;
  }

  if (isForStop && rules.has("a claim for a Stop is held until the Stop is stored")) {
    return false;
  }

  if (isSameName(owner, name) && !rules.has("a server that restarts waits like any other")) {
    return true;
  }

  const answers = servers[owner] === "owner" || servers[owner] === "lost";
  const isMissing = !answers || !rules.isConnected;

  return (
    isMissing &&
    (age !== "renewed" || !rules.has("a server that finds no owner waits for a missed renewal"))
  );
};

const isSameName = (one: ServerName, other: ServerName): boolean => one[0] === other[0];

const claimFor = (state: State, name: ServerName, isForStop: boolean): State => {
  const { owner } = state.claim;
  const isTaken = owner !== null && owner !== name && state.servers[owner] === "owner";
  const next = isTaken ? withServer(state, owner, "lost") : state;

  return { ...withServer(next, name, "owner"), claim: { owner: name, age: "renewed", isForStop } };
};

const personSteps = (rules: Rules, state: State, name: ServerName, person: Person): Steps => {
  const server = state.servers[name];
  const { at, isSaved } = state.clients[person];

  if (at === name && !isSaved) {
    return server === "owner" && !state.claim.isForStop
      ? [
          {
            name: `${name} saves the edit of ${person}`,
            next: withClient(state, person, { isSaved: true }),
          },
        ]
      : [];
  }

  if (at !== "offline" || server === "down") {
    return [];
  }

  if (server !== "idle") {
    return [
      { name: `${person} connects to ${name}`, next: withClient(state, person, { at: name }) },
    ];
  }

  return mayClaim(rules, state, name)
    ? [
        {
          name: `${person} reaches ${name}, and it claims the canvas`,
          next: withClient(claimFor(state, name, false), person, { at: name }),
        },
      ]
    : [];
};

const stopSteps = (rules: Rules, state: State, name: ServerName): Steps => {
  const { servers, stops, claim } = state;
  const server = servers[name];

  if (!stops.includes(name) || server === "down" || server === "lost") {
    return [];
  }

  const { owner } = claim;
  const isReached = rules.isConnected && owner !== null && servers[owner] === "owner";

  if (server === "owner" || isReached) {
    const next = { ...state, stops: stops.filter((each) => each !== name) };
    const free = name === owner ? { ...next, claim: { ...claim, isForStop: false } } : next;

    return [{ name: `the Stop at ${name} is stored`, next: free }];
  }

  const isHeld =
    claim.isForStop &&
    claim.age !== "over" &&
    rules.has("a claim for a Stop is held until the Stop is stored");

  return isHeld
    ? []
    : [{ name: `${name} claims the canvas for a Stop`, next: claimFor(state, name, true) }];
};
