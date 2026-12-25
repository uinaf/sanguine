import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { longestHold, serverNames, startOf } from "./state.ts";
import type { Ann, Card, Config, Guard, LeasePromise, Server, State, Vic } from "./state.ts";
import { annSteps, cardSteps, relaySteps, serverSteps } from "./steps.ts";
import { ticks } from "./time.ts";

/** Holds, claims that run out and removals: two servers, one card, one agent and a clock. */
export const leaseModel = (
  config: Config,
  watched: ReadonlyArray<LeasePromise> | null = null,
): Model<State> => {
  const has = (guard: Guard) => !config.without.has(guard);

  return {
    start: startOf(config),
    steps: (state) => [
      ...ticks(config, has, state),
      ...serverSteps(config, has, state),
      ...annSteps(config, has, state),
      ...cardSteps(config, has, state),
      ...relaySteps(config, has, state),
    ],
    broken: (state) =>
      brokenBy(config, state).filter((promise) => watched === null || watched.includes(promise)),
    isDone: () => true,
    openBook,
  };
};

const brokenBy = (config: Config, { servers, ann, card }: State): ReadonlyArray<LeasePromise> => {
  const isHeld = serverNames.some((name) => (servers[name]?.hold ?? 0) > 0);

  return [
    ...(card.broken ? [card.broken] : []),
    ...(isHeld && ann.goneFor > longestHold(config) ? ["a hold outlives its holder" as const] : []),
  ];
};

const openBook = (): Book<State> => {
  const servers = new Register<Server | null>();
  const anns = new Register<Ann>();
  const vics = new Register<Vic>();
  const cards = new Register<Card>();

  return {
    write: ({ servers: { A, B }, ann, vic, card }) =>
      pack(
        servers.numberOf(A),
        servers.numberOf(B),
        anns.numberOf(ann),
        vics.numberOf(vic),
        cards.numberOf(card),
      ),
    read: (key) => ({
      servers: { A: servers.valueOf(unpack(key, 0)), B: servers.valueOf(unpack(key, 1)) },
      ann: anns.valueOf(unpack(key, 2)),
      vic: vics.valueOf(unpack(key, 3)),
      card: cards.valueOf(unpack(key, 4)),
    }),
  };
};
