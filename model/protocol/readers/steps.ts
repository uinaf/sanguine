import type { Step } from "../search.ts";
import type { Config, Connection, Guard, Message, Page, Slip, State, Told } from "./state.ts";

type Has = (guard: Guard) => boolean;

const withSlip = (state: State, slip: Slip, isSlip: boolean): State =>
  isSlip && !state.slips.includes(slip) ? { ...state, slips: [...state.slips, slip] } : state;

const cut = (state: State): State => ({ ...state, connection: null, down: [], up: [] });

export const waitingIn = ({ down }: State): number =>
  down.reduce((sum, message) => sum + (message.tag === "part" ? message.size : 0), 0);

/** What the process of the server holds, because the network takes no more. */
export const heldBySocket = ({ network }: Config, state: State): number =>
  Math.max(0, waitingIn(state) - network);

const toldAt = (head: number, position: number, isHeard: boolean): Told => {
  if (isHeard) {
    return "told";
  }

  return head >= position ? "due" : "not yet";
};

const connect = ({ savedAt, refusedAt }: Config, has: Has, state: State): State => {
  const { head, page } = state;
  const isBelieved = !has("a page goes on after its last whole entry") && page.parts > 0;

  return {
    ...state,
    connection: {
      entry: page.applied + (isBelieved ? 2 : 1),
      part: 1,
      sent: 0,
      confirmed: 0,
      saved: toldAt(head, savedAt, page.hasSaved),
      refused: toldAt(head, refusedAt, page.hasRefused),
    },
    page: { ...page, parts: 0, received: 0, said: 0 },
  };
};

const store = ({ savedAt, refusedAt }: Config, state: State): State => {
  const { connection, page } = state;
  const head = state.head + 1;

  return {
    ...state,
    head,
    connection: connection && {
      ...connection,
      saved: connection.saved === "told" ? "told" : toldAt(head, savedAt, page.hasSaved),
      refused: connection.refused === "told" ? "told" : toldAt(head, refusedAt, page.hasRefused),
    },
  };
};

const sendPart = (config: Config, has: Has, state: State, now: Connection): Array<Step<State>> => {
  const { entry, part, sent, confirmed, saved } = now;
  const parts = config.entries[entry - 1] ?? [];
  const size = parts[part - 1];
  const isLast = part === parts.length;
  const mayRead = state.mayRead || !has("the right to read is checked before each part");
  const isFull = sent - confirmed + (size ?? 0) > config.window;
  const isSocketFull = heldBySocket(config, state) + (size ?? 0) > config.window;

  if (
    size === undefined ||
    entry > state.head ||
    !mayRead ||
    (isFull && has("the server sends no more than the window")) ||
    (isSocketFull && has("a socket that is full gets nothing")) ||
    (saved === "due" && has("a saved edit is told before the next part"))
  ) {
    return [];
  }

  const next: State = {
    ...state,
    connection: {
      ...now,
      entry: isLast ? entry + 1 : entry,
      part: isLast ? 1 : part + 1,
      sent: sent + size,
    },
    down: [...state.down, { tag: "part", entry, part, size }],
  };

  return [
    {
      name: `the server sends part ${part} of entry ${entry}`,
      next: withSlip(
        withSlip(next, "a removed person gets a part of an entry", !state.mayRead),
        "a part goes out while `saved` waits",
        saved === "due",
      ),
    },
  ];
};

const tellSteps = (config: Config, has: Has, state: State, now: Connection): Array<Step<State>> => {
  const hasReason = now.entry > config.refusedAt || !state.mayRead;

  return [
    ...(now.saved === "due"
      ? [
          {
            name: "the server says `saved`",
            next: {
              ...state,
              connection: { ...now, saved: "told" as const },
              down: [...state.down, { tag: "saved" as const }],
            },
          },
        ]
      : []),
    ...(now.refused === "due" && (hasReason || !has("a refusal waits for the entries before it"))
      ? [
          {
            name: "the server says `refused`",
            next: {
              ...state,
              connection: { ...now, refused: "told" as const },
              down: [...state.down, { tag: "refused" as const }],
            },
          },
        ]
      : []),
  ];
};

