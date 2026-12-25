import type { EditId, Known } from "@sanguine.build/journal";
import { isName } from "@sanguine.build/journal/names";

import { memory as limits } from "./budget.ts";
import { type Bytes, digestForm, digestOf, fromHex, toHex } from "./digest.ts";
import type { Files } from "./files.ts";
import type { Logs } from "./logs.ts";
import type { Memory, Slot } from "./memory.ts";
import { type CanvasSpace, type NoSpace, type Space, weigh } from "./quota.ts";
import { digestRequest, nameRevision, type Revision, writeRevision } from "./revision.ts";
import { openShelf, type Stored } from "./stored.ts";
import { checkTree, type Refusal as BadTree } from "./tree.ts";

/** A Stop closes the door for one run, and a removal for each run of a person. */
export type Who = { readonly author: string; readonly run: string };

export type Sending = {
  readonly log: string;
  readonly expectedHead: number;
  readonly entry: Uint8Array;
  readonly edit: EditId & Known;
};

/** What the room gives. A call that gets no answer from the journal throws, and proves nothing. */
export type Room = Logs & {
  readonly history: string;
  /** Ends when the claim is lost or the room stops. */
  readonly ended: AbortSignal;
  readonly isOpen: (who: Who) => boolean;
  /** Returns when the claim holds or the room has ended, so look at `ended` after it (J8). */
  readonly renew: () => Promise<void>;
  /** Calls `commit` before its first `await`, and returns only what is final. */
  readonly send: (sending: Sending) => Promise<"stored" | "too large" | "stepped down">;
};

export type SentFile = {
  readonly path: string;
  readonly digest: string;
  readonly size: number;
  /**
   * Without it, the file is one of `base`. It never gives more than `size` bytes, and it fails when
   * `stopped` ends or the caller is too slow, because the save holds its memory until then. The bytes
   * belong to the save from then on: nobody may change them.
   */
  readonly content?: (stopped: AbortSignal) => Promise<Bytes>;
};

export type Save = Who & {
  readonly artifact: string;
  readonly saveId: string;
  /** The history that the caller had when the save started (E12). */
  readonly history: string;
  readonly base: string | null;
  readonly runtime: string;
  readonly start: string;
  readonly files: ReadonlyArray<SentFile>;
};

export type Refusal =
  | BadTree
  | { readonly tag: "bad_name"; readonly what: "artifact" | "author" | "saveId" | "runtime" }
  | { readonly tag: "bad_digest"; readonly path: string }
  | { readonly tag: "other_request" }
  | { readonly tag: "unknown_base" }
  | { readonly tag: "wrong_content"; readonly path: string }
  | { readonly tag: "entry_too_large" }
  | {
      readonly tag: "newer";
      readonly revision: string;
      readonly author: string;
      readonly savedAt: number;
      /** What changed since `base`, and which of these paths this save changes too. */
      readonly changed: ReadonlyArray<string>;
      readonly both: ReadonlyArray<string>;
    };

export type SaveAnswer =
  | { readonly tag: "saved"; readonly revision: string; readonly damaged: ReadonlyArray<string> }
  | { readonly tag: "refused"; readonly why: Refusal }
  | { readonly tag: "send"; readonly paths: ReadonlyArray<string> }
  | { readonly tag: "unknown" }
  | { readonly tag: "open" }
  | NoSpace;

export type Saves = {
  readonly save: (save: Save) => Promise<SaveAnswer>;
  /**
   * Call it after the door is closed. It drops what is not sent, waits for the final answer to what
   * is, and gives the save ids that stay open (S9).
   */
  readonly drain: (isTheirs: (who: Who) => boolean) => Promise<ReadonlyArray<string>>;
};

export type Parts = {
  readonly canvas: string;
  readonly room: Room;
  readonly files: Files;
  readonly space: CanvasSpace;
  readonly memory: Memory;
  readonly now: () => number;
};

type Running = {
  readonly who: Who;
  readonly saveId: string;
  readonly stop: AbortController;
  isSent: boolean;
  readonly done: Promise<SaveAnswer | undefined>;
};

async function randomOf({ author, saveId }: Save): Promise<Uint8Array> {
  const digest = await digestOf(new TextEncoder().encode(JSON.stringify([author, saveId])));

  return fromHex(digest.slice(0, 32));
}

const digestsIn = ({ files }: Pick<Revision, "files">): Map<string, string> =>
  new Map(files.map(({ path, digest }) => [path, digest]));

function changedBetween(one: Map<string, string>, other: Map<string, string>): Array<string> {
  const paths = new Set([...one.keys(), ...other.keys()]);

  return [...paths].filter((path) => one.get(path) !== other.get(path)).toSorted();
}

