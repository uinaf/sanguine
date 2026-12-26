import type { Step } from "../search.ts";
import type {
  Answer,
  Budget,
  Config,
  Entry,
  Given,
  Guard,
  Item,
  ItemState,
  Message,
  QueuePromise,
  State,
} from "./state.ts";

type Has = (guard: Guard) => boolean;

type Steps = ReadonlyArray<Step<State>>;

const isOlder = ({ kind }: Item): boolean => kind === "older edit" || kind === "older undo";
const isRequest = ({ kind }: Item): boolean => kind === "start" || kind === "undo";

const waiting: ReadonlySet<ItemState> = new Set([
  "asked",
  "unknown",
  "saved, and its entry is not there",
]);

const holds = ({ state, isHere }: Item): boolean => isHere && waiting.has(state);

const isProof = (item: Item, entry: Entry, isExact = true): boolean =>
  entry.name === item.name ||
  (item.kind === "older undo" &&
    entry.undoes !== undefined &&
    (entry.undoes === item.run || (!isExact && entry.undoes !== 0 && item.run !== 0)));

const change = (state: State, name: string, next: Partial<Item>): State => ({
  ...state,
  items: state.items.map((item) => (item.name === name ? { ...item, ...next } : item)),
});

const breakIt = (state: State, promise: QueuePromise, isBroken: boolean): State =>
  isBroken && !state.broken.includes(promise)
    ? { ...state, broken: [...state.broken, promise].toSorted() }
    : state;

const spend = (state: State, what: keyof Budget): State => ({
  ...state,
  left: { ...state.left, [what]: state.left[what] - 1 },
});

const end = (state: State, item: Item, next: "gone" | "ended", isProven: boolean): State =>
  breakIt(
    change(state, item.name, {
      state: next,
      isSettled: item.isSettled || isProven,
      isOwed: item.isOwed && next !== "gone",
    }),
    "an older edit goes away, and nobody proved or dropped it",
    next === "gone" && isOlder(item) && !isProven,
  );

const compare = (has: Has, state: State): State => {
  const all = state.log.slice(0, state.read);
  const each = all.filter(({ undoes }, at) => at >= state.skipped || undoes !== undefined);

  return state.items.reduce((next, item) => {
    const isOpen = item.isHere && item.state !== "gone";
    const hasPlace = item.state === "saved, and its entry is not there";

    const entries =
      hasPlace && has("'saved' ends the wait when the page has reached its position") ? all : each;

    const isDeaf = item.state === "unknown" && !has("an entry wins over an earlier answer");
    const isExact = has("proof counts only for the same history");

    if (!isOpen || isDeaf || !entries.some((entry) => isProof(item, entry, isExact))) {
      return next;
    }

    return end(
      next,
      item,
      "gone",
      entries.some((entry) => isProof(item, entry)),
    );
  }, state);
};

const store = (state: State, item: Item): State => {
  const entry: Entry = {
    name: item.name,
    ...((item.kind === "undo" || item.kind === "older undo") && { undoes: item.run }),
  };

  const at = state.items.findIndex(({ name }) => name === item.name);

  const isLate =
    isOlder(item) &&
    !item.isSettled &&
    state.items.some(
      (other, place) =>
        place > at &&
        isRequest(other) &&
        !other.wasFree &&
        state.log.some(({ name }) => name === other.name),
    );

  return breakIt(
    { ...state, log: [...state.log, entry] },
    "an older edit lands behind a request that came after it",
    isLate,
  );
};

const isUndone = ({ log }: State, { kind, run }: Item): boolean =>
  (kind === "undo" || kind === "older undo") &&
  run !== 0 &&
  (log.some(({ undoes }) => undoes === run) || !log.some(({ begins }) => begins === run));

