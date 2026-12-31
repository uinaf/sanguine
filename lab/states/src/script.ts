import {
  type AnswerOutcome,
  type ClientMessageKind,
  encodeServerMessage,
  type Entry,
  LaterReason,
  type Question,
  ReconnectReason,
  RefusalReason,
  type Rights,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import {
  bytesOf,
  created,
  deleted,
  ended,
  entry,
  fieldSet,
  goneLine,
  line as undoneLine,
  object,
  pointSet,
  started,
  undone,
} from "../../../packages/core/test/words.ts";

export type Line = {
  readonly tell: (kind: ServerMessageKind) => void;
  /** Says it now, and again until the connection ends. */
  readonly repeat: (kind: ServerMessageKind) => void;
  readonly close: () => void;
  /** Does it once the page shows the canvas. */
  readonly whenShown: (act: () => void) => void;
};

/** What the server does with one message, on the connection with this number. The first is 1. */
export type Script = (message: ClientMessageKind, line: Line, connection: number) => void;

/** Whether the server takes the connection with this number at all. */
export type Door = (connection: number) => boolean;

export type Server = {
  readonly door?: Door;
  readonly script: Script;
  /** What it says about its agent. Without it, it has none. */
  readonly agent?: { readonly isWorking: boolean };
};

export function encode(kind: ServerMessageKind): Uint8Array {
  const message = encodeServerMessage({ kind });

  if (!message.ok) {
    throw new Error(`the schema refuses this message of the script: ${message.refusal.field}`);
  }

  return message.bytes;
}

const px = 64;
const titles = ["Choose the date", "Find a stage", "Borrow the tents"];

const cards = titles.map((title, index) =>
  bytesOf(
    entry(`S${index + 1}/s`, "you", [
      created(
        `card-${index + 1}`,
        {
          height: 80 * px,
          title,
          week: 10,
          width: 194 * px,
        },
        "task",
        { x: 210 * px * (titles.length - 1 - index) },
      ),
    ]),
  ),
);

export const run = cards.length + 1;
export const planner = `Planner ${run}/you`;

/** The planner has moved two of the three cards that it wanted to move. */
export const openRun = [
  ...cards,
  bytesOf(started("P1/p", planner, "Move every task one week later", 3)),
  bytesOf(
    entry("P2/p", planner, [
      fieldSet("card-1", "week", 11, 10, "you"),
      fieldSet("card-2", "week", 11, 10, "you"),
    ]),
  ),
];

const olderRun = [
  ...openRun.slice(0, run),
  bytesOf(entry("P2/p", planner, [fieldSet("card-1", "week", 11, 10, "you")])),
];

const stranger = bytesOf(entry("S4/s", "you", [created("stranger", { title: "No week" }, "task")]));

const welcome = (
  position: number,
  clientId = "",
  historyId = "history",
  unreadUpTo = 0,
): ServerMessageKind => ({
  case: "welcome",
  value: { you: { id: "you" }, clientId: clientId || "page", historyId, position, unreadUpTo },
});

const answer = (editNumber: number, outcome: AnswerOutcome): ServerMessageKind => ({
  case: "answer",
  value: { clientId: "page", editNumber, outcome },
});

const notInLog = ({ editNumber, random }: Question, upTo: number): ServerMessageKind => ({
  case: "found",
  value: { editNumber, random, outcome: { case: "notInLog", value: { upTo } } },
});

const noRights = {
  ...{ canView: false, canComment: false, canSuggest: false, canEdit: false },
  ...{ canApprove: false, canExport: false, canAdmin: false },
};

const refuse = (editNumber: number, reason: RefusalReason): ServerMessageKind =>
  answer(editNumber, { case: "refused", value: { reason } });

const holds =
  (script: Script): Script =>
  (message, line, connection) => {
    if (message.case === "hold" && !message.value.over) {
      line.tell({ case: "holdGranted", value: { grab: message.value.grab, lifeMs: 4000 } });
    }

    script(message, line, connection);
  };

type OnEdit = (editNumber: number, line: Line) => void;

const serves =
  (log: ReadonlyArray<Uint8Array>, onEdit: OnEdit = () => {}, rights?: Rights): Script =>
  (message, line) => {
    if (message.case === "hello") {
      line.tell(welcome(log.length, message.value.clientId));

      if (rights !== undefined) {
        line.tell({ case: "rights", value: rights });
      }

      if (log.length > 0 && message.value.position === 0) {
        line.tell({ case: "entries", value: { after: 0, entries: [...log] } });
      }
    } else if (message.case === "ping") {
      line.tell({ case: "pong", value: {} });
    } else if (message.case === "question") {
      line.tell(notInLog(message.value, log.length));
    } else if (message.case === "edit") {
      onEdit(message.value.number, line);
    }
  };

const turnsAway =
  (reason: RefusalReason): Script =>
  (message, line) => {
    if (message.case === "hello") {
      line.tell({ case: "reconnect", value: { reason } });
    }
  };

const thenLoses = (next: Script, log: ReadonlyArray<Uint8Array> = cards): Script => {
  const first = serves(log);

  return (message, line, connection) => {
    if (connection > 1) {
      next(message, line, connection);

      return;
    }

    first(message, line, connection);

    if (message.case === "hello") {
      line.whenShown(line.close);
    }
  };
};

const onlyShows = serves(cards, undefined, { ...noRights, canView: true });

const slow: Script = (message, line) => {
  if (message.case === "hello") {
    line.tell(welcome(cards.length + 1));
  } else if (message.case === "ping") {
    line.tell({ case: "pong", value: {} });
  }
};

const readOnly =
  (unreadUpTo: number): Script =>
  (message, line, connection) => {
    if (message.case === "hello") {
      line.tell(welcome(cards.length, message.value.clientId, "history", unreadUpTo));

      if (message.value.position === 0) {
        line.tell({ case: "entries", value: { after: 0, entries: [...cards] } });
      }
    } else if (message.case === "edit") {
      const { number: editNumber } = message.value;

      line.repeat({ case: "later", value: { editNumber, reason: LaterReason.readOnly } });
    } else {
      serves(cards)(message, line, connection);
    }
  };

const savesLater = (reason: LaterReason): Server => ({
  script: serves(cards, (editNumber, line) => {
    line.repeat({ case: "later", value: { editNumber, reason } });
  }),
});

export const servers = {
  never: { door: () => false, script: () => {} },
  onlyShows: { script: onlyShows },
  slow: { script: slow },
  empty: { script: serves([]) },
  cards: { script: serves(cards) },
  checking: {
    script: (message, line, connection) => {
      if (message.case !== "question") {
        serves(cards)(message, line, connection);
      }
    },
  },
  firstCard: { script: serves(cards.slice(0, 1)) },
  stopsAfterEdit: {
    agent: { isWorking: false },
    script: (message, line, connection) => {
      const send =
        connection === 1
          ? serves(cards, () => {
              line.tell({ case: "entries", value: { after: cards.length, entries: [stranger] } });
            })
          : serves([...cards, stranger]);

      send(message, line, connection);
    },
  },
  holds: { script: holds(serves(cards)) },
  stranger: { script: serves([...cards, stranger]) },
  full: { script: turnsAway(ReconnectReason.full) },
  newer: { script: turnsAway(ReconnectReason.pageTooOld) },
  leaves: { door: (connection) => connection === 1, script: thenLoses(() => {}) },
  thenFull: { script: thenLoses(turnsAway(ReconnectReason.full)) },
  thenNewer: { script: thenLoses(turnsAway(ReconnectReason.pageTooOld)) },
  thenSlow: { script: thenLoses(slow) },
  traps: {
    script: serves(cards, (number, line) => {
      line.tell(refuse(number, RefusalReason.trapped));
    }),
  },
  owes: savesLater(LaterReason.tooFast),
  quiet: savesLater(LaterReason.quiet),
  readOnly: { script: readOnly(cards.length) },
  older: { script: readOnly(cards.length + 2) },
  noSpace: savesLater(LaterReason.storageFull),
  noSnapshot: savesLater(LaterReason.needsSnapshot),
  /** Its connection ends, and the canvas comes back from an older copy. */
  restored: {
    door: (connection) => connection !== 2,
    script: thenLoses((message, line) => {
      if (message.case === "hello") {
        line.tell(welcome(olderRun.length, "new", "restored"));
        line.tell({ case: "entries", value: { after: 0, entries: [...olderRun] } });
      } else if (message.case === "question") {
        line.tell(notInLog(message.value, olderRun.length));
      }
    }, openRun),
  },
  /** With the first change of the page comes one of Ben, who puts the first card behind the others. */
  moves: {
    script: serves(cards, (number, line) => {
      if (number === 1) {
        const moved = entry("B1/b", "Ben", [
          pointSet("card-3", 630 * px, 0, { x: 0, y: 0 }, "you"),
        ]);

        line.tell({ case: "entries", value: { after: cards.length, entries: [bytesOf(moved)] } });
      }
    }),
  },
  forgets: {
    script: serves(cards, (number, line) => {
      if (number === 1) {
        line.tell(answer(number, { case: "cannotTell", value: {} }));
      }
    }),
  },
  agent: { script: serves(cards), agent: { isWorking: false } },
  agentAtWork: { script: serves(openRun), agent: { isWorking: true } },
  run: { script: serves(openRun) },
  agentThenLoses: {
    door: (connection) => connection === 1,
    script: thenLoses(() => {}),
    agent: { isWorking: false },
  },
  runThenLoses: { door: (connection) => connection === 1, script: thenLoses(() => {}, openRun) },
} satisfies Record<string, Server>;

/** It refuses the first edit of a page, and is silent after that. */
export const refuses = (reason: RefusalReason, log: ReadonlyArray<Uint8Array> = cards): Server => ({
  script: serves(log, (number, line) => {
    if (number === 1) {
      line.tell(refuse(number, reason));
    }
  }),
});

/** The page has the run first, and hears these entries a moment later. */
export const thenHears = (...news: ReadonlyArray<Entry>): Server => {
  const first = serves(openRun);

  return {
    script: (message, line, connection) => {
      first(message, line, connection);

      if (message.case === "hello" && message.value.position === 0) {
        line.whenShown(() => {
          line.tell({
            case: "entries",
            value: { after: openRun.length, entries: news.map(bytesOf) },
          });
        });
      }
    },
  };
};

export const ends = (by: string, reason: "finished" | "stopped" | "failed"): Entry =>
  ended("E1/e", by, run, reason);

export const finishedRun = [...openRun, bytesOf(ends(planner, "finished"))];

export const bensWeek = entry("B1/b", "Ben", [fieldSet("card-2", "week", 20, 11, planner)]);

export const bensRemoval = entry("B2/b", "Ben", [
  deleted(
    object(
      "card-1",
      {
        ...{ height: [80 * px, "you"], title: ["Choose the date", "you"], week: [11, planner] },
        width: [194 * px, "you"],
      },
      "task",
      "you",
      { x: 420 * px },
    ),
  ),
]);

const back = undoneLine("card-1", { week: [10, "you"] });

export const undoneBy = (who: string): Entry =>
  undone("E1/e", who, run, back, undoneLine("card-2", { week: [10, "you"] }));

export const undoneInPart = undone(
  "E1/e",
  "you",
  run,
  goneLine("card-1"),
  undoneLine("card-2", {}, { week: "Ben" }),
);