const isNamed = (name: string): boolean => name !== "" && isName(name);

function findBad(save: Save): Refusal | undefined {
  const what = (["author", "saveId", "runtime"] as const).find((word) => !isNamed(save[word]));

  if (what !== undefined) {
    return { tag: "bad_name", what };
  }

  const badDigest = save.files.find(({ digest }) => !digestForm.test(digest));

  return checkTree(save) ?? (badDigest && { tag: "bad_digest", path: badDigest.path });
}

const keyOf = ({ digest, size }: Pick<SentFile, "digest" | "size">): string => `${digest} ${size}`;

const largestIn = (files: ReadonlyArray<{ readonly size: number }>): number =>
  Math.max(...files.map(({ size }) => weigh(size)));

/** One for each room. It ends with the room, and never gets a newer claim (O8). */
export function openSaves({ canvas, room, files, space, memory, now }: Parts): Saves {
  const running = new Set<Running>();
  const turns = new Map<string, Promise<void>>();
  const { folderOf, open, isWhole } = openShelf({ canvas, logs: room, files });

  async function inTurn<T>(artifact: string, work: () => Promise<T>): Promise<T> {
    const before = turns.get(artifact);
    const { promise: turn, resolve: end } = Promise.withResolvers<void>();

    turns.set(artifact, turn);
    await before;

    try {
      return await work();
    } finally {
      end();

      if (turns.get(artifact) === turn) {
        turns.delete(artifact);
      }
    }
  }

  async function run(save: Save, self: Running, slots: Array<Slot>): Promise<SaveAnswer> {
    const { signal } = self.stop;
    const { artifact } = save;

    const goOn = (): void => {
      if (!room.isOpen(save)) {
        self.stop.abort();
      }

      signal.throwIfAborted();
    };

    async function refuse(why: Refusal): Promise<SaveAnswer> {
      await room.renew();
      goOn();

      return { tag: "refused", why };
    }

    async function takePlace(bytes: number): Promise<SaveAnswer | undefined> {
      const slot = await memory.take(bytes, signal);

      if (slot.tag === "slot") {
        slots.push(slot);

        return undefined;
      }

      return slot.tag === "busy" ? slot : { tag: "open" };
    }

    async function lookUp(): Promise<Known | undefined> {
      if (save.history !== room.history) {
        await room.renew();
        goOn();
      }

      const known = await room.find(artifact, random);

      goOn();

      return known;
    }

    async function answerKnown({ position, digest }: Known): Promise<SaveAnswer> {
      if (toHex(digest) !== request) {
        return refuse({ tag: "other_request" });
      }

      const stored = await open(artifact, position);

      if (stored === undefined) {
        throw new Error(`the log of an artifact has no entry ${position}, but names it`);
      }

      if (slots.length === 0) {
        const largest = largestIn(stored.revision.files);
        const end = largest > limits.bytes ? { tag: "busy" as const } : await takePlace(largest);

        if (end !== undefined) {
          return end;
        }
      }

      const damaged: Array<string> = [];

      for (const file of stored.revision.files) {
        goOn();

        if (!(await isWhole(artifact, file.name, file.digest))) {
          damaged.push(file.path);
        }
      }

      goOn();

      return { tag: "saved", revision: stored.name, damaged };
    }

    async function refuseOldBase(newest: Stored | undefined): Promise<SaveAnswer> {
      const position = Number(save.base?.split("-")[0] ?? 0);
      const isPosition = Number.isSafeInteger(position) && position > 0;
      const base = isPosition ? await open(artifact, position) : undefined;

      if (newest === undefined || (save.base !== null && base?.name !== save.base)) {
        return refuse({ tag: "unknown_base" });
      }

      const from = base === undefined ? new Map<string, string>() : digestsIn(base.revision);
      const changed = changedBetween(from, digestsIn(newest.revision));
      const mine = new Set(changedBetween(from, digestsIn({ files: named })));
      const { author, savedAt } = newest.revision;

      return refuse({
        ...{ tag: "newer", revision: newest.name, author, savedAt, changed },
        both: changed.filter((path) => mine.has(path)),
      });
    }

    goOn();

    if (!isNamed(save.artifact)) {
      return refuse({ tag: "bad_name", what: "artifact" });
    }

    const request = await digestRequest(save);
    const random = await randomOf(save);
    const bad = findBad(save);
    const isOld = save.history !== room.history;

    if (bad !== undefined) {
      const known = await lookUp();

      if (known !== undefined) {
        return answerKnown(known);
      }

      return isOld ? { tag: "unknown" } : refuse(bad);
    }

    const named = save.files.map(({ path, digest, size }) => ({ name: "", path, digest, size }));
    const contents = new Map<string, Uint8Array>();
    const sent = save.files.filter(({ content }) => content !== undefined);
    const bytes = sent.reduce((sum, { size }) => sum + weigh(size), 0);
    const end = await takePlace(bytes + largestIn(save.files));
    let wrong: string | undefined;

    if (end !== undefined) {
      return end;
    }

    for (const { path, digest, size, content } of sent) {
      goOn();

      const read = await content?.(signal);

      if (read === undefined || read.length !== size || (await digestOf(read)) !== digest) {
        wrong ??= path;
      } else {
        contents.set(keyOf({ digest, size }), read);
      }
    }

    return inTurn(artifact, async () => {
      goOn();

      const known = await lookUp();

      if (known !== undefined) {
        return answerKnown(known);
      }

      if (isOld) {
        return { tag: "unknown" };
      }

      if (wrong !== undefined) {
        return refuse({ tag: "wrong_content", path: wrong });
      }

      const head = await room.head(artifact);
      const newest = head === 0 ? undefined : await open(artifact, head);

      if ((newest?.name ?? null) !== save.base) {
        return refuseOldBase(newest);
      }

      const names = new Map<string, string>();
      const wanted = new Set(save.files.map(keyOf));

      for (const { digest, name, size } of newest?.revision.files ?? []) {
        const key = keyOf({ digest, size });

        goOn();

        if (wanted.has(key) && !names.has(key) && (await isWhole(artifact, name, digest))) {
          names.set(key, name);
        }
      }

      const paths = save.files
        .filter((file) => !names.has(keyOf(file)) && !contents.has(keyOf(file)))
        .map(({ path }) => path);

      if (paths.length > 0) {
        goOn();

        return { tag: "send", paths };
      }

      const fresh = [...contents].filter(([key]) => !names.has(key));

      goOn();

      const reserved = await space.reserve(fresh.map(([, content]) => content.length));

      if (reserved.tag !== "reserved") {
        goOn();

        return reserved;
      }

      try {
        await putAll(reserved, fresh, names, goOn, artifact);
      } finally {
        reserved.release();
      }

      const written = writeRevision({
        ...{ saveId: save.saveId, request, base: save.base, author: save.author },
        ...{ savedAt: now(), runtime: save.runtime, start: save.start },
        files: named.map((file) => ({ ...file, name: names.get(keyOf(file)) ?? "" })),
      });

      if (written.tag === "too_large") {
        return refuse({ tag: "entry_too_large" });
      }

      const position = head + 1;
      const revision = await nameRevision(position, written.entry);

      goOn();
      self.isSent = true;

      const end = await room.send({
        ...{ log: artifact, expectedHead: head, entry: written.entry },
        edit: { madeAt: 0, random, position, digest: fromHex(request) },
      });

      switch (end) {
        case "stored":
          return { tag: "saved", revision, damaged: [] };
        case "stepped down":
          return { tag: "open" };
        case "too large":
          return refuse({ tag: "entry_too_large" });
      }
    });
  }

  async function putAll(
    reserved: Space,
    fresh: ReadonlyArray<readonly [string, Uint8Array]>,
    names: Map<string, string>,
    goOn: () => void,
    artifact: string,
  ): Promise<void> {
    const folder = await folderOf(artifact);

    for (const [key, content] of fresh) {
      const name = toHex(crypto.getRandomValues(new Uint8Array(16)));

      goOn();
      await reserved.put(`${folder}/${name}`, content);
      names.set(key, name);
    }
  }

  return {
    save: async (save) => {
      const stop = new AbortController();
      const slots: Array<Slot> = [];
      const { promise: done, resolve: finish } = Promise.withResolvers<SaveAnswer | undefined>();
      const self: Running = { who: save, saveId: save.saveId, stop, isSent: false, done };
      const end = (): void => stop.abort();
      let answer: SaveAnswer | undefined;

      running.add(self);
      room.ended.addEventListener("abort", end);

      if (room.ended.aborted) {
        end();
      }

      try {
        answer = await run(save, self, slots);

        return answer;
      } catch (error) {
        if (stop.signal.aborted) {
          answer = { tag: "open" };

          return answer;
        }

        throw error;
      } finally {
        room.ended.removeEventListener("abort", end);
        slots.forEach(({ release }) => release());
        running.delete(self);
        finish(answer);
      }
    },
    drain: async (isTheirs) => {
      const theirs = [...running].filter(({ who }) => isTheirs(who));

      for (const { stop } of theirs) {
        stop.abort();
      }

      const open = await Promise.all(
        theirs.map(async ({ isSent, saveId, done }) => {
          const answer = isSent ? await done : undefined;

          return answer === undefined || answer.tag === "open" ? [saveId] : [];
        }),
      );

      return open.flat();
    },
  };
}
