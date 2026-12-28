import type { Step } from "../search.ts";
import {
  breaking,
  disconnect,
  everybody,
  isAlone,
  isEditStored,
  isRunOpen,
  positionOf,
  positionOfPass,
  sendAway,
  tellBen,
  trapOf,
  withConnection,
  withRoom,
  withServer,
} from "./change.ts";
import type { Has } from "./change.ts";
import { emptyRoom, serverNames, started } from "./state.ts";
import type { Config, PassName, Room, Server, ServerName, State, Who } from "./state.ts";

type Steps = ReadonlyArray<
  Step<State> & { readonly reply?: "not_yet" | "out_here_only" | "removed" }
>;

const step = (name: string, next: State): Step<State> => ({ name, next });

const readLog = (config: Config, has: Has, state: State): Room => {
  const trap = trapOf(config, state);
  const removal = positionOf(state, "the removal");

  if (trap === 0) {
    return { ...emptyRoom, endsAt: removal };
  }

  const isRead =
    removal < trap ||
    (removal === trap
      ? !config.isUnreadable && has("the entry that traps counts too")
      : has("the room reads on after an entry that traps"));

  return {
    ...emptyRoom,
    isReadOnly: true,
    isClosed: config.isUnreadable && has("an entry that nobody can read lets nobody in"),
    endsAt: isRead ? removal : 0,
  };
};

const isEndOver = ({ endsAt }: Room, has: Has): boolean =>
  endsAt > 0 && has("a stored removal ends the time outside");

const opens = (config: Config, has: Has, state: State, name: ServerName): State => {
  const room = readLog(config, has, state);
  const { out } = state.servers[name];

  const isForgotten =
    isEndOver(room, has) || !has("a room that opens again does not forget who is out");

  const left = disconnect(state, ({ at }) => at === name);

  const quiet = serverNames.reduce(
    (next, other) => (other === name ? next : withRoom(next, other, { isOwner: false })),
    left,
  );

  return withServer(quiet, name, { room, out: isForgotten ? null : out });
};

const lifeSteps = (config: Config, has: Has, state: State, name: ServerName): Steps => {
  const { room, out } = state.servers[name];
  const gone = disconnect(state, ({ at }) => at === name);

  return [
    step(
      room ? `${name} opens the canvas again` : `${name} takes the canvas`,
      opens(config, has, state, name),
    ),
    step(`${name} starts again`, withServer(gone, name, started)),
    ...(out && !out.isOver && state.passes.old === null
      ? [
          step(
            `the time outside ends on ${name}`,
            withServer(state, name, {
              out: has("the time outside ends with the old passes")
                ? null
                : { ...out, isOver: true },
            }),
          ),
        ]
      : []),
    ...(room && !room.isOwner
      ? [step(`${name} learns that it lost its claim`, withServer(gone, name, { room: null }))]
      : []),
  ];
};

const isOut = ({ out }: Server, has: Has, position: number): boolean =>
  out !== null && (has("a new pass does not let in somebody who is out") || position < out.head);

const connectSteps = (has: Has, state: State, name: ServerName, room: Room, who: Who): Steps => {
  if (state.connections[who] || room.isClosed || room.removal !== "none") {
    return [];
  }

  const isChecked = who === "Ben" || has("an agent is checked together with its person");

  return (["old", "new"] as const).flatMap((pass) => {
    const position = positionOfPass(state, pass);

    if (position === null) {
      return [];
    }

    const isAway = isOut(state.servers[name], has, position) || position < room.endsAt;

    return isAway && isChecked
      ? turnAway(has, state, name, who, pass)
      : [
          step(
            `${who} comes to ${name} with the ${pass} pass`,
            withConnection(state, who, { at: name, pass }),
          ),
        ];
  });
};

const turnAway = (has: Has, state: State, name: ServerName, who: Who, pass: PassName): Steps => {
  if (who !== "Ben") {
    return [];
  }

  const title = `${name} sends Ben away with the ${pass} pass`;

  if (pass === "new") {
    const isStored = positionOf(state, "the removal") > 0;
    const { room, out } = state.servers[name];

    const counts =
      room?.isOwner === true &&
      (isStored ? state.passes.new?.isAfterRemoval === true : out?.isOver === true);

    if (counts) {
      return [step(title, breaking(state, "somebody who was let in again stays out"))];
    }
  }

  if (state.edit !== "open") {
    return [];
  }

  if (isEditStored(state)) {
    return [
      step(
        title,
        has("a question under an old pass is answered")
          ? tellBen(state)
          : breaking(state, "a person is sent away, and does not hear that the edit was saved"),
      ),
    ];
  }

  return has("no edit is refused because of a removal")
    ? []
    : [
        step(
          title,
          breaking({ ...state, edit: "refused" }, "an edit of a removed person is refused"),
        ),
      ];
};

