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

export const findDifference = (model: Part, core: Part, path = ""): Difference | null => {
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
      const found = findDifference(part, core[at], `${path}[${at}]`);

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
      const found = findDifference(inModel.get(key), inCore.get(key), inner);

      if (found) {
        return found;
      }
    }

    return null;
  }

  return { path, model, core };
};

export const same = (a: Part, b: Part): boolean => findDifference(a, b) === null;

export const partsOf = (record: object): ReadonlyMap<string, Part> =>
  new Map(Object.entries<Part>({ ...record }));

export const isBytes = (part: Part): part is Uint8Array => ArrayBuffer.isView(part);

export const isList = (part: Part): part is ReadonlyArray<Part> => Array.isArray(part);

export const isRecord = (part: Part): part is object =>
  Object(part) === part && !isList(part) && !isBytes(part);
