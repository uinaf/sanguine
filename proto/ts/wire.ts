import { largestKeptBytes } from "./budget.ts";

export type RefusalReason =
  | "message_too_large"
  | "cut_short"
  | "bad_varint"
  | "bad_key"
  | "number_too_large"
  | "out_of_range"
  | "wrong_type"
  | "duplicate"
  | "missing"
  | "too_short"
  | "too_long"
  | "too_many"
  | "bad_text"
  | "bad_unknown";

export interface ReadRefusal {
  readonly reason: RefusalReason;
  readonly at: number;
}

export interface WriteRefusal {
  readonly reason: RefusalReason;
  readonly field: string;
}

export type Decoded<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly refusal: ReadRefusal };

export type Encoded =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly refusal: WriteRefusal };

const VARINT = 0;
const FIXED64 = 1;
const LENGTH = 2;
const FIXED32 = 5;
const MAX_KEY = 0xff_ff_ff_ff;
const MAX_FIELD_NUMBER_IN_SCHEMA = 30;
const SHORT_TEXT = 32;
const MOST_BYTES_FOR_ONE_UNIT = 3;

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const toUtf8 = new TextEncoder();

export type Ranges = Array<number>;

export class Reader {
  at = 0;
  items = Number.MAX_SAFE_INTEGER;
  refusal: ReadRefusal | undefined;
  readonly data: Uint8Array;
  readonly keepsUnknown: boolean;

  constructor(data: Uint8Array, keepsUnknown: boolean) {
    this.data = data;
    this.keepsUnknown = keepsUnknown;
  }

  stop(reason: RefusalReason, at: number): never {
    this.refusal = { reason, at };
    throw new Error(`${reason} at byte ${at}`);
  }

  byte(end: number): number {
    const value = this.at < end ? this.data[this.at] : undefined;

    if (value === undefined) {
      return this.stop("cut_short", this.at);
    }

    this.at += 1;

    return value;
  }

  varint(end: number): number {
    const start = this.at;
    let byte = this.byte(end);

    if (byte < 128) {
      return byte;
    }

    let value = byte & 127;
    let scale = 128;

    for (let count = 2; count <= 10; count += 1) {
      byte = this.byte(end);

      if (count === 10 && byte > 1) {
        break;
      }

      value += (byte & 127) * scale;
      scale *= 128;

      if (byte < 128) {
        return value > Number.MAX_SAFE_INTEGER ? this.stop("number_too_large", start) : value;
      }
    }

    return this.stop("bad_varint", start);
  }

  unsigned(end: number, min: number, max: number): number {
    const start = this.at;
    const value = this.varint(end);

    return value < min || value > max ? this.stop("out_of_range", start) : value;
  }

  signed(end: number, max: number): number {
    const start = this.at;
    let byte = this.byte(end);
    const negative = (byte & 1) === 1;
    let half = (byte & 127) >>> 1;
    let scale = 64;

    for (let count = 2; byte >= 128; count += 1) {
      if (count > 10) {
        return this.stop("bad_varint", start);
      }

      byte = this.byte(end);

      if (count === 10 && byte > 1) {
        return this.stop("bad_varint", start);
      }

      half += (byte & 127) * scale;
      scale *= 128;
    }

    const size = negative ? half + 1 : half;

    if (size > Number.MAX_SAFE_INTEGER) {
      return this.stop("number_too_large", start);
    }

    if (size > max) {
      return this.stop("out_of_range", start);
    }

    return negative ? -size : size;
  }

  key(end: number): number {
    const start = this.at;
    const first = this.data[start];

    if (first !== undefined && first >= 8 && first < 128) {
      this.at = start + 1;

      return first;
    }

    const key = this.varint(end);

    return key < 8 || key > MAX_KEY ? this.stop("bad_key", start) : key;
  }