const confirmSteps = ({ endsOnLie }: Config, state: State, now: Connection): Array<Step<State>> => {
  const [total, ...up] = state.up;

  if (total === undefined) {
    return [];
  }

  const isLie = total > now.sent && endsOnLie;

  return [
    {
      name: `the server hears that ${total} came`,
      next: isLie
        ? cut(state)
        : { ...state, up, connection: { ...now, confirmed: Math.max(now.confirmed, total) } },
    },
  ];
};

const readPart = (
  config: Config,
  state: State,
  { entry, part, size }: Extract<Message, { tag: "part" }>,
): State => {
  const { page } = state;
  const follows = entry === page.applied + 1 && part === page.parts + 1;
  const isWhole = part === config.entries[entry - 1]?.length;
  const received = page.received + size;
  const says = received - page.said >= config.confirmAfter;
  const isOwn = isWhole && entry === config.savedAt;

  const next: Page = {
    ...page,
    ...(follows ? { applied: isWhole ? entry : page.applied, parts: isWhole ? 0 : part } : null),
    received,
    said: says ? received : page.said,
    hasSaved: page.hasSaved || (follows && isOwn),
  };

  return withSlip(
    { ...state, page: next, up: says ? [...state.up, received] : state.up },
    "a page gets a part that does not follow",
    !follows,
  );
};

const readSteps = (config: Config, state: State): Array<Step<State>> => {
  const [message, ...down] = state.down;
  const { page, mayRead } = state;

  if (message === undefined) {
    return [];
  }

  const rest = { ...state, down };

  if (message.tag === "part") {
    return [
      {
        name: `the page reads part ${message.part} of entry ${message.entry}`,
        next: readPart(config, rest, message),
      },
    ];
  }

  return message.tag === "saved"
    ? [{ name: "the page reads `saved`", next: { ...rest, page: { ...page, hasSaved: true } } }]
    : [
        {
          name: "the page reads `refused`",
          next: withSlip(
            { ...rest, page: { ...page, hasRefused: true } },
            "a page hears `refused` before it has the reason",
            mayRead && page.applied < config.refusedAt,
          ),
        },
      ];
};

const faultSteps = (state: State, now: Connection): Array<Step<State>> => {
  const { left, up } = state;

  const lies = (total: number) => ({
    ...state,
    up: [...up, total],
    left: { ...left, lie: left.lie - 1 },
  });

  return [
    ...(left.drop > 0
      ? [
          {
            name: "the connection is lost",
            next: cut({ ...state, left: { ...left, drop: left.drop - 1 } }),
          },
        ]
      : []),
    ...(left.lie > 0
      ? [
          { name: "the page confirms what it did not read", next: lies(now.sent) },
          { name: "the page confirms more than there was", next: lies(now.sent + 1) },
        ]
      : []),
  ];
};

export const readerSteps = (config: Config, has: Has, state: State): Array<Step<State>> => {
  const { head, connection, left } = state;

  return [
    ...(head < config.entries.length
      ? [{ name: `entry ${head + 1} is stored`, next: store(config, state) }]
      : []),
    ...(left.removal > 0
      ? [
          {
            name: "the person is removed",
            next: { ...state, mayRead: false, left: { ...left, removal: left.removal - 1 } },
          },
        ]
      : []),
    ...(connection === null
      ? [{ name: "the page connects", next: connect(config, has, state) }]
      : [
          ...sendPart(config, has, state, connection),
          ...tellSteps(config, has, state, connection),
          ...confirmSteps(config, state, connection),
          ...readSteps(config, state),
          ...faultSteps(state, connection),
        ]),
  ];
};
