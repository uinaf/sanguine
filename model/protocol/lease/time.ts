import type { Step } from "../search.ts";
import { less, longestHold, nothing, serverNames } from "./state.ts";
import type { Ann, Config, Guard, Server, State } from "./state.ts";

type Clock = "A" | "B" | "Ann";

/** Time goes on for everybody. A slow clock can miss the tick, but only so often. */
export const ticks = (
  config: Config,
  has: (guard: Guard) => boolean,
  state: State,
): ReadonlyArray<Step<State>> => {
  const canMiss: ReadonlyArray<Clock> = [
    ...serverNames.filter((name) => {
      const server = state.servers[name];

      return server !== null && server.claim > 0 && server.missed < config.missedTicks;
    }),
    ...(config.has.ann && canAnnMiss(config, state.ann) ? (["Ann"] as const) : []),
  ];

  return subsetsOf(canMiss).map((missing) => ({
    name: missing.length === 0 ? "a tick" : `a tick that ${missing.join(" and ")} can not see`,
    next: tick(config, has, state, missing),
  }));
};

const subsetsOf = <T>([first, ...others]: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> => {
  if (first === undefined) {
    return [[]];
  }

  const rest = subsetsOf(others);

  return [...rest, ...rest.map((subset) => [first, ...subset])];
};

const canAnnMiss = ({ missedTicks }: Config, { belief, grant }: Ann): boolean =>
  (belief.left > 0 || grant !== null) &&
  (belief.left === 0 || belief.missed < missedTicks) &&
  (grant === null || grant.missed < missedTicks);

const tick = (
  config: Config,
  has: (guard: Guard) => boolean,
  { servers, ann, vic, card }: State,
  missing: ReadonlyArray<Clock>,
): State => {
  const onServer = (server: Server | null, isMissing: boolean): Server | null => {
    if (!server) {
      return null;
    }

    const claim = isMissing ? server.claim : less(server.claim);
    const missed = isMissing ? server.missed + 1 : server.missed;
    const hold = has("a hold ends by itself") ? less(server.hold) : server.hold;

    return {
      ...server,
      claim,
      missed: claim === 0 ? 0 : missed,
      wait: less(server.wait),
      hold,
      isCurrentGrab: hold > 0 && server.isCurrentGrab,
    };
  };

  return {
    servers: {
      A: onServer(servers.A, missing.includes("A")),
      B: onServer(servers.B, missing.includes("B")),
    },
    ann: {
      ...ann,
      ...(missing.includes("Ann") ? annMisses(ann) : annCounts(ann, has)),
      question:
        ann.question && ann.question.age < config.hold
          ? { ...ann.question, age: ann.question.age + 1 }
          : null,
      goneFor:
        ann.at === "gone" && ann.goneFor <= longestHold(config) ? ann.goneFor + 1 : ann.goneFor,
    },
    vic: {
      ...vic,
      wait: less(vic.wait),
      relay: { ...vic.relay, left: less(vic.relay.left) },
    },
    card,
  };
};

const annMisses = ({ belief, grant }: Ann): Pick<Ann, "belief" | "grant"> => ({
  belief: belief.left > 0 ? { ...belief, missed: belief.missed + 1 } : belief,
  grant: grant && { ...grant, missed: grant.missed + 1 },
});

const annCounts = (
  { belief, grant }: Ann,
  has: (guard: Guard) => boolean,
): Pick<Ann, "belief" | "grant"> => {
  const lasting = grant && grant.left > 1 ? { ...grant, left: grant.left - 1 } : null;

  return {
    belief: belief.left > 1 ? { ...belief, left: belief.left - 1 } : nothing,
    grant: has("a client counts a hold from its question") ? lasting : grant,
  };
};
