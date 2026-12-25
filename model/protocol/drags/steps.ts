import type { Step } from "../search.ts";
import type { Config, Drag, Edit, Guard, Message, Slip, State } from "./state.ts";

type Has = (guard: Guard) => boolean;

const withSlip = (state: State, slip: Slip, isSlip: boolean): State =>
  isSlip && !state.slips.includes(slip) ? { ...state, slips: [...state.slips, slip] } : state;

const annSteps = ({ acts, canLeave }: Config, state: State): Array<Step<State>> => {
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
      ? [{ name: "Ann leaves", next: { ...state, ann: { ...ann, isHere: false } } }]
      : []),
  ];
};

const hear = ({ sendsAll }: Config, has: Has, state: State, message: Message): State => {
  const { server } = state;

  if (message.tag === "drag") {
    const others = sendsAll ? server.drags : [];

    return { ...state, server: { ...server, drags: [...others, message] } };
  }

  return {
    ...state,
    server: {
      ...server,
      open: [...server.open, message],
      drags: has("an edit takes the waiting drag out") ? [] : server.drags,
    },
  };
};

const serverSteps = (config: Config, has: Has, state: State): Array<Step<State>> => {
  const { toServer, server, toBo } = state;
  const [message, ...later] = toServer;
  const [edit, ...open] = server.open;
  const [entry, ...stored] = server.stored;
  const isBehind = entry !== undefined;
  const mayShow = !isBehind || config.showsToLate;

  return [
    ...(message === undefined
      ? []
      : [
          {
            name: "the server hears Ann",
            next: hear(config, has, { ...state, toServer: later }, message),
          },
        ]),
    ...(edit === undefined
      ? []
      : [
          config.refused.includes(edit.number)
            ? { name: `edit ${edit.number} is refused`, next: withServer(state, { open }) }
            : {
                name: `edit ${edit.number} is stored`,
                next: withServer(state, { open, stored: [...server.stored, edit] }),
              },
        ]),
    ...(entry === undefined
      ? []
      : [
          {
            name: `the server sends the entry of edit ${entry.number}`,
            next: { ...withServer(state, { stored }), toBo: [...toBo, entry] },
          },
        ]),
    ...(server.drags.length > 0 && mayShow
      ? [
          {
            name: "a round sends the drags",
            next: { ...withServer(state, { drags: [] }), toBo: [...toBo, ...server.drags] },
          },
        ]
      : []),
  ];
};

const withServer = (state: State, change: Partial<State["server"]>): State => ({
  ...state,
  server: { ...state.server, ...change },
});

const show = (state: State, change: Partial<State["bo"]>, isBack = false): State => {
  const bo = { ...state.bo, ...change };
  const place = bo.drag?.place ?? bo.stored;

  return withSlip(
    { ...state, bo: { ...bo, seen: place } },
    "Bo sees an older place again",
    !isBack && place < bo.seen,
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

const sees = (state: State, { place, next }: Drag): State =>
  place === null ? show(state, { drag: null }, true) : show(state, { drag: { place, next } });

const boSteps = ({ refused }: Config, has: Has, state: State): Array<Step<State>> => {
  const { bo, toBo, ann, server, toServer } = state;
  const [message, ...later] = toBo;
  const rest = { ...state, toBo: later };
  const isLost = !ann.isHere || refused.length > 0;

  const isQuiet = [toBo, toServer, server.drags, server.open, server.stored].every(
    ({ length }) => length === 0,
  );

  return [
    ...(message === undefined
      ? []
      : [
          message.tag === "edit"
            ? {
                name: `Bo loads the entry of edit ${message.number}`,
                next: loads(has, rest, message),
              }
            : { name: "Bo sees a drag", next: sees(rest, message) },
        ]),
    ...(bo.drag !== null && isQuiet && isLost && has("a drag without news ends")
      ? [{ name: "Bo hears nothing for a second", next: show(state, { drag: null }, true) }]
      : []),
  ];
};

export const dragSteps = (config: Config, has: Has, state: State): Array<Step<State>> => [
  ...annSteps(config, state),
  ...serverSteps(config, has, state),
  ...boSteps(config, has, state),
];
