import type { Step } from "../search.ts";
import type { Config, Drag, Edit, Guard, Message, Slip, State } from "./state.ts";

type Has = (guard: Guard) => boolean;

type Steps = Array<Step<State>>;

const withSlip = (state: State, slip: Slip, isSlip: boolean): State =>
  isSlip && !state.slips.includes(slip) ? { ...state, slips: [...state.slips, slip] } : state;

const withServer = (state: State, change: Partial<State["server"]>): State => ({
  ...state,
  server: { ...state.server, ...change },
});

const isEdit = (message: { readonly tag: string }): message is Edit => message.tag === "edit";

const annSteps = ({ acts, canLeave }: Config, state: State): Steps => {
  const { ann, toServer } = state;
  const act = acts[ann.acts];
  const next = { ...ann, acts: ann.acts + 1 };

  if (!ann.isHere) {
    return [];
  }

  const say = (message: Message, change: Partial<State["ann"]> = {}): State => ({
    ...state,
    ann: { ...next, ...change },
    toServer: [...toServer, message],
  });

  const place = ann.place + 1;
  const number = ann.nextEdit;

  const steps = {
    drag: () => ({
      name: `Ann drags to ${place}`,
      next: say({ tag: "drag", place, next: number }, { place }),
    }),
    drop: () => ({
      name: `Ann drops at ${place}`,
      next: say({ tag: "edit", number, place }, { place, nextEdit: number + 1 }),
    }),
    "let go": () => ({
      name: "Ann lets go",
      next: say({ tag: "drag", place: null, next: number }),
    }),
  };

  return [
    ...(act === undefined ? [] : [steps[act]()]),
    ...(canLeave
      ? [
          {
            name: "Ann leaves",
            next: {
              ...state,
              ann: { ...ann, isHere: false },
              toServer: [...toServer, { tag: "gone" as const }],
            },
          },
        ]
      : []),
  ];
};

const endOf = ({ server: { isShown, next } }: State): Drag | null =>
  isShown ? { tag: "drag", place: null, next } : null;

const hear = (has: Has, state: State, message: Message): State => {
  const { server } = state;

  if (message.tag === "gone") {
    return has("the drags of a page that leaves end")
      ? withServer(state, { waits: endOf(state) })
      : state;
  }

  if (message.tag === "drag") {
    return withServer(state, { waits: message.place === null ? endOf(state) : message });
  }

  return withServer(state, {
    open: [...server.open, message],
    next: message.number + 1,
    waits: has("an edit takes out what waits") ? null : server.waits,
  });
};

const serverSteps = ({ refused }: Config, has: Has, state: State): Steps => {
  const { toServer, server, toBo } = state;
  const { waits, stored, hasMissed } = server;
  const [message, ...later] = toServer;
  const [edit, ...open] = server.open;
  const [entry, ...others] = stored;
  const steps: Steps = [];

  if (message !== undefined) {
    steps.push({
      name: "the server hears Ann",
      next: hear(has, { ...state, toServer: later }, message),
    });
  }

  if (edit !== undefined && refused.includes(edit.number)) {
    const isOver = waits === null && has("a refused drop ends its drag");

    steps.push({
      name: `edit ${edit.number} is refused`,
      next: withServer(state, { open, waits: isOver ? endOf(state) : waits }),
    });
  } else if (edit !== undefined) {
    steps.push({
      name: `edit ${edit.number} is stored`,
      next: withServer(state, { open, stored: [...stored, edit] }),
    });
  }

  if (entry !== undefined) {
    steps.push({
      name: `the server sends the entry of edit ${entry.number}`,
      next: { ...withServer(state, { stored: others }), toBo: [...toBo, entry] },
    });
  }

  const isTooEarly =
    waits?.place === null && edit !== undefined && has("an end waits for the drop");

  if (waits !== null && !isTooEarly) {
    const isShown = waits.place !== null;

    steps.push(
      entry === undefined
        ? {
            name: isShown ? "a round shows the drag" : "a round ends the drag",
            next: {
              ...withServer(state, { waits: null, isShown, hasMissed: false }),
              toBo: [
                ...toBo,
                ...(hasMissed && has("a reader that missed a round starts again")
                  ? [{ tag: "all over" as const }]
                  : []),
                waits,
              ],
            },
          }
        : {
            name: "a round goes past Bo, who lacks an entry",
            next: withServer(state, { waits: null, isShown, hasMissed: true }),
          },
    );
  } else if (hasMissed && entry === undefined && has("a reader that missed a round starts again")) {
    steps.push({
      name: "Bo has every entry again and starts without drags",
      next: { ...withServer(state, { hasMissed: false }), toBo: [...toBo, { tag: "all over" }] },
    });
  }

  return steps;
};

const show = (state: State, change: Partial<State["bo"]>, mayGoBack = false): State => {
  const bo = { ...state.bo, ...change };
  const place = bo.drag?.place ?? bo.stored;

  return withSlip(
    { ...state, bo: { ...bo, seen: place } },
    "Bo sees an older place again",
    !mayGoBack && place < bo.seen,
  );
};

const loads = (has: Has, state: State, { number, place }: Edit): State => {
  const { drag } = state.bo;

  const isOfDrag =
    drag !== null && (number >= drag.next || !has("an entry from before the drag does not end it"));

  return show(state, {
    stored: place,
    ...(isOfDrag && has("the entry of a drag ends it") ? { drag: null } : null),
  });
};

const ends = ({ refused }: Config, state: State, { next }: Drag): State => {
  const { server, toBo, bo } = state;

  const isDropped = [...server.open, ...server.stored, ...toBo.filter(isEdit)].some(
    ({ number }) =>
      bo.drag !== null && number >= bo.drag.next && number < next && !refused.includes(number),
  );

  return show(state, { drag: null }, !isDropped);
};

const boSteps = (config: Config, has: Has, state: State): Steps => {
  const { bo, toBo, server, drop } = state;
  const [message, ...later] = toBo;
  const rest = { ...state, toBo: later };
  const steps: Steps = [];

  if (message?.tag === "edit") {
    steps.push({
      name: `Bo loads the entry of edit ${message.number}`,
      next: loads(has, rest, message),
    });
  } else if (message?.tag === "all over") {
    steps.push({
      name: "Bo forgets every drag",
      next: show(rest, { drag: null }, true),
    });
  } else if (message !== undefined) {
    steps.push(
      message.place === null
        ? { name: "Bo sees the end of a drag", next: ends(config, rest, message) }
        : {
            name: "Bo sees a drag",
            next: show(rest, { drag: { place: message.place, next: message.next } }),
          },
    );
  }

  if (drop > 0) {
    const missing = toBo.filter(isEdit);

    const cut = {
      ...withServer(state, { stored: [...missing, ...server.stored], hasMissed: false }),
      toBo: [],
      drop: drop - 1,
    };

    steps.push({
      name: "Bo loses his connection and comes back",
      next: has("a new connection begins without drags")
        ? { ...cut, bo: { ...bo, drag: null, seen: bo.stored } }
        : cut,
    });
  }

  return steps;
};

export const dragSteps = (config: Config, has: Has, state: State): Array<Step<State>> => [
  ...annSteps(config, state),
  ...serverSteps(config, has, state),
  ...boSteps(config, has, state),
];