const mayGo = (has: Has, state: State, item: Item): boolean => {
  const before = state.items.slice(0, state.items.indexOf(item)).filter(({ isHere }) => isHere);

  const isHeld =
    before.some(holds) ||
    (has("a hold also stops requests earlier in the queue") &&
      state.items.some((one) => isOlder(one) && holds(one)));

  switch (item.kind) {
    case "older edit":
    case "older undo":
      return !has("the page never sends an older edit");
    case "Stop":
      return has("a Stop does not wait") || !isHeld;
    case "change":
      return has("a change does not wait") || !isHeld;
    case "start":
    case "undo": {
      if (!state.hasLooked && has("the page looks at the closed tabs before its first request")) {
        return false;
      }

      const isNext = before.every(
        ({ state: its, isTried }) => (its !== "open" && its !== "sent") || isTried,
      );

      const guard: Guard =
        item.state === "sent"
          ? "a request that was sent before waits too"
          : item.isEarly
            ? "a request that is in the queue waits behind an older edit"
            : "a request that the person makes later waits too";

      const isLetGo = has(guard) ? isHeld : false;

      return isNext && !isLetGo;
    }
  }
};

const send = (state: State, item: Item): State => {
  const wasFree = state.hasLooked && state.tab !== "found";
  const known = state.items.filter((one) => isOlder(one) && (one.isHere || !state.hasLooked));
  let next = change(state, item.name, { state: "sent", isTried: true, wasFree });
  next = { ...next, wire: [...next.wire, { name: item.name, what: "edit" }] };
  next = breakIt(next, "a page sends an older edit", isOlder(item));

  next = breakIt(
    next,
    "a request goes before an older edit is settled",
    isRequest(item) && known.some(({ isSettled }) => !isSettled),
  );

  next = breakIt(
    next,
    "a request goes before its page shows what it works on",
    isRequest(item) && known.some(({ isOwed }) => isOwed),
  );

  return breakIt(
    next,
    "a request from before a restore goes by itself",
    isRequest(item) && item.history < state.history,
  );
};

const pageSteps = (has: Has, state: State): Steps =>
  state.items.flatMap((item): Steps => {
    if (!item.isHere || item.isTried) {
      return [];
    }

    const ask = (): Step<State> => ({
      name: `the page asks for ${item.name}`,
      next: {
        ...change(state, item.name, {
          isTried: true,
          ...(isRequest(item) && { state: "asked" }),
        }),
        wire: [...state.wire, { name: item.name, what: "question" }],
      },
    });

    const isOpen = item.state === "open" || item.state === "sent";

    if ((isOpen || (isOlder(item) && item.state === "asked")) && mayGo(has, state, item)) {
      return [{ name: `the page sends ${item.name}`, next: send(state, item) }];
    }

    return item.state === "asked" || (item.state === "sent" && isRequest(item)) ? [ask()] : [];
  });

const answerTo = (state: State, item: Item): Answer["says"] => {
  if (state.log.some(({ name }) => name === item.name)) {
    return "saved";
  }

  return item.isEarly && state.passedAt !== null ? "unknown" : "not in the log";
};

const serverSteps = (state: State): Steps => {
  const [message, ...wire] = state.wire;
  const item = state.items.find(({ name }) => name === message?.name);

  if (!message || !item) {
    return [];
  }

  const say = (next: State, says: Answer["says"]): State => ({
    ...next,
    wire,
    answers: [...next.answers, { ...message, says }],
  });

  const says = answerTo(state, item);

  if (message.what === "question") {
    return [
      { name: `the server says "${says}" about ${item.name}`, next: say(state, says) },
      ...(state.left.behind > 0 && says === "not in the log"
        ? [
            {
              name: `the server says "place_above_head" about ${item.name}`,
              next: say(spend(state, "behind"), "place_above_head"),
            },
          ]
        : []),
    ];
  }

  if (says !== "not in the log") {
    return [{ name: `the server says "${says}" about ${item.name}`, next: say(state, says) }];
  }

  return isUndone(state, item)
    ? [{ name: `the server refuses ${item.name}`, next: say(state, "refused") }]
    : [{ name: `the server stores ${item.name}`, next: say(store(state, item), "saved") }];
};

