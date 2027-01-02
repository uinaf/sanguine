import type { EditId, Journal, Owner } from "@sanguine.build/journal";
import { type AccessEnded, decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";

import { accessLookup, openingAnswerMs } from "./budget.ts";
import { type Clock, later } from "./clock.ts";
import { pauseAfter } from "./commit.ts";
import { explainFormat, format } from "./format.ts";
import { Broken } from "./sending.ts";

/** For each person, the position of the last entry that ended their passes. */
export type Ends = Map<string, number>;

/** The caller owns this id and reuses it until it hears stored. */
export type EndAccess = Pick<AccessEnded, "personId" | "endsRuns" | "by" | "requestId">;

export type EndResult =
  | { readonly tag: "stored"; readonly position: number; readonly history: string }
  | { readonly tag: "not_yet" | "out_here_only" };

export function checkedEnd({ personId, endsRuns, by, requestId }: EndAccess): EndAccess {
  if (
    !ArrayBuffer.isView(requestId) ||
    Object.prototype.toString.call(requestId) !== "[object Uint8Array]" ||
    ![true, false].includes(endsRuns)
  ) {
    throw new RangeError("an end of access needs request bytes and whether runs end");
  }

  const value = { personId, endsRuns, by, requestId: new Uint8Array(requestId) };

  const encoded = encodeEntry({
    format,
    savedAt: 1,
    writers: [],
    kind: { case: "accessEnded", value },
  });

  if (!encoded.ok) {
    throw new RangeError(
      "an end of access needs a person, a 16-byte request id and whether runs end",
    );
  }

  return value;
}

export function sameEnd(one: EndAccess, other: EndAccess): boolean {
  return (
    one.personId === other.personId &&
    one.endsRuns === other.endsRuns &&
    one.by === other.by &&
    one.requestId.join() === other.requestId.join()
  );
}

/** An index of retained entries, never part of a snapshot. */
export type Requests = Map<string, { position: number; request: EndAccess }>;

export class RequestConflict extends Error {
  override readonly name = "RequestConflict";
}

/** Each caller owns its deadline: one for opening a page, or one per attempt in the room. */
export async function retryLookup<T>(
  clock: Clock,
  stopped: AbortSignal,
  work: () => Promise<T>,
  stale: (answer: T) => boolean,
  failed: (cause: unknown) => void = () => {},
  tries = accessLookup.tries,
): Promise<T> {
  let cause: unknown;

  for (let attempt = 1; attempt <= tries; attempt += 1) {
    stopped.throwIfAborted();

    try {
      const answer = await work();

      if (!stale(answer)) {
        return answer;
      }

      cause = new Error("the journal answered from behind the room");
    } catch (error) {
      if (stopped.aborted && error === stopped.reason) {
        throw error;
      }

      cause = error;
    }

    failed(cause);

    if (attempt < tries) {
      await pauseAfter(Math.min(attempt, accessLookup.longestPause), clock, stopped);
    }
  }

  throw new Broken("could not check the retained log", { cause });
}

/** J12: try a late, missing or older answer again. A different fence is final. */
export function accessReader(
  journal: Journal,
  owner: Owner,
  clock: Clock,
  stopped: AbortSignal,
  lost: (reason: "restored" | "other_fence") => void,
) {
  const place = { ...owner, log: "" };

  async function timed<T>(ms: number, work: () => Promise<T>): Promise<T> {
    const late = Promise.withResolvers<never>();
    const cancel = () => late.reject(stopped.reason);

    const stop = later(clock, ms, () => {
      late.reject(new Error("the access lookup timed out"));
    });

    stopped.addEventListener("abort", cancel, { once: true });

    try {
      return await Promise.race([late.promise, work()]);
    } finally {
      stopped.removeEventListener("abort", cancel);
      stop();
    }
  }

  return {
    find: async (
      head: number,
      edits: ReadonlyArray<EditId>,
      { ms = openingAnswerMs, tries = accessLookup.tries } = {},
    ) => {
      const found = await retryLookup(
        clock,
        stopped,
        () => timed(ms, () => journal.find(place, edits)),
        (answer) => answer.tag === "found" && answer.head < head,
        undefined,
        tries,
      );

      if (found.tag !== "found") {
        lost(found.tag);
        stopped.throwIfAborted();
        throw new Broken(`the access lookup lost its claim: ${found.tag}`);
      }

      return found;
    },
    read: async (head: number, after: number) => {
      const page = await retryLookup(
        clock,
        stopped,
        () => timed(openingAnswerMs, () => journal.read(place, after)),
        (answer) => answer.tag === "entries" && answer.head < head,
      );

      if (page.tag === "other_fence" || page.tag === "restored") {
        lost(page.tag);
      }

      return page;
    },
  };
}

/** Replay covers the tail. Fill the retained prefix once, yielding between pages outside S9. */
export function requestIndex(
  requests: Requests,
  before: number,
  reader: ReturnType<typeof accessReader>,
  nextTurn: () => Promise<void>,
  stopped: AbortSignal,
) {
  let through = 0;
  let reading: Promise<void> | undefined;

  async function fill(head: number): Promise<void> {
    const { start } = await reader.find(head, []);
    through = Math.max(through, start - 1);

    while (through < before) {
      stopped.throwIfAborted();
      const page = await reader.read(head, through);
      stopped.throwIfAborted();

      if (page.tag === "starts_at" && page.position > through + 1) {
        through = page.position - 1;
        continue;
      }

      if (page.tag !== "entries" || page.entries.length === 0) {
        throw new Broken(`cannot index earlier ends of access: ${page.tag}`);
      }

      for (const { position, entry } of page.entries) {
        if (through >= before) {
          break;
        }

        const decoded = decodeEntry(entry);

        if (!decoded.ok || position !== through + 1) {
          throw new Broken("cannot read an earlier end of access");
        }

        const { kind } = decoded.value;

        if (kind.case === "accessEnded") {
          requests.set(kind.value.requestId.join(), { position, request: kind.value });
        }

        through = position;
      }

      if (through < before) {
        await nextTurn();
      }
    }
  }

  return {
    needsPrefix: () => through < before,
    prepare: (head: number) => {
      if (through >= before) {
        return undefined;
      }

      reading ??= fill(head).finally(() => {
        reading = undefined;
      });

      return reading;
    },
    retained: async (request: EndAccess, head: number) => {
      const key = request.requestId.join();
      const known = requests.get(key);

      if (known === undefined) {
        return undefined;
      }

      const { start } = await reader.find(head, []);

      if (known.position < start) {
        if (requests.get(key) === known) {
          requests.delete(key);
        }

        return undefined;
      }

      if (!sameEnd(known.request, request)) {
        throw new RequestConflict("another end of access already has this request id");
      }

      return known.position;
    },
  };
}

export function noteEnds(
  ends: Ends,
  requests: Requests,
  after: number,
  entries: ReadonlyArray<Uint8Array>,
): void {
  for (const [index, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);

    if (entry.ok && entry.value.kind.case === "accessEnded") {
      noteEnd(ends, requests, after + index + 1, entry.value.kind.value);
    }
  }
}

export function noteEnd(
  ends: Ends,
  requests: Requests,
  position: number,
  request: EndAccess,
): void {
  ends.set(request.personId, position);
  requests.set(request.requestId.join(), { position, request });
}

type Page = { readonly entries: ReadonlyArray<Uint8Array>; readonly head: number };

/**
 * Finds who was removed after an entry that stops the core, because the core does not know it then (R4).
 * `first` begins with that entry, which could be a removal itself. When nobody can read one of these
 * entries, it fails, and nobody comes in.
 */
export async function readEnds(
  canvas: string,
  after: number,
  first: Page,
  next: (after: number) => Promise<Page>,
  ends: Ends,
  requests: Requests,
): Promise<void> {
  let page = first;

  for (let position = after; ;) {
    const problem = explainFormat(page.entries);

    if (problem !== null) {
      throw new Broken(problem);
    }

    for (const bytes of page.entries) {
      const entry = decodeEntry(bytes);

      position += 1;

      if (!entry.ok || entry.value.kind.case === "unknown") {
        throw new Broken(
          `nobody can read entry ${position} of "${canvas}", so nobody knows who was removed there, and the canvas stays closed`,
        );
      }

      const { kind } = entry.value;

      if (kind.case === "accessEnded") {
        noteEnd(ends, requests, position, kind.value);
      }
    }

    if (position >= page.head) {
      return;
    }

    page = await next(position);

    if (page.entries.length === 0) {
      throw new Broken(`the log of "${canvas}" ends before ${page.head}`);
    }
  }
}
