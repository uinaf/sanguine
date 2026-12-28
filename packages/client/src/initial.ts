import type { Edit } from "@sanguine.build/proto/v1";

import type { Work } from "./client.ts";

export const preparations = new WeakMap<Work, () => Promise<Work>>();

export function prepareWork<W extends Work>(work: W, prepare: () => Promise<W>): W {
  preparations.set(work, prepare);

  return work;
}

export type InitialName = {
  readonly madeIn: string;
  readonly madeAt: 0;
  readonly random: Uint8Array;
};

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function base64url(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;

    while (bits >= 6) {
      bits -= 6;
      out += alphabet[(buffer >> bits) & 63];
    }

    buffer &= (1 << bits) - 1;
  }

  if (bits > 0) {
    out += alphabet[(buffer << (6 - bits)) & 63];
  }

  return out;
}

const initialBytes = (random: Uint8Array, index: number): Uint8Array => {
  if (random.length !== 16) {
    throw new RangeError("an initial edit needs 16 random bytes");
  }

  if (!Number.isInteger(index) || index < 0 || index > 0xff_ff) {
    throw new RangeError("an initial node place must fit in two bytes");
  }

  const bytes = new Uint8Array(6 + 16 + 2);

  bytes.set(random, 6);
  bytes[22] = (index >>> 8) & 0xff;
  bytes[23] = index & 0xff;

  return bytes;
};

/** The id of a create of an initial edit: made_at 0, its 16 bytes, and the place, from 0. */
export const initialId = (random: Uint8Array, index: number): string =>
  base64url(initialBytes(random, index));

/** Whether an edit has the deterministic parts of an initial edit. Its name is checked apart. */
export function isInitialEdit(
  edit: Pick<Edit, "madeIn" | "madeAt" | "run" | "request" | "countsIn" | "random" | "changes">,
): boolean {
  return (
    edit.madeIn !== "" &&
    edit.madeAt === 0 &&
    edit.run === 0 &&
    edit.request === undefined &&
    edit.countsIn === "" &&
    edit.random.length === 16 &&
    edit.changes.length > 0 &&
    edit.changes.length <= 0x1_00_00 &&
    edit.changes.every(
      ({ kind }, index) =>
        kind.case === "create" && kind.value.objectId === initialId(edit.random, index),
    )
  );
}

export function isInitialWork(work: Work): boolean {
  if (work.kind !== "changes" || work.initial === undefined) {
    return false;
  }

  const { initial } = work;

  return isInitialEdit({
    madeIn: initial.madeIn,
    madeAt: initial.madeAt,
    run: work.run ?? 0,
    request: undefined,
    countsIn: work.countsIn ?? "",
    random: initial.random,
    changes: work.changes,
  });
}
