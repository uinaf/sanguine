import { nothing, serverNames } from "./state.ts";
import type { Ann, Card, Config, Server, ServerName, State, Vic } from "./state.ts";

export const withServer = (state: State, name: ServerName, change: Partial<Server>): State => {
  const server = state.servers[name];

  return server ? setServer(state, name, { ...server, ...change }) : state;
};

export const setServer = (state: State, name: ServerName, server: Server | null): State => ({
  ...state,
  servers: name === "A" ? { A: server, B: state.servers.B } : { A: state.servers.A, B: server },
});

export const withAnn = (state: State, change: Partial<Ann>): State => ({
  ...state,
  ann: { ...state.ann, ...change },
});

export const withVic = (state: State, change: Partial<Vic>): State => ({
  ...state,
  vic: { ...state.vic, ...change },
});

export const withCard = (state: State, change: Partial<Card>): State => ({
  ...state,
  card: { ...state.card, ...change },
});

/** The server is gone, and everybody who was connected to it. */
export const stop = (state: State, name: ServerName): State => {
  const { ann, vic } = state;

  return {
    ...setServer(state, name, null),
    ann: {
      ...ann,
      at: ann.at === name ? "offline" : ann.at,
      question: ann.question?.to === name ? null : ann.question,
      releaseTo: ann.releaseTo === name ? null : ann.releaseTo,
    },
    vic: { ...vic, at: vic.at === name ? "offline" : vic.at },
  };
};

/** The edit of the agent, or the undo, is stored and changes the card. */
export const changeCard = (
  state: State,
  change: Partial<Card>,
  { has: { storedHolds } }: Config,
): State => {
  const { card, ann, servers } = state;
  const { isUndo } = card;
  const held = isUndo ? "an undo overwrites a held card" : "an agent overwrites a held card";
  const counting = serverNames.filter((name) => (servers[name]?.hold ?? 0) > 0);
  const isGranted = (ann.grant?.left ?? 0) > 0 || counting.some((name) => servers[name]?.isOwner);

  const isCounted = counting.length > 0 && !storedHolds;

  const unheard = isGranted
    ? "a card changes after a hold on it was granted"
    : isCounted
      ? "a card changes while an old server counts a hold"
      : card.broken;

  return withCard(state, {
    ...change,
    isUndo: false,
    isUndone: card.isUndone || isUndo,
    isDeleted: card.isDeleted || isUndo,
    broken: ann.belief.left > 0 ? held : unheard,
  });
};

/** Ann does not hold the card any more. */
export const letGo = ({ question }: Ann): Partial<Ann> => ({
  isDragging: false,
  belief: nothing,
  grant: null,
  question: question && { ...question, isOld: true },
});
