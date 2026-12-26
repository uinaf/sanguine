import { largestName } from "@sanguine.build/core/inside";
import { objectSize } from "./document.ts";
import { idLimit } from "./messages.ts";
import type { Author, Change, Edit, Field, Proposal, RunRequest, Value } from "./messages.ts";
import { atTop } from "./placing.ts";
import type { InputOp, Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";
import { anyPass } from "./passes.ts";

export { remove } from "./placing.ts";

/** What most fixed cases need to tell a story of several people and agents. */

export const ann: Author = { id: "ann" };
export const ben: Author = { id: "ben" };

export const bot = (run: number, personId = "ann", id = "bot"): Author => ({
  id,
  agent: { run, personId },
});

export const longest = (run: number): Author => bot(run, "y".repeat(idLimit), "x".repeat(idLimit));

export const whole = (value: number): Value => valueOf({ case: "whole", value });
export const textOf = (value: string): Value => valueOf({ case: "text", value });

export const make = (
  objectId: string,
  names: ReadonlyArray<string> = [],
  value = whole(0),
): Change => ({
  kind: {
    case: "create",
    value: {
      objectId,
      type: "t",
      ...atTop,
      fields: names.map((name): Field => ({ name, value })),
    },
  },
  seenUpTo: 0,
});

export const set = (objectId: string, name: string, value = whole(1)): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value } } },
  seenUpTo: 0,
});

/** An object of exactly this size. */
export const filled = (objectId: string, size: number): Change => {
  const names = ["a", "b", "c", "d"];
  const empty = names.map((name): Field => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type: "t", fields: empty });
  const share = Math.floor(left / names.length);

  const fields = names.map((name, at): Field => {
    const length = at === 0 ? left - 3 * share : share;

    return { name, value: textOf("x".repeat(length)) };
  });

  return {
    kind: { case: "create", value: { objectId, type: "t", ...atTop, fields } },
    seenUpTo: 0,
  };
};

/** Short names, all different. The first 128 have one byte, the others two. */
export const shortNames = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, code) => String.fromCodePoint(code));

export const stored: InputOp = { tag: "stored", headOff: 0 };
export const forget: InputOp = { tag: "dropped", headOff: 0, answer: "forget" };
export const tooLarge: InputOp = { tag: "dropped", headOff: 0, answer: "tooLarge" };
export const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };
export const ask: Op = { tag: "changes", after: "own", isLost: false };
export const askAll: Op = { tag: "changes", after: "zero", isLost: false };

export const decide = (...proposals: ReadonlyArray<Proposal>): InputOp => ({
  tag: "decide",
  proposals,
});

export const preview = (...proposals: ReadonlyArray<Proposal>): InputOp => ({
  tag: "preview",
  proposals,
});

export const endAccess = (personId: string, endsRuns = true): InputOp => ({
  tag: "endAccess",
  personId,
  endsRuns,
  by: "backend",
});

export const forgetClients = (savedAt: number): InputOp => ({ tag: "forgetClients", savedAt });

/** Each in a group of its own, and stored. */
export const each = (...proposals: ReadonlyArray<Proposal>): ReadonlyArray<Op> =>
  proposals.flatMap((one) => [decide(one), stored]);

export const together = (...proposals: ReadonlyArray<Proposal>): ReadonlyArray<Op> =>
  Array.from({ length: Math.ceil(proposals.length / 256) }, (_, at) => [
    decide(...proposals.slice(256 * at, 256 * (at + 1))),
    stored,
  ]).flat();

/** Edits of one client. The number of a run is the position of its start, so a story must count. */
export class Story {
  readonly #clientId: string;
  #number: number;

  constructor(clientId = "A", first = 1) {
    this.#clientId = clientId;
    this.#number = first;
  }

  #clientOf(number: number): string {
    return number < 512 ? this.#clientId : `${this.#clientId}${number >>> 9}`;
  }

  readonly edit = (author: Author, ...changes: ReadonlyArray<Change>): Proposal =>
    this.with(author, { changes });

  readonly with = ({ id, agent }: Author, edit: Partial<Edit>): Proposal => {
    const number = this.#number;
    this.#number += 1;
    const digest = new Uint8Array(32).with(30, (number >>> 8) & 255).with(31, number & 255);
    const run = agent?.run ?? 0;

    return {
      ...anyPass,
      sender: agent ? { id, agent: { personId: agent.personId } } : { id },
      oldestOpenEdit: 1,
      edit: {
        clientId: this.#clientOf(number),
        number,
        digest,
        changes: [],
        run,
        countsIn: "",
        ...largestName,
        ...edit,
      },
    };
  };

  readonly request = (
    author: Author,
    kind: RunRequest["kind"],
    edit: Partial<Edit> = {},
  ): Proposal => this.with(author, { request: { kind }, ...edit });

  readonly start = (author: Author, name = "Work", plannedObjects = 0): Proposal =>
    this.request(author, { case: "startRun", value: { name, plannedObjects } }, { run: 0 });

  readonly end = (author: Author, run: number, reason = 1): Proposal =>
    this.request(author, { case: "endRun", value: { run, reason } });

  readonly undo = (author: Author, run: number): Proposal =>
    this.request(author, { case: "undoRun", value: { run } });
}

/** Its edits start these runs from position 1 on, so the run of each author is its place. */
export const runsOf = (...authors: ReadonlyArray<Author>): ReadonlyArray<Op> => {
  const { start } = new Story("S");

  return together(...authors.map((author) => start(author)));
};
