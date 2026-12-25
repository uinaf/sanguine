import type { Answer, ServerMessageKind } from "@sanguine.build/proto/v1";

import { dragBytes, leastMessageBytes, markEach, openEdits, silenceMs, windowBytes } from "./budget.ts";
import { type Clock, later } from "./clock.ts";
import { encode, type Pieces, type Place } from "./sending.ts";

type Mark = { token: Uint8Array<ArrayBuffer>; sent: number; answers: number };

/** What one connection still gets, and how much of it may be on its way (W1 to W6). */
export type Reader = {
  /** The first message, and then the log. */
  readonly begin: (welcome: ServerMessageKind) => void;
  /** Sends what fits. The log can be longer than it was. */
  readonly more: () => void;
  /** Goes out at once, ahead of the entries that wait. */
  readonly answer: (value: Answer) => void;
  /** Goes out when the reader was sent every entry up to this position. */
  readonly answerAfter: (position: number, value: Answer) => void;
  readonly pong: () => void;
  /**
   * Asks if the reader takes a round of drags, so if it has every entry and space for all of it. When
   * something of a round passed it by, it first hears that all drags are over.
   */
  readonly openRound: () => (message: Uint8Array) => void;
  /** False while too many answers are not confirmed. */
  readonly takesEdit: () => boolean;
  /** An edit was taken, and its answer will come. */
  readonly expectAnswer: () => void;
  /** False when this mark is not on its way to this connection. */
  readonly confirm: (token: Uint8Array) => boolean;
  readonly isBehind: () => boolean;
  readonly close: () => void;
};

type Way = {
  readonly pieces: Pieces;
  readonly clock: Clock;
  readonly write: (message: Uint8Array) => void;
  readonly isSilent: () => void;
};

const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);

/** The drags of one client, the marks between them, and the word that older drags are over. */
const roundBytes = dragBytes + 4 * leastMessageBytes;

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

export function openReader(after: number, { pieces, clock, write, isSilent }: Way): Reader {
  const refused: Array<{ after: number; value: Answer }> = [];
  let marks: ReadonlyArray<Mark> = [];
  let place: Place = { position: after, offset: 0 };
  let isOpen = true;
  let hasPing = false;
  let hasMissedDrags = false;
  let [sent, confirmed, sentAtMark] = [0, 0, 0];
  let [edits, answers, answersAtMark, confirmedAnswers] = [0, 0, 0, 0];
  let stopWaiting: (() => void) | undefined;

  const has = (bytes: number): boolean => sent - confirmed + bytes <= windowBytes;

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

    const token = crypto.getRandomValues(new Uint8Array(8));

    put(encode({ case: "mark", value: { bytes: token } }));
    [sentAtMark, answersAtMark] = [sent, answers];
    marks = [...marks, { token, sent, answers }];

    if (stopWaiting === undefined && isOpen) {
      waitAgain();
    }
  }

  function postAnswer(value: Answer): void {
    answers += 1;
    post(encode({ case: "answer", value }));
  }

  const takesRound = (): boolean => isOpen && has(roundBytes) && pieces.at(place) === undefined;

  function more(): void {
    while (isOpen) {
      while (refused[0] !== undefined && refused[0].after <= place.position) {
        postAnswer(refused[0].value);
        refused.shift();
      }

      if (hasPing && has(leastMessageBytes)) {
        hasPing = false;
        post(encode({ case: "pong", value: {} }));
      }

      const piece = pieces.at(place);

      if (piece === undefined || !has(costOf(piece.bytes))) {
        break;
      }

      place = piece.next;
      post(piece.bytes);
    }

    if (hasMissedDrags && takesRound()) {
      hasMissedDrags = false;
      post(encode({ case: "dragsOver", value: {} }));
    }
  }

  return {
    begin: (welcome) => {
      post(encode(welcome));
      more();
    },
    more,
    answer: postAnswer,
    answerAfter: (position, value) => {
      refused.push({ after: position, value });
    },
    pong: () => {
      hasPing = true;
      more();
    },
    openRound: () => {
      const takesAll = !hasMissedDrags && takesRound();

      return (message) => {
        if (takesAll) {
          post(message);
        } else {
          hasMissedDrags = true;
        }
      };
    },
    takesEdit: () => isOpen && edits < openEdits,
    expectAnswer: () => {
      edits += 1;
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
    isBehind: () => pieces.at(place) !== undefined,
    close: () => {
      isOpen = false;
      stopWaiting?.();
      pieces.tidy();
    },
  };
}