const hear = (has: Has, state: State, item: Item, { says }: Answer): State => {
  const isRead = state.log.slice(0, state.read).some(({ name }) => name === item.name);

  if (item.state === "gone") {
    return state;
  }

  if (!isOlder(item)) {
    switch (says) {
      case "saved":
        return change(state, item.name, { state: "gone" });
      case "refused":
        return change(state, item.name, { state: "ended" });
      case "unknown":
        return change(state, item.name, {
          state: has("`unknown` ends every other edit") ? "ended" : "unknown",
        });
      case "not in the log":
      case "place_above_head":
        return change(state, item.name, { state: "open", isTried: false });
    }
  }

  switch (says) {
    case "saved":
      if (isRead) {
        return end(state, item, "gone", true);
      }

      return has("'saved' holds until the entry is there")
        ? change(state, item.name, { state: "saved, and its entry is not there", isOwed: true })
        : change(end(state, item, "ended", true), item.name, { isOwed: true });
    case "unknown":
      return has("`unknown` settles no older edit")
        ? change(state, item.name, { state: "unknown" })
        : end(state, item, "ended", false);
    case "not in the log":
      return has("'not in the log' settles nothing") ? state : end(state, item, "ended", false);
    case "place_above_head":
      return has("`place_above_head` settles nothing") ? state : end(state, item, "ended", false);
    case "refused":
      return end(state, item, "ended", true);
  }
};

const hearSteps = (has: Has, state: State): Steps => {
  const [answer, ...answers] = state.answers;
  const item = state.items.find(({ name }) => name === answer?.name);

  const heard: Steps =
    answer && item
      ? [
          {
            name: `the page hears "${answer.says}" about ${item.name}`,
            next: hear(has, { ...state, answers }, item, answer),
          },
        ]
      : [];

  return state.read < state.log.length
    ? [
        ...heard,
        {
          name: `the page gets the entry of ${state.log[state.read]?.name ?? "?"}`,
          next: compare(has, { ...state, read: state.read + 1 }),
        },
      ]
    : heard;
};

const reconnect = (has: Has, state: State): State => ({
  ...state,
  wire: [],
  answers: [],
  items: state.items.map((item) => ({
    ...item,
    isTried:
      item.isTried &&
      item.state !== "open" &&
      item.state !== "sent" &&
      !has("the page asks again on each connection"),
  })),
});

const found = (has: Has, item: Item): Item => {
  if (
    !isOlder(item) ||
    item.state === "ended" ||
    item.state === "unknown" ||
    item.state === "saved, and its entry is not there"
  ) {
    return { ...item, isHere: true };
  }

  const isNever = item.state === "open" && !has("an older undo that was never sent holds too");

  return { ...item, isHere: true, state: isNever ? "ended" : "asked" };
};

const tabSteps = ({ hasRoom, isOurs }: Config, has: Has, state: State): Steps => {
  if (state.tab === "open") {
    return [{ name: "the other tab closes", next: { ...state, tab: "closed" } }];
  }

  if (state.tab === "found" && state.hasLooked) {
    return [];
  }

  const isTaken = isOurs || !has("the page takes only what belongs to its person and its canvas");

  const items = state.items.map((item): Item => {
    if (item.isHere || !isTaken) {
      return item;
    }

    if (hasRoom || isRequest(item) || item.kind === "older undo") {
      return found(has, item);
    }

    return item.kind === "older edit" && has("an older edit that has no room holds too")
      ? found(has, item)
      : item;
  });

  return [
    {
      name: "the page looks at the closed tabs",
      next: compare(has, { ...state, items, tab: "found", hasLooked: true }),
    },
  ];
};

const isWaiting = (item: Item): boolean =>
  item.isHere &&
  isRequest(item) &&
  (item.state === "open" || item.state === "sent" || item.state === "asked");