  length(end: number, min: number, max: number): number {
    const start = this.at;
    const length = this.varint(end);

    if (length > max) {
      return this.stop("too_long", start);
    }

    if (length < min) {
      return this.stop("too_short", start);
    }

    if (length > end - this.at) {
      return this.stop("cut_short", start);
    }

    return length;
  }

  message(end: number, max: number): number {
    const length = this.length(end, 0, max);

    return this.at + length;
  }

  text(end: number, min: number, max: number): string {
    const length = this.length(end, min, max);
    const start = this.at;
    const stop = start + length;
    this.at = stop;

    if (length <= SHORT_TEXT) {
      let text = "";
      let index = start;

      for (; index < stop; index += 1) {
        const byte = this.data[index] ?? 128;

        if (byte >= 128) {
          break;
        }

        text += String.fromCharCode(byte);
      }

      if (index === stop) {
        return text;
      }
    }

    try {
      return utf8.decode(this.data.subarray(start, stop));
    } catch {
      return this.stop("bad_text", start);
    }
  }

  bytes(end: number, min: number, max: number): Uint8Array {
    const length = this.length(end, min, max);
    const start = this.at;
    this.at = start + length;

    return this.data.slice(start, this.at);
  }

  once(seen: number, group: number, bit: number, start: number): number {
    return (seen & group) === 0 ? seen | bit : this.stop("duplicate", start);
  }

  room(count: number, max: number, start: number): void {
    if (count >= max || this.items === 0) {
      this.stop("too_many", start);
    }

    this.items -= 1;
  }

  /** Leaves at most this many items for one message. Hand the answer to `release` after it. */
  hold(max: number): number {
    const kept = Math.max(this.items - max, 0);
    this.items -= kept;

    return kept;
  }

  release(kept: number): void {
    this.items += kept;
  }

  counted(from: number, count: number, end: number): void {
    if (count > Number.MAX_SAFE_INTEGER - from) {
      this.stop("out_of_range", end);
    }
  }

  skip(key: number, known: number, start: number, end: number): void {
    const number = key >>> 3;

    if (number <= MAX_FIELD_NUMBER_IN_SCHEMA && ((known >>> number) & 1) === 1) {
      this.stop("wrong_type", start);
    }

    const wire = key & 7;

    if (wire === LENGTH) {
      const length = this.length(end, 0, Number.MAX_SAFE_INTEGER);
      this.at += length;
    } else if (wire === VARINT) {
      this.skipVarint(end);
    } else if (wire === FIXED64 || wire === FIXED32) {
      const width = wire === FIXED64 ? 8 : 4;

      if (width > end - this.at) {
        this.stop("cut_short", this.at);
      }

      this.at += width;
    } else {
      this.stop("bad_key", start);
    }
  }

  skipVarint(end: number): void {
    const start = this.at;

    for (let count = 1; count <= 10; count += 1) {
      const byte = this.byte(end);

      if (count === 10 && byte > 1) {
        break;
      }

      if (byte < 128) {
        return;
      }
    }

    this.stop("bad_varint", start);
  }

  keep(ranges: Ranges | undefined, start: number): Ranges | undefined {
    if (!this.keepsUnknown) {
      return undefined;
    }

    if (ranges === undefined) {
      return [start, this.at];
    }

    if (ranges[ranges.length - 1] === start) {
      ranges[ranges.length - 1] = this.at;
    } else {
      ranges.push(start, this.at);
    }

    return ranges;
  }

  joined(ranges: Ranges): Uint8Array {
    let size = 0;

    for (let index = 0; index < ranges.length; index += 2) {
      size += (ranges[index + 1] ?? 0) - (ranges[index] ?? 0);
    }

    const joined = new Uint8Array(size);
    let at = 0;

    for (let index = 0; index < ranges.length; index += 2) {
      const part = this.data.subarray(ranges[index], ranges[index + 1]);
      joined.set(part, at);
      at += part.length;
    }

    return joined;
  }
}

const FIRST_SIZE = 1024;

