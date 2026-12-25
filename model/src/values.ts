import type { Value, ValueKind } from "./messages.ts";

export const textSize = (text: string): number => Buffer.byteLength(text, "utf8");

export const byBytes = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

export const valueOf = (kind: ValueKind): Value => ({ kind });

export const nothing: Value = valueOf({ case: "nothing", value: {} });

/** Any part of a message. */
export type Part = object | string | number | boolean | null | undefined;

export interface Difference {
  readonly path: string;
  readonly model: Part;
  readonly core: Part;
}

/** Most answers are equal, and then nobody needs a place. */
export const findDifference = (model: Part, core: Part): Difference | null =>
  same(model, core) ? null : locate(model, core);

/** Gives the first place that differs. It decides alone, so `same` must never be less strict. */
export const locate = (model: Part, core: Part, path = ""): Difference | null => {
  if (Object.is(model, core)) {
    return null;
  }

  if (isBytes(model) && isBytes(core)) {
    return Buffer.compare(model, core) === 0 ? null : { path, model, core };
  }

  if (isList(model) && isList(core)) {
    if (model.length !== core.length) {
      return {
        path: path === "" ? "length" : `${path}.length`,
        model: model.length,
        core: core.length,
      };
    }

    for (const [at, part] of model.entries()) {
      const found = locate(part, core[at], `${path}[${at}]`);

      if (found) {
        return found;
      }
    }

    return null;
  }

  if (isRecord(model) && isRecord(core)) {
    const inModel = partsOf(model);
    const inCore = partsOf(core);

    for (const key of new Set([...inModel.keys(), ...inCore.keys()])) {
      const inner = path === "" ? key : `${path}.${key}`;
      const found = locate(inModel.get(key), inCore.get(key), inner);

      if (found) {
        return found;
      }
    }

    return null;
  }

  return { path, model, core };
};

/** A field that is absent is the same as one that is undefined. */
export const same = (a: Part, b: Part): boolean => {
  if (Object.is(a, b)) {
    return true;
  }

  if (isBytes(a) && isBytes(b)) {
    return Buffer.compare(a, b) === 0;
  }

  if (isList(a) && isList(b)) {
    return a.length === b.length && isSameList(a, b);
  }

  return isRecord(a) && isRecord(b) && isSameRecord(a, b);
};

const isSameList = (a: ReadonlyArray<Part>, b: ReadonlyArray<Part>): boolean => {
  for (const [at, part] of a.entries()) {
    if (!same(part, b[at])) {
      return false;
    }
  }

  return true;
};

const isSameRecord = (a: object, b: object): boolean => {
  const names = Object.keys(a);
  const others = Object.keys(b);

  if (names.length !== others.length || names.some((name, at) => name !== others[at])) {
    return locate(a, b) === null;
  }

  return isSameList(Object.values(a), Object.values(b));
};

export const partsOf = (record: object): ReadonlyMap<string, Part> =>
  new Map(Object.entries<Part>({ ...record }));

export const isBytes = (part: Part): part is Uint8Array => ArrayBuffer.isView(part);

export const isList = (part: Part): part is ReadonlyArray<Part> => Array.isArray(part);

export const isRecord = (part: Part): part is object =>
  Object(part) === part && !isList(part) && !isBytes(part);

/** As a host names the objects that somebody holds. */
export const sortedIds = (ids: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(ids)].toSorted(byBytes);
