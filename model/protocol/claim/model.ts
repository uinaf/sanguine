import { Register, pack, unpack } from "../register.ts";
import type { Model } from "../search.ts";
import { promises } from "./journal.ts";
import { isOwned, serverNames, startOf } from "./state.ts";
import type { Answer, Call, Config, Fence, Rules, Server, State } from "./state.ts";
import { stepsOf } from "./steps.ts";

const byText = <T>(list: ReadonlyArray<T>): ReadonlyArray<T> =>
  list
    .map((one) => [JSON.stringify(one), one] as const)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, one]) => one);

/** Calls `change` for each fence in the state. A batch names its fence last. */
const withFences = (state: State, change: (fence: number) => number): State => {
  const one = <T extends Fence>(part: T): T => ({ ...part, fence: change(part.fence) });
  const ofServer = (server: Server): Server =>
    server.phase === "down"
      ? server
      : server.phase === "asking"
        ? { ...server, again: server.again && one(server.again) }
        : one(server);

  const ofCall = (call: Call): Call =>
    call.kind === "claim" ? { ...call, again: call.again && one(call.again) } : one(call);

  const ofAnswer = (answer: Answer): Answer =>
    answer.tag === "claimed"
      ? one(answer)
      : answer.tag === "held"
        ? { ...answer, living: answer.living && one(answer.living) }
        : answer;

  const { row, servers, calls, answers } = state;
  const [by = "", history = "", fence = ""] = row.stored?.split(".") ?? [];

  return {
    ...state,
    row: {
      ...one(row),
      stored: row.stored && `${by}.${history}.${change(Number(fence))}`,
      lock: row.lock && { ...row.lock, call: ofCall(row.lock.call) },
    },
    servers: { A: ofServer(servers.A), B: ofServer(servers.B) },
    calls: calls.map(ofCall),
    answers: answers.map((late) => ({ ...late, answer: ofAnswer(late.answer) })),
  };
};

/**
 * Only the order of the fences matters. So they are numbered from 1 again, and a story in which the
 * fence goes up for ever comes back to the same state. After a restore the numbers must stay.
 */
const withSmallFences = (state: State): State => {
  const known = new Set<number>();

  withFences(state, (fence) => {
    known.add(fence);

    return fence;
  });

  const order = [...known].toSorted((a, b) => a - b);

  return withFences(state, (fence) => order.indexOf(fence) + 1);
};

const brokenIn = ({ broken, client, row, otherLeft }: State): ReadonlyArray<string> => {
  const { heard } = client;
  const isNow = heard?.history === row.history;
  const isStored = row.stored !== null;

  return [
    ...(broken === null ? [] : [broken]),
    ...(isNow && heard.what === "saved" && !isStored ? [promises.saved] : []),
    ...(isNow && heard.what === "refused" && isStored ? [promises.refused] : []),
    ...(otherLeft === 0 ? [promises.second] : []),
  ];
};

/** Who owns a canvas when claims last some time, calls are late, and a server gives it back. */
export const claimModel = (config: Config, promise?: string): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };
  const canRestore = config.budget.restore > 0;

  return {
    start: startOf(config),
    steps: (state) =>
      stepsOf(rules, state).map(({ name, next }) => {
        const sorted = {
          ...next,
          calls: byText(next.calls),
          answers: byText(next.answers),
          // Slow answers have no limit in time. For them the search for a circle is the check.
          wait: config.slow === null ? next.wait : null,
        };

        return { name, next: canRestore ? sorted : withSmallFences(sorted) };
      }),
    broken: (state) =>
      brokenIn(state).filter((one) => promise === undefined || one === promise),
    isDone: isOwned,
    isWaiting: (state) =>
      !isOwned(state) &&
      serverNames.some((name) => state.servers[name].phase === "asking"),
    openBook: () => {
      const states = new Register<State>();

      return {
        write: (state) => pack(states.numberOf(state)),
        read: (key) => states.valueOf(unpack(key, 0)),
      };
    },
  };
};