const personSteps = (has: Has, state: State): Steps => {
  const [given, ...later] = state.later;

  const asks: Steps = given
    ? [
        {
          name: `the person makes ${given.name}`,
          next: {
            ...state,
            later,
            items: [...state.items, itemOf(given, { isHere: true, history: state.history })],
          },
        },
      ]
    : [];

  const drops = state.items
    .filter((item) => state.left.forget > 0 && isOlder(item) && holds(item))
    .map((item) => ({
      name: `the person drops ${item.name}`,
      next: has("a drop lets go what waits behind it")
        ? end(spend(state, "forget"), item, "gone", true)
        : change(spend(state, "forget"), item.name, { isSettled: true }),
    }));

  const cancels = state.items
    .filter((item) => state.left.cancel > 0 && isWaiting(item))
    .map((item) => {
      const next = change(spend(state, "cancel"), item.name, { state: "gone" });

      const more = has("a cancel ends only the request")
        ? next
        : next.items
            .filter((one) => isOlder(one) && holds(one))
            .reduce((all, one) => end(all, one, "gone", false), next);

      return { name: `the person cancels ${item.name}`, next: more };
    });

  return [...asks, ...drops, ...cancels];
};

const bare = (one: Item): Item => {
  if (!one.isHere || (one.state !== "open" && one.state !== "sent")) {
    return one;
  }

  return one.kind === "undo"
    ? { ...one, kind: "older undo", state: "asked" }
    : one.kind === "start"
      ? { ...one, state: "ended" }
      : one;
};

const olderSteps = (has: Has, state: State): Steps => {
  const item = state.items.find((one) => isOlder(one) && one.isHere && one.state === "asked");

  if (state.left.older === 0 || !item) {
    return [];
  }

  const says = answerTo(state, item);
  const isAllowed = says !== "unknown" || !has("after the update no older page hears `unknown`");

  const next = reconnect(has, spend(state, "older"));
  const back = { ...next, items: next.items.map(bare) };

  const after = (its: ItemState): State => change(back, item.name, { state: its, isTried: false });

  const isAsked = has("'not saved' without a mark is asked again");

  return [
    { name: "an older page has the record, and hears nothing", next: back },
    ...(says === "not in the log"
      ? [
          {
            name: `an older page has the record, and hears "not in the log" about ${item.name}`,
            next: after(isAsked ? "asked" : "ended"),
          },
        ]
      : []),
    ...(says === "unknown" && isAllowed
      ? [
          {
            name: `an older page has the record, and hears "unknown" about ${item.name}`,
            next: after("ended"),
          },
        ]
      : []),
  ];
};

const restoreTo = (has: Has, state: State, length: number): State => {
  const cut = reconnect(has, spend(state, "restore"));

  const items = cut.items.map((item): Item => {
    if (
      isRequest(item) &&
      (item.state === "open" || item.state === "sent" || item.state === "asked")
    ) {
      return has("no request from before a restore goes by itself")
        ? { ...item, state: "from before a restore" }
        : item;
    }

    return item.state === "saved, and its entry is not there"
      ? { ...item, state: "asked", isOwed: false }
      : { ...item, isOwed: false };
  });

  return compare(has, {
    ...cut,
    items,
    history: state.history + 1,
    log: state.log.slice(0, length),
    read: Math.min(state.read, length),
    skipped: Math.min(state.skipped, length),
    passedAt: state.passedAt !== null && state.passedAt <= length ? state.passedAt : null,
  });
};

