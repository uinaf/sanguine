import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { everybody, isRunOpen, positionOf, positionOfPass } from "./change.ts";
import type { Has } from "./change.ts";
import { startOf } from "./state.ts";
import type { Config, RemovalPromise, Server, State } from "./state.ts";
import { stepsOf } from "./steps.ts";

/** One person who is removed or gets other permissions, their agent, and servers that crash and open the canvas again. */
export const removalModel = (
  config: Config,
  watched: ReadonlyArray<RemovalPromise> | null = null,
): Model<State> => {
  const has: Has = (guard) => !config.without.has(guard);

  return {
    start: startOf(config),
    steps: (state) => stepsOf(config, has, state),
    broken: (state) =>
      brokenBy(config, has, state).filter(
        (promise) => watched === null || watched.includes(promise),
      ),
    isDone: () => true,
    openBook,
  };
};

const brokenBy = (config: Config, has: Has, state: State): ReadonlyArray<RemovalPromise> => {
  const removal = positionOf(state, "the removal");
  const isReturned = state.app.call === "returned";
  const isOpen = isRunOpen(config, has, state);

  const shutOut =
    !config.endsRuns &&
    Object.values(state.servers).some((server) => server.out !== null || server.saidNotYet);

  const heard = everybody.flatMap((who): ReadonlyArray<RemovalPromise> => {
    const connection = state.connections[who];

    if (!connection) {
      return [];
    }

    const { at, pass } = connection;
    const { room, saidNotYet } = state.servers[at];

    if (!room || room.removal !== "none") {
      return [];
    }

    const position = positionOfPass(state, pass) ?? 0;
    const isOlder = removal > 0 ? position < removal : pass === "old";

    return [
      ...(isReturned && isOlder
        ? ["somebody hears something with an older pass after the removal returned" as const]
        : []),
      ...(saidNotYet && pass === "old"
        ? ["somebody who is out here hears something with an older pass" as const]
        : []),
    ];
  });

  return [
    ...(state.broken ? [state.broken] : []),
    ...(shutOut ? ["a reduction that cannot be stored shuts somebody out" as const] : []),
    ...heard,
    ...(isReturned && removal === 0
      ? ["a removal has returned, and it is not stored" as const]
      : []),
    ...(config.has.agent && config.endsRuns && isReturned && removal > 0 && isOpen
      ? ["a removal has returned, and a run of the person is still open" as const]
      : []),
    ...(config.has.agent && !config.endsRuns && !isOpen
      ? ["a run ends although the person only got other permissions" as const]
      : []),
  ];
};

const openBook = (): Book<State> => {
  const servers = new Register<Server>();
  const journals = new Register<Pick<State, "log" | "isRepaired">>();
  const people = new Register<Pick<State, "connections" | "edit" | "broken">>();
  const apps = new Register<Pick<State, "passes" | "app">>();

  return {
    write: ({ log, isRepaired, servers: { A, B }, connections, edit, passes, app, broken }) =>
      pack(
        servers.numberOf(A),
        servers.numberOf(B),
        journals.numberOf({ log, isRepaired }),
        people.numberOf({ connections, edit, broken }),
        apps.numberOf({ passes, app }),
      ),
    read: (key) => ({
      servers: { A: servers.valueOf(unpack(key, 0)), B: servers.valueOf(unpack(key, 1)) },
      ...journals.valueOf(unpack(key, 2)),
      ...people.valueOf(unpack(key, 3)),
      ...apps.valueOf(unpack(key, 4)),
    }),
  };
};
