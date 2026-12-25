import type { Encoded, RefusalReason, WriteRefusal } from "./wire.ts";

export type JsonRefusalReason = RefusalReason | "bad_base64" | "unknown_case" | "unknown_key";

export interface JsonRefusal {
  readonly reason: JsonRefusalReason;
  /** Where it is, such as `["changes", 0, "kind"]`. Empty for the whole message. */
  readonly path: ReadonlyArray<string | number>;
  /** What the codec names when only the whole message shows it, such as too many items in all lists. */
  readonly field?: string;
}

export type ReadJson<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: JsonRefusal };

export type WrittenJson<J> =
  | { readonly ok: true; readonly json: J }
  | { readonly ok: false; readonly refusal: WriteRefusal };

/** What `JSON.parse` gives. */
export type Json = null | undefined | boolean | number | string | object;

export type JsonFields = ReadonlyMap<string, Json>;

const NOT_BASE64 = /[^A-Za-z0-9+/]/u;
const LAST_OF_ONE_BYTE = /[AQgw]$/u;
const LAST_OF_TWO_BYTES = /[AEIMQUYcgkosw048]$/u;
const PIECE = 8192;

const utf8 = new TextEncoder();

const isList = (json: Json): json is ReadonlyArray<Json> => Array.isArray(json);

const isObject = (json: Json): json is object => Object(json) === json && !isList(json);

const isPlain = (json: Json, kind: "Number" | "String"): boolean =>
  Object(json) !== json && Object.prototype.toString.call(json) === `[object ${kind}]`;

const isText = (json: Json): json is string => isPlain(json, "String");

const isNumber = (json: Json): json is number => isPlain(json, "Number");

export class JsonReader {
  refusal: JsonRefusal | undefined;
  readonly path: Array<string | number> = [];

  stop(reason: JsonRefusalReason, ...at: ReadonlyArray<string>): never {
    this.refusal = { reason, path: [...this.path, ...at] };
    throw new Error(`${reason} at ${this.refusal.path.join(".")}`);
  }

  fields(json: Json): JsonFields {
    return isObject(json) ? new Map(Object.entries(json)) : this.stop("wrong_type");
  }

  /** Refuses each key that is not one of these. */
  only(from: JsonFields, ...keys: ReadonlyArray<string>): void {
    for (const key of from.keys()) {
      if (!keys.includes(key)) {
        this.stop("unknown_key", key);
      }
    }
  }

  inside<T>(from: JsonFields, key: string, read: (reader: JsonReader, json: Json) => T): T {
    if (!from.has(key)) {
      return this.stop("missing", key);
    }

    this.path.push(key);

    const value = read(this, from.get(key));

    this.path.pop();

    return value;
  }

  maybe<T>(
    from: JsonFields,
    key: string,
    read: (reader: JsonReader, json: Json) => T,
  ): T | undefined {
    return from.has(key) ? this.inside(from, key, read) : undefined;
  }

  list<T>(json: Json, max: number, read: (reader: JsonReader, json: Json) => T): Array<T> {
    if (!isList(json)) {
      return this.stop("wrong_type");
    }

    if (json.length > max) {
      return this.stop("too_many");
    }

    return Array.from(json, (item, at) => {
      this.path.push(at);

      const value = read(this, item);

      this.path.pop();

      return value;
    });
  }

  flag(json: Json): boolean {
    return json === true || json === false ? json : this.stop("wrong_type");
  }

  whole(json: Json, min: number, max: number): number {
    if (!isNumber(json)) {
      return this.stop("wrong_type");
    }

    return Number.isSafeInteger(json) && json >= min && json <= max
      ? json
      : this.stop("out_of_range");
  }

  text(json: Json, min: number, max: number): string {
    if (!isText(json)) {
      return this.stop("wrong_type");
    }

    if (json.length > max) {
      return this.stop("too_long");
    }

    if (!json.isWellFormed()) {
      return this.stop("bad_text");
    }

    this.size(utf8.encode(json).length, min, max);

    return json;
  }

  bytes(json: Json, min: number, max: number): Uint8Array {
    if (!isText(json)) {
      return this.stop("wrong_type");
    }

    const padding = json.endsWith("==") ? 2 : json.endsWith("=") ? 1 : 0;
    const digits = json.slice(0, json.length - padding);

    if (
      json.length % 4 !== 0 ||
      NOT_BASE64.test(digits) ||
      (padding === 2 && !LAST_OF_ONE_BYTE.test(digits)) ||
      (padding === 1 && !LAST_OF_TWO_BYTES.test(digits))
    ) {
      return this.stop("bad_base64");
    }

    this.size((json.length / 4) * 3 - padding, min, max);

    const units = atob(json);
    const value = new Uint8Array(units.length);

    for (let at = 0; at < units.length; at += 1) {
      value[at] = units.charCodeAt(at);
    }

    return value;
  }

  /** Asks the codec, which also counts what a single field cannot know: all bytes and all items. */
  fits<T>(value: T, encode: (value: T) => Encoded): T {
    const written = encode(value);

    if (!written.ok) {
      this.refusal = { ...written.refusal, path: [...this.path] };
      throw new Error(`the codec refuses it: ${written.refusal.reason}`);
    }

    return value;
  }

  private size(size: number, min: number, max: number): void {
    if (size > max) {
      this.stop("too_long");
    }

    if (size < min) {
      this.stop("too_short");
    }
  }
}

export const readAnyBytes = (reader: JsonReader, json: Json): Uint8Array =>
  reader.bytes(json, 0, Number.MAX_SAFE_INTEGER);

export const base64 = (bytes: Uint8Array): string => {
  let units = "";

  for (let at = 0; at < bytes.length; at += PIECE) {
    units += String.fromCharCode(...bytes.subarray(at, at + PIECE));
  }

  return btoa(units);
};

export const readJson = <T>(
  json: Json,
  read: (reader: JsonReader, json: Json) => T,
): ReadJson<T> => {
  const reader = new JsonReader();

  try {
    return { ok: true, value: read(reader, json) };
  } catch (error) {
    if (reader.refusal !== undefined) {
      return { ok: false, refusal: reader.refusal };
    }

    throw error;
  }
};

/** Refuses what the codec refuses, so that a reader takes everything that this writes. */
export const writeJson = <T, J>(
  value: T,
  write: (value: T) => J,
  encode: (value: T) => Encoded,
): WrittenJson<J> => {
  const written = encode(value);

  return written.ok ? { ok: true, json: write(value) } : { ok: false, refusal: written.refusal };
};