export interface Budget {
  readonly end: number;
  readonly reason: RefusalReason;
  readonly field: string;
}

interface Items {
  readonly left: number;
  readonly name: string;
}

const NO_BUDGET: Budget = { end: 0, reason: "message_too_large", field: "" };

const isAscii = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) >= 0x80) {
      return false;
    }
  }

  return true;
};

export class Writer {
  data = new Uint8Array(FIRST_SIZE);
  at = FIRST_SIZE;
  budget = NO_BUDGET;
  items = Number.MAX_SAFE_INTEGER;
  itemsOf = "";
  refusal: WriteRefusal | undefined;

  reset(maxBytes: number, name: string): void {
    this.at = this.data.length;
    this.refusal = undefined;
    this.budget = { end: maxBytes, reason: "message_too_large", field: name };
    this.items = Number.MAX_SAFE_INTEGER;
    this.itemsOf = name;
  }

  narrow(maxBytes: number, reason: RefusalReason, field: string): Budget {
    const outer = this.budget;
    const end = this.used + maxBytes;

    if (end < outer.end) {
      this.budget = { end, reason, field };
    }

    return outer;
  }

  widen(outer: Budget): void {
    this.budget = outer;
  }

  /** A `from` that is itself too large is refused where it is written, under its own name. */
  counted(from: number, count: number, field: string): void {
    if (from <= Number.MAX_SAFE_INTEGER && count > Number.MAX_SAFE_INTEGER - from) {
      this.stop("out_of_range", field);
    }
  }

  finish(): Uint8Array {
    return this.data.slice(this.at);
  }

  stop(reason: RefusalReason, field: string): never {
    this.refusal = { reason, field };
    throw new Error(`${reason} in ${field}`);
  }

  reserve(size: number): void {
    const { used, budget } = this;

    if (used + size > budget.end) {
      this.stop(budget.reason, budget.field);
    }

    if (size <= this.at) {
      return;
    }

    const grown = new Uint8Array(Math.max(Math.min(this.data.length * 2, budget.end), used + size));
    grown.set(this.data.subarray(this.at), grown.length - used);
    this.data = grown;
    this.at = grown.length - used;
  }

  varint(value: number): void {
    if (value < 128) {
      this.reserve(1);
      this.at -= 1;
      this.data[this.at] = value;

      return;
    }

    let size = 1;

    for (let rest = value; rest >= 128; rest = Math.floor(rest / 128)) {
      size += 1;
    }

    this.reserve(size);
    this.at -= size;

    let rest = value;
    let index = this.at;

    for (; rest >= 128; index += 1) {
      this.data[index] = (rest % 128) + 128;
      rest = Math.floor(rest / 128);
    }

    this.data[index] = rest;
  }

  flag(key: number, value: boolean): void {
    this.varint(value ? 1 : 0);
    this.varint(key);
  }

  unsigned(key: number, value: number, min: number, max: number, field: string): void {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      this.stop("out_of_range", field);
    }

