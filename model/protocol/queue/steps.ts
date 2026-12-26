import type { Step } from "../search.ts";
import type {
  Answer,
  Budget,
  Config,
  Entry,
  Evidence,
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

const proves = (item: Item, record: Evidence, history: number): boolean =>
  record.belongs &&
  record.history === history &&
  record.original === item.name &&
  record.digest === item.digest &&
  item.digest === item.fromBytes;

const hasProof = (state: State, item: Item): boolean =>
  state.installed?.some((record) => proves(item, record, state.history)) ||
  state.log
    .slice(state.skipped, state.read)
    .some(({ evidence }) => evidence && proves(item, evidence, state.history));

const collides = (items: ReadonlyArray<Item>, item: Item): boolean =>
  items.some(
    (other) =>
      other.name !== item.name &&
      other.isHere &&
      !other.inSource &&
      (other.state === "asked" || (isRequest(other) && other.state === "sent")) &&
      other.random === item.random &&
      other.number === item.number,
  );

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

  return state.items.reduce((next, item) => {
    const isOpen =
      item.isHere &&
      (isOlder(item) ? holds(item) : item.state !== "gone" && item.state !== "ended");

    const hasPlace = item.state === "saved, and its entry is not there";

    const isDeaf = item.state === "unknown" && !has("an entry wins over an earlier answer");

    if (!isOpen || isDeaf) {
      return next;
    }

    const proven = isOlder(item)
      ? hasProof(state, item)
      : all.slice(state.skipped).some((entry) => entry.name === item.name);

    const byRun =
      item.kind === "older undo" &&
      !has("another undo of the run is not proof") &&
      all.some((entry) => entry.undoes === item.run);

    const byHead = hasPlace && state.skipped > 0 && !has("a snapshot position is not proof");

    return proven || byRun || byHead ? end(next, item, "gone", proven) : next;
  }, state);
};

