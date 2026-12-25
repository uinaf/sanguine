import type { Answer, ServerMessageKind } from "@sanguine.build/proto/v1";

import { leastMessageBytes, markEach, openEdits, silenceMs, windowBytes } from "./budget.ts";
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
  /** Drops the drag when the reader has no space for it, and later says that all drags are over. */
  readonly drag: (message: Uint8Array) => void;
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
  /** Throws nothing. A connection that broke calls `close`. */
  readonly write: (message: Uint8Array) => void;
  /** No mark came back for a while. */
  readonly isSilent: () => void;
};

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

  const costOf = ({ length }: Uint8Array): number => Math.max(length, leastMessageBytes);
  const has = (bytes: number, most = windowBytes): boolean => sent - confirmed + bytes <= most;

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

  function postIfFits(kind: ServerMessageKind, most?: number): boolean {
    const message = encode(kind);
    const fits = has(costOf(message), most);

    if (fits) {
      post(message);
    }

    return fits;
  }

  function more(): void {
    while (isOpen) {
      while (refused[0] !== undefined && refused[0].after <= place.position) {
        postAnswer(refused[0].value);
        refused.shift();
      }

      hasPing = hasPing && !postIfFits({ case: "pong", value: {} });

      const piece = pieces.at(place);

      if (piece === undefined || !has(costOf(piece.bytes))) {
        break;
      }

      place = piece.next;
      post(piece.bytes);
    }

    if (isOpen && hasMissedDrags && pieces.at(place) === undefined) {
      hasMissedDrags = !postIfFits({ case: "dragsOver", value: {} }, windowBytes / 2);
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
    drag: (message) => {
      if (
        hasMissedDrags ||
        pieces.at(place) !== undefined ||
        !has(costOf(message), windowBytes / 2)
      ) {
        hasMissedDrags = true;
      } else {
        post(message);
      }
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
