import type { Step as Move } from "../search.ts";
import type { Config, Guard, Slip, State, Step, ToPage } from "./state.ts";

type Has = (guard: Guard) => boolean;

type Moves = Array<Move<State>>;

const withSlip = (state: State, slip: Slip, isSlip: boolean): State =>
  isSlip && !state.slips.includes(slip) ? { ...state, slips: [...state.slips, slip] } : state;

const withStep = (state: State, index: number, step: Step): State => ({
  ...state,
  edits: state.edits.map((old, other) => (other === index ? step : old)),
});

const isApart = ({ clicks }: Config, index: number): boolean =>
  clicks[index] === "stop" || clicks[index] === "undo";

const hasPlace = (config: Config, has: Has, { onTheWay }: State, index: number): boolean => {
  const isOwn = isApart(config, index) && has("a stop needs none of the places for edits");

  const taken = onTheWay.filter(
    (other) =>
      (isApart(config, other) && has("a stop needs none of the places for edits")) === isOwn,
  ).length;

  return (
    taken < (isOwn ? config.morePlaces : config.places) ||
    (!isOwn && !has("a page has a limit for edits on their way"))
  );
};

const goesFirst = ({ clicks }: Config, has: Has, index: number): boolean => {
  switch (clicks[index]) {
    case "stop":
      return has("a stop goes before waiting edits");
    case "finished":
      return !has("an agent's own end keeps its turn");
    case "undo":
      return !has("an undo keeps its turn");
    default:
      return false;
  }
};

const nextToSend = (config: Config, has: Has, state: State): number | undefined => {
  const waiting = [...state.edits.keys()].filter(
    (index) => state.edits[index] === "waiting" && !state.onTheWay.includes(index),
  );

  const first = waiting.find(
    (index) => goesFirst(config, has, index) && hasPlace(config, has, state, index),
  );

  const [turn] = waiting.filter((index) => !goesFirst(config, has, index));

  return first ?? (turn !== undefined && hasPlace(config, has, state, turn) ? turn : undefined);
};

const sendMore = (config: Config, has: Has, state: State): State => {
  const index = nextToSend(config, has, state);

  return index === undefined
    ? state
    : sendMore(config, has, {
        ...state,
        onTheWay: [...state.onTheWay, index],
        toServer: [...state.toServer, index],
      });
};

const sendAll = (config: Config, has: Has, state: State): State => {
  if (!state.isLive) {
    return state;
  }

  const isKept = (index: number): boolean =>
    state.edits[index] !== "done" || !has("what is done gives its place back at once");

  const next = sendMore(config, has, { ...state, onTheWay: state.onTheWay.filter(isKept) });
  const { onTheWay, edits } = next;
  const apart = onTheWay.filter((index) => isApart(config, index)).length;

  const isStopWaiting = edits.some(
    (step, index) =>
      step === "waiting" && config.clicks[index] === "stop" && !onTheWay.includes(index),
  );

  const isDoneOnTheWay = onTheWay.some((index) => edits[index] === "done");

  const slips: ReadonlyArray<readonly [Slip, boolean]> = [
    [
      "more edits are on their way than there are places",
      onTheWay.length - apart > config.places || apart > config.morePlaces,
    ],
    ["a stop waits although it has a place", isStopWaiting && apart < config.morePlaces],
    ["something that is done still has a place", isDoneOnTheWay],
  ];

  return slips.reduce((old, [slip, isSlip]) => withSlip(old, slip, isSlip), next);
};

const isOver = ({ clicks }: Config, { decided }: State): boolean =>
  decided.some((index) => clicks[index] === "finished");

const decide = (config: Config, state: State, index: number): State => {
  const { clicks } = config;
  const isNew = !state.decided.includes(index);

  const isEarlierMissing = clicks.some(
    (kind, other) => other < index && kind === "change" && !state.decided.includes(other),
  );

  const next: State = {
    ...state,
    decided: isNew ? [...state.decided, index] : state.decided,
    toPage: [...state.toPage, { tag: "answer", index }],
  };

  return withSlip(
    withSlip(
      next,
      "the server refuses a change after the own end of the agent",
      isNew && clicks[index] === "change" && isOver(config, state),
    ),
    "an undo is stored before an earlier edit",
    isNew && clicks[index] === "undo" && isEarlierMissing,
  );
};

const hear = ({ clicks }: Config, state: State, message: ToPage): State => {
  if (message.tag === "somebody undid the run") {
    return {
      ...state,
      edits: state.edits.map((step, index) =>
        step === "waiting" && (clicks[index] === "undo" || clicks[index] === "stop")
          ? "done"
          : step,
      ),
    };
  }

  const { index } = message;

  return {
    ...withStep(state, index, "done"),
    onTheWay: state.onTheWay.filter((other) => other !== index),
  };
};

export const sendingSteps = (config: Config, has: Has, state: State): Moves => {
  const { edits, isLive, toServer, toPage, left } = state;
  const click = edits.indexOf("not clicked");
  const [arrived, ...others] = toServer;
  const [message, ...later] = toPage;
  const moves: Moves = [];

  if (click !== -1) {
    moves.push({
      name: `click ${click + 1}: ${config.clicks[click]}`,
      next: sendAll(config, has, withStep(state, click, "waiting")),
    });
  }

  if (!isLive) {
    moves.push({
      name: "the page connects",
      next: sendAll(config, has, { ...state, isLive: true }),
    });
  }

  if (arrived !== undefined) {
    moves.push({
      name: `the server decides edit ${arrived + 1}`,
      next: decide(config, { ...state, toServer: others }, arrived),
    });
  }

  if (message !== undefined) {
    moves.push({
      name:
        message.tag === "answer"
          ? `the page hears the answer to edit ${message.index + 1}`
          : `the page hears that ${message.tag}`,
      next: sendAll(config, has, hear(config, { ...state, toPage: later }, message)),
    });
  }

  if (left.othersUndo > 0 && isLive) {
    moves.push({
      name: "somebody else undoes the run",
      next: {
        ...state,
        toPage: [...toPage, { tag: "somebody undid the run" }],
        left: { ...left, othersUndo: left.othersUndo - 1 },
      },
    });
  }

  if (left.drop > 0 && isLive) {
    moves.push({
      name: "the connection is lost",
      next: {
        ...state,
        ...{ isLive: false, onTheWay: [], toServer: [], toPage: [] },
        left: { ...left, drop: left.drop - 1 },
      },
    });
  }

  return moves;
};