    this.varint(value);
    this.varint(key);
  }

  signed(key: number, value: number, max: number, field: string): void {
    if (!Number.isSafeInteger(value) || value > max || value < -max) {
      this.stop("out_of_range", field);
    }

    const negative = value < 0;
    const half = negative ? -value - 1 : value;
    const low = (half % 64) * 2 + (negative ? 1 : 0);
    const rest = Math.floor(half / 64);

    if (rest > 0) {
      this.varint(rest);
      this.reserve(1);
      this.at -= 1;
      this.data[this.at] = low + 128;
    } else {
      this.varint(low);
    }

    this.varint(key);
  }

  sized(length: number, min: number, max: number, field: string): void {
    if (length > max) {
      this.stop("too_long", field);
    }

    if (length < min) {
      this.stop("too_short", field);
    }
  }

  text(key: number, value: string, min: number, max: number, field: string): void {
    if (value.length > max) {
      this.stop("too_long", field);
    }

    if (!value.isWellFormed()) {
      this.stop("bad_text", field);
    }

    const most = value.length * MOST_BYTES_FOR_ONE_UNIT;

    if (this.used + most > this.budget.end) {
      this.bytes(key, toUtf8.encode(value), min, max, field);

      return;
    }

    this.reserve(most);

    const isShort = value.length <= SHORT_TEXT && isAscii(value);
    const size = isShort ? value.length : toUtf8.encodeInto(value, this.data).written;
    this.sized(size, min, max, field);
    this.at -= size;

    if (isShort) {
      for (let index = 0; index < size; index += 1) {
        this.data[this.at + index] = value.charCodeAt(index);
      }
    } else {
      this.data.copyWithin(this.at, 0, size);
    }

    this.varint(size);
    this.varint(key);
  }

  bytes(key: number, value: Uint8Array, min: number, max: number, field: string): void {
    this.sized(value.length, min, max, field);
    this.reserve(value.length);
    this.at -= value.length;
    this.data.set(value, this.at);
    this.varint(value.length);
    this.varint(key);
  }

  message(key: number, before: number): void {
    this.varint(this.used - before);
    this.varint(key);
  }

  get used(): number {
    return this.data.length - this.at;
  }

  count(length: number, max: number, field: string): void {
    if (length > max) {
      this.stop("too_many", field);
    }

    if (length > this.items) {
      this.stop("too_many", this.itemsOf);
    }

    this.items -= length;
  }

  /** Leaves at most this many items for one message. Hand the answer to `release` after it. */
  hold(max: number, name: string): Items | undefined {
    if (max >= this.items) {
      return undefined;
    }

    const kept = { left: this.items - max, name: this.itemsOf };
    this.items = max;
    this.itemsOf = name;

    return kept;
  }

  release(kept: Items | undefined): void {
    if (kept !== undefined) {
      this.items += kept.left;
      this.itemsOf = kept.name;
    }
  }

  unknown(value: Uint8Array | undefined, known: number, field: string): void {
    if (value === undefined || value.length === 0) {
      return;
    }

    const reader = new Reader(value, false);

    try {
      while (reader.at < value.length) {
        const start = reader.at;
        reader.skip(reader.key(value.length), known, start, value.length);
      }
    } catch (error) {
      if (reader.refusal !== undefined) {
        this.stop("bad_unknown", field);
      }

      throw error;
    }

    this.reserve(value.length);
    this.at -= value.length;
    this.data.set(value, this.at);
  }
}

export const decode = <T>(
  data: Uint8Array,
  maxBytes: number,
  read: (reader: Reader, end: number) => T,
  keepsUnknown = true,
): Decoded<T> => {
  if (data.length > maxBytes) {
    return { ok: false, refusal: { reason: "message_too_large", at: 0 } };
  }

  const reader = new Reader(
    new Uint8Array(data.buffer, data.byteOffset, data.length),
    keepsUnknown,
  );

  try {
    return { ok: true, value: read(reader, data.length) };
  } catch (error) {
    if (reader.refusal !== undefined) {
      return { ok: false, refusal: reader.refusal };
    }

    throw error;
  }
};

let idle: Writer | undefined;

export const encode = <T>(
  value: T,
  maxBytes: number,
  name: string,
  write: (writer: Writer, value: T) => void,
): Encoded => {
  const writer = idle ?? new Writer();
  idle = undefined;
  writer.reset(maxBytes, name);

  try {
    write(writer, value);

    return { ok: true, bytes: writer.finish() };
  } catch (error) {
    if (writer.refusal !== undefined) {
      return { ok: false, refusal: writer.refusal };
    }

    throw error;
  } finally {
    if (writer.data.length <= largestKeptBytes) {
      idle = writer;
    }
  }
};

export const total = <T>(items: ReadonlyArray<T>, count: (item: T) => number): number =>
  items.reduce((sum, item) => sum + count(item), items.length);
