import {
  type Answer,
  type Found,
  type Held,
  type HoldGranted,
  type LaterReason,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import {
  holdObjects,
  leastMessageBytes,
  markEach,
  openEdits,
  roundNeedsBytes,
  stopPlaces,
  silenceMs,
  leastWindowBytes,
  usualWindows,
  type Windows,
} from "./budget.ts";
import { type Clock, later } from "./clock.ts";
import { encode, type Pieces, type Place } from "./sending.ts";

type Mark = { token: Uint8Array; sent: number; answers: number };

/** What one connection still gets, and how much of it may be on its way (W1 to W6). */
export type Reader = {
  /** The first message, and then the log. */
  readonly begin: (welcome: ServerMessageKind, rights?: () => ServerMessageKind) => void;
  /** Sends what fits. The log can be longer than it was. */
  readonly more: () => void;
  /** Goes out ahead of the entries that wait. */
  readonly answer: (value: Answer) => void;
  /** Goes out when the reader was sent every entry up to this position. */
  readonly answerAfter: (position: number, value: Answer, held?: () => ReadonlyArray<Held>) => void;
  /** Waits for space. A page that reads nothing misses some, and hears again when it renews. */
  readonly granted: (value: HoldGranted) => void;
  /** The answer to a question. It goes out at once, and gives the place back like any answer. */
  readonly found: (value: Found) => void;
  readonly pong: () => void;
  /** Waits for space. A newer one of the same kind takes its place. */
  readonly note: (kind: "rights" | "passWanted", make: () => ServerMessageKind) => void;
  /** Goes out at once. The room says it every few seconds, and only while edits wait. */
  readonly later: (editNumber: number, reason: LaterReason) => void;
  /**
   * Asks if the reader takes a round of drags, so if it has every entry and space for all of it. When
   * something of a round passed it by, it first hears that all drags are over.
   */
  readonly openRound: () => (message: Uint8Array) => void;
  /** False while too many answers are not confirmed. */
  readonly takesEdit: () => boolean;
  /** A stop has places of its own above those of the other edits. */
  readonly takesStop: () => boolean;
  /** An edit was taken, and its answer will come. */
  readonly expectAnswer: () => void;
  /** An edit that was taken gets no answer after all. */
  readonly expectNoAnswer: () => void;
  /** False when this mark is not on its way to this connection. */
  readonly confirm: (token: Uint8Array) => boolean;
  readonly isBehind: () => boolean;
  readonly close: () => void;
};

type Way = {
  readonly pieces: Pieces;
  readonly clock: Clock;
  readonly newMark: () => Uint8Array;
  readonly windows: Windows;
  readonly write: (message: Uint8Array) => void;
  readonly answered?: (number: number) => void;
  readonly isSilent: () => void;
  readonly borrow: () => (() => void) | undefined;
  readonly mayShow: () => boolean;
};

const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);

/** Refuses numbers with which a reader would never get everything. */
export function windowsOf(chosen: Partial<Windows> = {}): Windows {
  const windows = { ...usualWindows, ...chosen };
  const { bytes, openingBytes, openingPlaces } = windows;

  if (!(bytes >= leastWindowBytes && openingBytes >= bytes && openingPlaces >= 0)) {
    throw new RangeError(
      `a window needs ${leastWindowBytes} bytes or more, a page that opens no less than the others, and the places cannot be negative: ${JSON.stringify(windows)}`,
    );
  }

  return windows;
}

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