const store = (state: State, item: Item, checked = false): State => {
  const entry: Entry = {
    name: item.name,
    ...(checked && {
      evidence: { original: item.name, digest: item.digest, history: state.history, belongs: true },
    }),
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

      const isNext = before.every((one) =>
        isRequest(one)
          ? !isWaiting(one) || (one.state === "sent" && one.isTried)
          : (one.state !== "open" && one.state !== "sent") || one.isTried,
      );

      const guard: Guard =
        item.state === "sent" || item.state === "miss"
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
    "a request retries without a miss from this owner",
    isRequest(item) && item.needsAnswer,
  );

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
    if (!item.isHere || item.isTried || item.inSource) {
      return [];
    }

    const ask = (): Step<State> => ({
      name: `the page asks for ${item.name}`,
      next: {
        ...change(state, item.name, {
          isTried: true,
          ...(isRequest(item) && { state: "asked" }),
        }),
        wire: [
          ...state.wire,
          {
            name: item.name,
            what: "question",
            ambiguous: collides(state.items, item),
            replyTo: { random: item.random, number: item.number },
          },
        ],
      },
    });

    const isOpen =
      item.state === "open" ||
      item.state === "miss" ||
      (item.state === "sent" &&
        (!isRequest(item) || !has("a request that was sent before waits too")));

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

const serverSteps = (state: State, conflict?: string): Steps => {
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

  const says = item.name === conflict ? "different content" : answerTo(state, item);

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

const hear = (
  has: Has,
  state: State,
  item: Item,
  { says, ambiguous, what, replyTo }: Answer,
): State => {
  if (
    item.state === "gone" ||
    item.state === "ended" ||
    (what === "question" &&
      (item.state !== "asked" ||
        !item.isTried ||
        replyTo?.number !== item.number ||
        replyTo.random !== item.random ||
        ((ambiguous || collides(state.items, item)) &&
          has("an ambiguous reply settles neither question"))))
  ) {
    return state;
  }

  if (!isOlder(item)) {
    switch (says) {
      case "saved":
        return change(state, item.name, { state: "gone" });
      case "refused":
      case "different content":
        return change(state, item.name, { state: "ended" });
      case "unknown":
        return change(state, item.name, {
          state: has("`unknown` ends every other edit") ? "ended" : "unknown",
        });
      case "not in the log":
        return change(state, item.name, { state: "miss", isTried: false, needsAnswer: false });
      case "place_above_head":
        return state;
    }
  }

  switch (says) {
    case "saved":
      return has("'saved' alone leaves the hold in place")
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
    case "different content":
      return breakIt(
        end(state, item, "ended", true),
        "an older edit goes away, and nobody proved or dropped it",
        Boolean(ambiguous) || collides(state.items, item),
      );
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

const reconnect = (has: Has, state: State): State => {
  const reload = state.items.some((item) => item.inSource);

  const next: State = {
    ...state,
    ...(reload && { tab: "closed", hasLooked: false }),
    wire: [],
    answers: [],
    items: state.items.map((item) => ({
      ...item,
      ...(item.inSource && { isHere: false }),
      ...(isRequest(item) &&
        (item.state === "sent" || item.state === "miss") && {
          state:
            item.state === "miss" && !has("a miss is good for one connection") ? "miss" : "sent",
          needsAnswer: true,
        }),
      isTried:
        item.isTried &&
        item.state !== "open" &&
        item.state !== "sent" &&
        !has("the page asks again on each connection"),
    })),
  };

  return breakIt(
    next,
    "an unanswered question is lost on reconnect",
    next.items.some((item) => item.state === "asked" && item.isTried),
  );
};

const found = (has: Has, item: Item): Item => {
  if (
    !isOlder(item) ||
    item.state === "server refusal" ||
    item.state === "prior unknown" ||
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
    if (item.isHere || item.state === "gone" || !isTaken) {
      return item;
    }

    if (hasRoom) {
      return found(has, item);
    }

    return isOlder(item) && has("an older edit that has no room holds too")
      ? { ...found(has, item), inSource: true }
      : item;
  });

  const mark = <T extends Message>(message: T): T => {
    const owner = items.find((item) => item.name === message.name);

    return message.what === "question" && owner && collides(items, owner)
      ? { ...message, ambiguous: true }
      : message;
  };

  return [
    {
      name: "the page looks at the closed tabs",
      next: compare(has, {
        ...state,
        items,
        wire: state.wire.map(mark),
        answers: state.answers.map(mark),
        tab: "found",
        hasLooked: true,
      }),
    },
  ];
};

const isWaiting = (item: Item): boolean =>
  item.isHere &&
  isRequest(item) &&
  (item.state === "open" ||
    item.state === "sent" ||
    item.state === "asked" ||
    item.state === "miss");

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
        ? state.items
            .filter(
              (one) =>
                one === item ||
                (!has("a drop names just one source record") &&
                  holds(one) &&
                  one.random === item.random),
            )
            .reduce((next, one) => end(next, one, "gone", one === item), spend(state, "forget"))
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
      (item.state === "open" ||
        item.state === "sent" ||
        item.state === "asked" ||
        item.state === "miss")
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
    installed: [],
    items,
    history: state.history + 1,
    log: state.log.slice(0, length),
    read: Math.min(state.read, length),
    skipped: Math.min(state.skipped, length),
    passedAt: state.passedAt !== null && state.passedAt <= length ? state.passedAt : null,
  });
};

const worldSteps = (has: Has, state: State, checked?: boolean): Steps => {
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
              ...{ read: log.length, skipped: log.length, installed: [] },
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
        next: store(spend(state, "copy"), item, checked),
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
  {
    name,
    kind,
    state = "open",
    run = 0,
    random = name,
    number = 1,
    digest = name,
    fromBytes = digest,
  }: Given,
  more: Partial<Item> = {},
): Item => ({
  ...{ name, kind, state, run, history: 1 },
  random,
  number,
  digest,
  fromBytes,
  inSource: false,
  needsAnswer: state === "sent",
  ...{ isHere: false, isTried: false, isEarly: false, wasFree: false },
  isSettled: state === "ended" || state === "prior unknown" || state === "server refusal",
  isOwed: state === "saved, and its entry is not there",
  ...more,
});

export const startOf = (config: Config): State => {
  const has: Has = (guard) => !config.without.has(guard);
  const own = config.own.map((given) => itemOf(given, { isHere: true, isEarly: true }));

  return {
    items: [
      ...config.tab.map((given) =>
        itemOf(given, { isEarly: true, ...(!config.isOurs && { isSettled: true }) }),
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
  ...serverSteps(state, config.conflict),
  ...hearSteps(has, state),
  ...personSteps(has, state),
  ...worldSteps(has, state, config.checkedTail),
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
      const isSaved = hasProof(state, item);

      return (
        !holds(item) ||
        (!isSaved &&
          !item.isSettled &&
          (item.inSource || item.state === "unknown" || item.isOwed || item.isTried))
      );
    }

    const isOver = item.state === "gone" || item.state === "ended";

    return (
      isOver ||
      item.state === "from before a restore" ||
      (isRequest(item) && state.items.some((one) => isOlder(one) && holds(one) && !one.isSettled))
    );
  });