const saveSteps = (config: Config, has: Has, state: State, name: ServerName, room: Room): Steps => {
  const { Ben, "the agent": agent } = state.connections;
  const steps: Array<Step<State>> = [];

  if (room.removal !== "none") {
    return steps;
  }

  const canSave = !room.isReadOnly && room.batch === null;

  if (config.has.edit && Ben?.at === name && (state.edit === "none" || state.edit === "open")) {
    const open: State = { ...state, edit: "open" };
    const title = `the edit of Ben reaches ${name}`;

    if (isEditStored(state)) {
      steps.push(step(title, tellBen(open)));
    } else if (canSave) {
      steps.push(
        step(
          title,
          withRoom(open, name, {
            batch: { entry: "the edit of Ben", pass: Ben.pass, isStored: false },
          }),
        ),
      );
    }
  }

  if (agent?.at !== name || !canSave) {
    return steps;
  }

  const isOver =
    (positionOfPass(state, agent.pass) ?? 0) < room.endsAt &&
    has("the core stores nothing under a pass that is over");

  if (
    !isOver &&
    isRunOpen(config, has, state) &&
    positionOf(state, "the edit of the agent") === 0
  ) {
    steps.push(
      step(
        `the edit of the agent reaches ${name}`,
        withRoom(state, name, {
          batch: { entry: "the edit of the agent", pass: agent.pass, isStored: false },
        }),
      ),
    );
  }

  return steps;
};

const batchSteps = (
  config: Config,
  has: Has,
  state: State,
  name: ServerName,
  room: Room,
): Steps => {
  const { batch } = room;

  if (!batch) {
    return [];
  }

  if (batch.isStored) {
    return [
      step(`${name} hears that ${batch.entry} is stored`, hears(config, has, state, name, room)),
    ];
  }

  if (!room.isOwner) {
    return [];
  }

  const removal = positionOf(state, "the removal");

  const isOver =
    batch.pass !== null && removal > 0 && (positionOfPass(state, batch.pass) ?? 0) < removal;

  const next = withRoom({ ...state, log: [...state.log, batch.entry] }, name, {
    batch: { ...batch, isStored: true },
  });

  return [
    step(
      `the journal stores ${batch.entry} from ${name}`,
      isOver ? breaking(next, "an edit is stored under a pass that is over") : next,
    ),
  ];
};

const hears = (
  config: Config,
  has: Has,
  state: State,
  name: ServerName,
  { batch, removal }: Room,
): State => {
  const next = withRoom(state, name, { batch: null });

  if (batch?.entry === "the edit of Ben") {
    const isHeard = state.connections.Ben?.at === name && removal === "none";

    return isHeard ? tellBen(next) : next;
  }

  if (batch?.entry === "the end of the run") {
    return withRoom(next, name, { removal: "told" });
  }

  if (batch?.entry !== "the removal") {
    return next;
  }

  const endsAt = positionOf(state, "the removal");
  const isWhole = !config.endsRuns || has("a removal ends the runs in the same entry");

  const told = sendAway(
    has,
    withRoom(next, name, { endsAt, removal: isWhole ? "told" : "run is open" }),
    ({ at, pass }) => at === name && (positionOfPass(state, pass) ?? 0) < endsAt,
  );

  return has("a stored removal ends the time outside")
    ? withServer(told, name, { out: null })
    : told;
};

const returned = (state: State): State => ({ ...state, app: { ...state.app, call: "returned" } });

const canReturn = (has: Has, state: State, name: ServerName): boolean =>
  isAlone(state, name) || !has("a removal waits until an older server is quiet");