export function openReader(
  after: number,
  { pieces, clock, newMark, windows, write, isSilent, borrow, mayShow, answered }: Way,
): Reader {
  const refused: Array<{ after: number; value: Answer; held: () => ReadonlyArray<Held> }> = [];
  const saved: Array<Answer> = [];
  const grants = new Map<number, HoldGranted>();
  const notes = new Map<string, () => ServerMessageKind>();
  const findings: Array<Found> = [];
  let first: ServerMessageKind | undefined;
  let marks: ReadonlyArray<Mark> = [];
  let place: Place = { position: after, offset: 0 };
  let isOpen = true;
  let hasPing = false;
  let hasMissedDrags = false;
  let [sent, confirmed, sentAtMark] = [0, 0, 0];
  let [edits, answers, answersAtMark, confirmedAnswers] = [0, 0, 0, 0];
  let stopWaiting: (() => void) | undefined;

  let needed = 0;
  let isOpening = true;
  let giveBack: (() => void) | undefined;

  const has = (bytes: number): boolean =>
    sent - confirmed + bytes <= (giveBack === undefined ? windows.bytes : windows.openingBytes);

  function widen(): void {
    isOpening &&= isOpen && !pieces.isEnd(place);

    if (isOpening) {
      giveBack ??= borrow();
    } else if (!isOpen || sent - confirmed <= windows.bytes) {
      giveBack?.();
      giveBack = undefined;
    }
  }

  function waitAgain(): void {
    stopWaiting?.();
    stopWaiting = marks.length > 0 ? later(clock, silenceMs, isSilent) : undefined;
  }

  function put(message: Uint8Array): void {
    sent += costOf(message);
    write(message);
  }

  function post(message: Uint8Array): void {
    if (!isOpen) {
      return;
    }

    put(message);

    const isMarkDue =
      sent - sentAtMark >= markEach.bytes || answers - answersAtMark >= markEach.answers;

    if (!isMarkDue || !isOpen) {
      return;
    }

    const token = newMark();

    const mark = encode({ case: "mark", value: { bytes: token } });

    [sentAtMark, answersAtMark] = [sent + costOf(mark), answers];
    marks = [...marks, { token, sent: sentAtMark, answers }];

    if (marks.length === 1) {
      waitAgain();
    }

    put(mark);
  }

  function postAnswer(value: Answer, captured?: () => ReadonlyArray<Held>): void {
    const held = captured?.() ?? [];
    const { clientId, editNumber, outcome } = value;
    const isHeld = outcome.case === "refused" && outcome.value.reason === RefusalReason.held;

    answers += 1;
    answered?.(editNumber);
    post(
      encode(
        isHeld && held.length > 0
          ? { case: "refusedHeld", value: { clientId, editNumber, held: [...held] } }
          : { case: "answer", value },
      ),
    );
  }

  const takesRound = (): boolean => isOpen && has(roundNeedsBytes) && pieces.isEnd(place);

  const nextRefused = () =>
    refused[0] !== undefined && refused[0].after <= place.position && mayShow()
      ? refused.shift()
      : undefined;

  function tellSaved(): void {
    while (saved[0] !== undefined && mayShow()) {
      postAnswer(saved[0]);
      saved.shift();
    }
  }

  function tellFound(): void {
    while (findings[0] !== undefined && first === undefined && mayShow()) {
      answers += 1;
      answered?.(findings[0].editNumber);
      post(encode({ case: "found", value: findings[0] }));
      findings.shift();
    }
  }

  function more(): void {
    widen();

    if (first !== undefined && isOpen && mayShow()) {
      post(encode(first));
      first = undefined;
    }

    if (first !== undefined) {
      return;
    }

    tellFound();

    while (isOpen) {
      for (let next = nextRefused(); next !== undefined; next = nextRefused()) {
        postAnswer(next.value, next.held);
      }

      if (hasPing && has(leastMessageBytes)) {
        hasPing = false;
        post(encode({ case: "pong", value: {} }));
      }

      for (const [kind, make] of notes) {
        if (isOpen && has(leastMessageBytes)) {
          notes.delete(kind);
          post(encode(make()));
        }
      }

      for (const [grab, value] of has(leastMessageBytes) ? grants : []) {
        if (has(leastMessageBytes) && mayShow()) {
          grants.delete(grab);
          post(encode({ case: "holdGranted", value }));
        }
      }

      const piece = has(needed) ? pieces.at(place) : undefined;

      needed = piece === undefined ? needed : costOf(piece.bytes);

      if (piece === undefined || !has(needed) || !mayShow()) {
        break;
      }

      place = piece.next;
      needed = 0;
      post(piece.bytes);
    }

    tellSaved();
    widen();

    if (hasMissedDrags && takesRound() && mayShow()) {
      hasMissedDrags = false;
      post(encode({ case: "dragsOver", value: {} }));
    }
  }

  return {
    begin: (welcome, rights) => {
      first = welcome;

      if (rights !== undefined) {
        notes.set("rights", rights);
      }

      more();
    },
    more,
    answer: (value) => {
      saved.push(value);
      tellSaved();
    },
    granted: (value) => {
      if (grants.has(value.grab) || grants.size < holdObjects) {
        grants.set(value.grab, value);
      }

      more();
    },
    answerAfter: (position, value, held = () => []) => {
      refused.push({ after: position, value, held });
    },
    note: (kind, make) => {
      notes.set(kind, make);
      more();
    },
    found: (value) => {
      findings.push(value);
      tellFound();
    },
    pong: () => {
      hasPing = true;
      more();
    },
    later: (editNumber, reason) => {
      post(encode({ case: "later", value: { editNumber, reason } }));
    },
    openRound: () => {
      const takesAll = !hasMissedDrags && takesRound();

      return (message) => {
        if (takesAll && mayShow()) {
          post(message);
        } else {
          hasMissedDrags = true;
        }
      };
    },
    takesEdit: () => isOpen && edits < openEdits,
    takesStop: () => isOpen && edits < openEdits + stopPlaces,
    expectAnswer: () => {
      edits += 1;
    },
    expectNoAnswer: () => {
      edits -= 1;
    },
    confirm: (token) => {
      const index = marks.findIndex((mark) => isSame(mark.token, token));
      const mark = marks[index];

      if (mark === undefined) {
        return false;
      }

      edits -= mark.answers - confirmedAnswers;
      confirmedAnswers = mark.answers;
      confirmed = mark.sent;
      marks = marks.slice(index + 1);
      waitAgain();
      more();

      return true;
    },
    isBehind: () => !pieces.isEnd(place),
    close: () => {
      isOpen = false;
      widen();
      stopWaiting?.();
      pieces.tidy();
    },
  };
}
