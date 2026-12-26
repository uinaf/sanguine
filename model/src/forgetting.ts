import type { Client } from "./model.ts";

/** Milliseconds. A client that saved something exactly this long ago is still young (E10). */
export const longestMemory = 86_400_000;

type Clients = ReadonlyMap<string, Client>;

/** The position of its newest saved edit, or 0. */
export const lastSavedOf = ({ settled }: Client): number =>
  [...settled.values()].reduce(
    (last, { outcome }) =>
      outcome.case === "saved" ? Math.max(last, outcome.value.position) : last,
    0,
  );

const isOld = ({ lastSavedAt }: Client, now: number): boolean => now - lastSavedAt > longestMemory;

/** The position up to which clients can be forgotten at this time, or 0. */
export const oldUpTo = (clients: Clients, now: number): number => {
  const savers = [...clients.values()]
    .flatMap((client) => {
      const position = lastSavedOf(client);

      return position > 0 ? [{ client, position }] : [];
    })
    .toSorted((a, b) => a.position - b.position);

  const young = savers.findIndex(({ client }) => !isOld(client, now));
  const old = young === -1 ? savers : savers.slice(0, young);

  return old.at(-1)?.position ?? 0;
};

/** Null when the entry names no client, or would forget one that is too young. */
export const withoutClients = (clients: Clients, upTo: number, now: number): Clients | null => {
  const named = [...clients].filter(([, client]) => {
    const position = lastSavedOf(client);

    return position > 0 && position <= upTo;
  });

  if (
    !named.some(([, client]) => lastSavedOf(client) === upTo) ||
    !named.every(([, client]) => isOld(client, now))
  ) {
    return null;
  }

  const ids = new Set(named.map(([id]) => id));

  return new Map([...clients].filter(([id]) => !ids.has(id)));
};