const callSteps = (config: Config, has: Has, state: State, name: ServerName, room: Room): Steps => {
  const { app, log } = state;

  if (!room.isOwner || room.removal !== "none" || app.call === "returned" || app.isGivenUp) {
    return [];
  }

  const title = `the call of the app reaches ${name}`;
  const made: State = { ...state, app: { ...app, call: "made" } };
  const removal = positionOf(state, "the removal");
  const isFound = removal > 0 && !(config.isUnreadable && removal === trapOf(config, state));

  if (isFound) {
    return canReturn(has, state, name)
      ? [step(`${title}, and the removal is stored already`, returned(made))]
      : [];
  }

  if (!room.isReadOnly) {
    return [step(title, withRoom(made, name, { removal: "door closed" }))];
  }

  if (!config.endsRuns && has("fewer permissions leave a read-only connection alone")) {
    return [{ name: `${title}: not yet, old passes still count`, reply: "not_yet", next: made }];
  }

  const isShut = has("a removal that nobody can store shuts the person out at once");

  const said = withServer(made, name, {
    saidNotYet: true,
    out: isShut ? { head: log.length, isOver: false } : null,
  });

  const next = isShut ? sendAway(has, said, ({ at }) => at === name) : said;

  return [
    has("a removal that nobody can store is not a success")
      ? { name: `${title}: not removed yet, but out here`, reply: "out_here_only", next }
      : { name: `${title}: removed`, reply: "removed", next: returned(next) },
  ];
};

const removalSteps = (has: Has, state: State, name: ServerName, room: Room): Steps => {
  const { removal, batch } = room;

  if (batch !== null || !room.isOwner) {
    return [];
  }

  const send = (entry: "the removal" | "the end of the run"): Steps => [
    step(
      `${name} sends ${entry}`,
      withRoom(state, name, { batch: { entry, pass: null, isStored: false } }),
    ),
  ];

  if (removal === "door closed") {
    return send("the removal");
  }

  if (removal === "run is open") {
    return send("the end of the run");
  }

  return removal === "told" && canReturn(has, state, name)
    ? [step(`${name} answers: removed`, withRoom(returned(state), name, { removal: "none" }))]
    : [];
};

const appSteps = (config: Config, has: Has, state: State): Steps => {
  const { app, passes, log, servers } = state;
  const owner = serverNames.map((name) => servers[name].room).find((room) => room?.isOwner);

  const steps: Array<Step<State>> = [];

  if (app.call === "not made" && owner && passes.old !== log.length) {
    steps.push(
      step("Ben gets a pass before the call", {
        ...state,
        passes: { ...passes, old: log.length },
      }),
    );
  }

  if (app.call === "not made") {
    return steps;
  }

  if (passes.old !== null) {
    steps.push(
      step("every pass from before the call ends", {
        ...disconnect(state, ({ pass }) => pass === "old"),
        passes: { ...passes, old: null },
      }),
    );
  }

  if (owner) {
    const isAtJournal = !owner.isReadOnly || has("a new pass takes the head of the journal");
    const coreHead = config.trap === "none" ? log.length : positionOf(state, config.trap) - 1;
    const position = isAtJournal ? log.length : coreHead;

    steps.push(
      step("the app lets Ben in again", {
        ...state,
        passes: {
          ...passes,
          new: { position, isAfterRemoval: positionOf(state, "the removal") > 0 },
        },
        app: { ...app, isGivenUp: app.isGivenUp || app.call !== "returned" },
      }),
    );
  }

  return steps;
};

const annSteps = (config: Config, state: State): Steps => {
  const steps: Array<Step<State>> = [];
  const owner = serverNames.find((name) => state.servers[name].room?.isOwner);
  const room = owner && state.servers[owner].room;

  if (
    config.trap === "a change of Ann" &&
    positionOf(state, "a change of Ann") === 0 &&
    room &&
    room.batch === null
  ) {
    steps.push(
      step("a change of Ann is stored", { ...state, log: [...state.log, "a change of Ann"] }),
    );
  }

  if (trapOf(config, state) > 0) {
    steps.push(step("the program is repaired", { ...state, isRepaired: true }));
  }

  return steps;
};

export const stepsOf = (config: Config, has: Has, state: State): Steps => [
  ...serverNames.slice(0, config.servers).flatMap((name) => {
    const { room } = state.servers[name];

    return [
      ...lifeSteps(config, has, state, name),
      ...(room
        ? [
            ...everybody
              .filter((who) => who === "Ben" || config.has.agent)
              .flatMap((who) => connectSteps(has, state, name, room, who)),
            ...saveSteps(config, has, state, name, room),
            ...batchSteps(config, has, state, name, room),
            ...callSteps(config, has, state, name, room),
            ...removalSteps(has, state, name, room),
          ]
        : []),
    ];
  }),
  ...appSteps(config, has, state),
  ...annSteps(config, state),
];
