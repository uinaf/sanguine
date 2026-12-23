import type { Value, ValueKind } from "./messages.ts";

export const textSize = (text: string): number => Buffer.byteLength(text, "utf8");

export const byBytes = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

export const valueOf = (kind: ValueKind): Value => ({ kind });

export const nothing: Value = valueOf({ case: "nothing", value: {} });

export interface Difference {
  readonly path: string;
  readonly model: unknown;
  readonly core: unknown;
}

export const findDifference = (model: unknown, core: unknown, path = ""): Difference | null => {
  if (Object.is(model, core)) return null;
  if (model instanceof Uint8Array && core instanceof Uint8Array) {
    return Buffer.compare(model, core) === 0 ? null : { path, model, core };
  }
  if (isList(model) && isList(core)) {
    for (let at = 0; at < Math.min(model.length, core.length); at += 1) {
      const found = findDifference(model[at], core[at], `${path}[${at}]`);
      if (found) return found;
    }
    if (model.length === core.length) return null;
    return { path: `${path}.length`, model: model.length, core: core.length };
  }
  if (isRecord(model) && isRecord(core)) {
    for (const key of new Set([...Object.keys(model), ...Object.keys(core)])) {
      const found = findDifference(model[key], core[key], path === "" ? key : `${path}.${key}`);
      if (found) return found;
    }
    return null;
  }
  return { path, model, core };
};

export const same = (a: unknown, b: unknown): boolean => findDifference(a, b) === null;

export const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !isList(value) && !(value instanceof Uint8Array);
