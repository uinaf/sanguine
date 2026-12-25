import {
  type ClientMessageKind,
  encodeServerMessage,
  LaterReason,
  ReconnectReason,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { bytesOf, created, entry } from "../../../packages/core/test/words.ts";

export type Line = {
  readonly tell: (kind: ServerMessageKind) => void;
  /** Says it now, and again until the connection ends. */
  readonly repeat: (kind: ServerMessageKind) => void;
  readonly close: () => void;
};

/** What the server does with one message, on the connection with this number. The first is 1. */
export type Script = (message: ClientMessageKind, line: Line, connection: number) => void;

/** Whether the server takes the connection with this number at all. */
export type Door = (connection: number) => boolean;

export type Server = { readonly door?: Door; readonly script: Script };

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
        { height: 80 * px, title, week: 10, width: 194 * px, x: 210 * px * index, y: 0 },
        "task",
      ),
    ]),
  ),
);

const stranger = bytesOf(entry("S4/s", "you", [created("stranger", { title: "No week" }, "task")]));

const welcome = (position: number): ServerMessageKind => ({
  case: "welcome",
  value: { you: { id: "you" }, clientId: "page", historyId: "history", position },
});

const refuse = (editNumber: number, reason: RefusalReason): ServerMessageKind => ({
  case: "answer",
  value: {
    ...{ clientId: "page", editNumber },
    outcome: { case: "refused", value: { reason } },
  },
});

const noRights = {
  ...{ canView: false, canComment: false, canSuggest: false, canEdit: false },
  ...{ canApprove: false, canExport: false, canAdmin: false },
};

type OnEdit = (editNumber: number, line: Line) => void;

const serves =
  (log: ReadonlyArray<Uint8Array>, onEdit: OnEdit = () => {}): Script =>
  (message, line) => {
    if (message.case === "hello") {
      line.tell(welcome(log.length));

      if (log.length > 0 && message.value.position === 0) {
        line.tell({ case: "entries", value: { after: 0, entries: [...log] } });
      }
    } else if (message.case === "ping") {
      line.tell({ case: "pong", value: {} });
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

const thenLoses = (next: Script): Script => {
  const first = serves(cards);

  return (message, line, connection) => {
    if (connection > 1) {
      next(message, line, connection);

      return;
    }

    first(message, line, connection);

    if (message.case === "hello") {
      setTimeout(line.close, 300);
    }
  };
};

const onlyShows: Script = (message, line) => {
  serves(cards)(message, line, 1);

  if (message.case === "hello") {
    line.tell({ case: "rights", value: { ...noRights, canView: true } });
  }
};

const slow: Script = (message, line) => {
  if (message.case === "hello") {
    line.tell(welcome(cards.length + 1));
  } else if (message.case === "ping") {
    line.tell({ case: "pong", value: {} });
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
  readOnly: savesLater(LaterReason.readOnly),
} satisfies Record<string, Server>;
