import { serverNames } from "./state.ts";
import type {
  Config,
  Connection,
  Entry,
  Guard,
  PassName,
  RemovalPromise,
  Room,
  Server,
  ServerName,
  State,
  Who,
} from "./state.ts";

export type Has = (guard: Guard) => boolean;

export const everybody: ReadonlyArray<Who> = ["Ben", "the agent"];

/** The position of an entry, or 0 when it is not in the log. */
export const positionOf = ({ log }: State, entry: Entry): number => log.indexOf(entry) + 1;

export const trapOf = ({ trap }: Config, state: State): number =>
  trap === "none" || state.isRepaired ? 0 : positionOf(state, trap);

export const breaking = (state: State, broken: RemovalPromise): State =>
  state.broken === null ? { ...state, broken } : state;

export const withServer = (state: State, name: ServerName, change: Partial<Server>): State => ({
  ...state,
  servers: { ...state.servers, [name]: { ...state.servers[name], ...change } },
});

export const withRoom = (state: State, name: ServerName, change: Partial<Room>): State => {
  const { room } = state.servers[name];

  return room ? withServer(state, name, { room: { ...room, ...change } }) : state;
};

export const withConnection = (state: State, who: Who, connection: Connection | null): State => ({
  ...state,
  connections: { ...state.connections, [who]: connection },
});

export const disconnect = (
  state: State,
  isGone: (connection: Connection, who: Who) => boolean,
): State => {
  const kept = (who: Who): Connection | null => {
    const connection = state.connections[who];

    return connection && isGone(connection, who) ? null : connection;
  };

  return { ...state, connections: { Ben: kept("Ben"), "the agent": kept("the agent") } };
};

export const positionOfPass = ({ passes }: State, pass: PassName): number | null =>
  pass === "old" ? passes.old : (passes.new?.position ?? null);

export const isEditStored = (state: State): boolean => positionOf(state, "the edit of Ben") > 0;

/** Ben hears "saved" when the journal has the edit. Otherwise it stays open. */
export const tellBen = (state: State): State =>
  state.edit === "open" && isEditStored(state) ? { ...state, edit: "saved" } : state;

/** The connection ends because of the removal. */
export const sendAway = (has: Has, state: State, gone: (c: Connection) => boolean): State => {
  const { Ben } = state.connections;
  const isBenGone = Ben !== null && gone(Ben);

  const heard =
    isBenGone && has("a removed person hears the truth before the connection ends")
      ? tellBen(state)
      : state;

  const isUntold = isBenGone && heard.edit === "open" && isEditStored(heard);

  const next = disconnect(
    heard,
    (connection, who) =>
      gone(connection) && (who === "Ben" || has("an agent is checked together with its person")),
  );

  return isUntold
    ? breaking(next, "a person is sent away, and does not hear that the edit was saved")
    : next;
};

export const isRunOpen = ({ endsRuns }: Config, has: Has, state: State): boolean => {
  const endsHere = endsRuns
    ? has("a removal ends the runs in the same entry")
    : !has("fewer permissions end no run");

  return (
    positionOf(state, "the end of the run") === 0 &&
    !(endsHere && positionOf(state, "the removal") > 0)
  );
};

export const isAlone = ({ servers }: State, name: ServerName): boolean =>
  serverNames.every((other) => other === name || servers[other].room === null);