const worldSteps = (has: Has, state: State): Steps => {
  const { left, log, history } = state;
  const isEmpty = !log.some(({ begins }) => begins !== undefined);
  const run = log.find(({ begins }) => begins !== undefined)?.begins;
  const isDone = log.some(({ undoes }) => undoes === run);

  const push = (name: string, entry: Entry): Step<State> => ({
    name,
    next: { ...spend(state, "others"), log: [...log, entry] },
  });

  return [
    ...(left.drop > 0
      ? [{ name: "the connection ends and comes back", next: reconnect(has, spend(state, "drop")) }]
      : []),
    ...(left.jump > 0
      ? [
          {
            name: "the page comes back after a long time and gets the whole canvas",
            next: compare(has, {
              ...reconnect(has, spend(state, "jump")),
              ...{ read: log.length, skipped: log.length },
            }),
          },
        ]
      : []),
    ...(left.pass > 0
      ? [
          {
            name: "the start of the log passes the older places",
            next: { ...spend(state, "pass"), passedAt: log.length },
          },
        ]
      : []),
    ...state.items
      .filter(
        (item) =>
          left.copy > 0 &&
          isOlder(item) &&
          answerTo(state, item) === "not in the log" &&
          !isUndone(state, item),
      )
      .map((item) => ({
        name: `a copy of the device saves ${item.name}`,
        next: store(spend(state, "copy"), item),
      })),
    ...(left.restore > 0
      ? log.map((_, length) => ({
          name: `an operator restores the canvas to ${length} entries`,
          next: restoreTo(has, state, length),
        }))
      : []),
    ...(left.others > 0 && isEmpty
      ? [push("somebody starts a run", { name: `run of ${history}`, begins: history })]
      : []),
    ...(left.others > 0 && run !== undefined && !isDone
      ? [push("somebody undoes the run", { name: `their undo in ${history}`, undoes: run })]
      : []),
  ];
};

export const itemOf = (
  { name, kind, state = "open", run = 0 }: Given,
  more: Partial<Item> = {},
): Item => ({
  ...{ name, kind, state, run, history: 1 },
  ...{ isHere: false, isTried: false, isEarly: false, wasFree: false },
  isSettled: state === "ended",
  isOwed: state === "saved, and its entry is not there",
  ...more,
});

export const startOf = (config: Config): State => {
  const has: Has = (guard) => !config.without.has(guard);
  const own = config.own.map((given) => itemOf(given, { isHere: true, isEarly: true }));

  return {
    items: [
      ...config.tab.map((given) =>
        itemOf(given, { isEarly: true, isSettled: !config.isOurs || given.state === "ended" }),
      ),
      ...own.map((item) => found(has, item)),
    ],
    later: config.later,
    tab: config.tab.length === 0 ? "found" : config.closes === "later" ? "open" : "closed",
    hasLooked: config.closes === "later",
    read: 1,
    skipped: 0,
    history: 1,
    log: [{ name: "run of 1", begins: 1 }],
    passedAt: null,
    wire: [],
    answers: [],
    left: config.budget,
    broken: [],
  };
};

export const stepsOf = (config: Config, has: Has, state: State): Steps => [
  ...tabSteps(config, has, state),
  ...pageSteps(has, state),
  ...serverSteps(state),
  ...hearSteps(has, state),
  ...personSteps(has, state),
  ...worldSteps(has, state),
  ...olderSteps(has, state),
];

const isForeign = ({ isOurs }: Config, tab: ReadonlySet<string>, { name }: Message): boolean =>
  !isOurs && tab.has(name);

export const withForeign = (config: Config, state: State): ReadonlyArray<QueuePromise> => {
  const tab = new Set(config.tab.map(({ name }) => name));

  return state.wire.some((message) => isForeign(config, tab, message))
    ? [...state.broken, "an edit goes out for somebody else"]
    : state.broken;
};

/** A story may end only when nothing waits without a visible reason. */
export const isAtRest = (state: State): boolean =>
  state.items.every((item) => {
    if (!item.isHere) {
      return true;
    }

    if (isOlder(item)) {
      const isSaved = state.log.some((entry) => isProof(item, entry));

      return (
        !holds(item) || (!isSaved && !item.isSettled && (item.state === "unknown" || item.isTried))
      );
    }

    const isOver = item.state === "gone" || item.state === "ended";

    return (
      isOver ||
      item.state === "from before a restore" ||
      (isRequest(item) && state.items.some((one) => isOlder(one) && holds(one) && !one.isSettled))
    );
  });
