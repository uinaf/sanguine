import assert from "node:assert/strict";
import { readBuilt } from "../../built.ts";
import { slotsOf } from "../src/layout.ts";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import type { CodecRefusal } from "../../../proto/gen/v1.ts";
import { asItems, asPlain, messageOf, type Plain, type PlainValue } from "./values.ts";
import { custom, function_ as callable, instance, is, object, parse } from "valibot";

const reasons: ReadonlyArray<CodecRefusal> = [
  "message_too_large",
  "cut_short",
  "bad_varint",
  "bad_key",
  "number_too_large",
  "out_of_range",
  "wrong_type",
  "duplicate",
  "missing",
  "too_short",
  "too_long",
  "too_many",
  "bad_text",
  "bad_unknown",
];

const NO_HANDLE = 0xff_ff_ff_ff;

const exported = <F>() => custom<F>((value) => is(callable(), value));

const exportsSchema = object({
  memory: instance(WebAssembly.Memory),
  blood_alloc: exported<(size: number, align: number) => number>(),
  blood_free: exported<(at: number, size: number) => void>(),
  check_open: exported<() => bigint>(),
  check_recode:
    exported<(handle: bigint, root: number, mode: number, at: number, size: number) => number>(),
  check_load: exported<(handle: bigint, keep: number, at: number, size: number) => number>(),
  check_encode: exported<(handle: bigint, root: number, at: number, size: number) => number>(),
  check_size: exported<(message: number) => number>(),
  check_read: exported<(handle: bigint, at: number, size: number) => number>(),
});

export type Answer =
  | { readonly kind: "value"; readonly bytes: Uint8Array; readonly about: string }
  | { readonly kind: "unreadable"; readonly reason: string; readonly at: number }
  | { readonly kind: "unwritable"; readonly reason: string; readonly field: string };

const reasonOf = (code: number | undefined): CodecRefusal => {
  const reason = reasons[code ?? -1];
  assert.ok(reason !== undefined, `Blood gave the unknown reason ${code}`);

  return reason;
};

const answerOf = (reply: Uint8Array): Answer => {
  const view = new DataView(reply.buffer, reply.byteOffset, reply.length);
  const text = new TextDecoder();

  switch (reply[0]) {
    case 0: {
      const end = 5 + view.getUint32(1, true);

      return { kind: "value", bytes: reply.slice(5, end), about: text.decode(reply.slice(end)) };
    }

    case 1:
      return {
        kind: "unreadable",
        reason: reasonOf(reply[1]),
        at: Number(view.getBigUint64(2, true)),
      };
    case 2: {
      const [message = "", field] = text.decode(reply.slice(2)).split(".");

      return {
        kind: "unwritable",
        reason: reasonOf(reply[1]),
        field: field === undefined ? message : `${message}.${camel(field)}`,
      };
    }

    default:
      throw new Error("Blood gave no answer");
  }
};

/** One instance of the codec. The first call that throws loses it, and later calls name that error. */
export interface Blood {
  /** Reads a message, writes it again and names every field. */
  readonly recode: (root: string, data: Uint8Array) => Answer;
  /** The same without the names. */
  readonly rewrite: (root: string, data: Uint8Array) => Answer;
  readonly read: (root: string, data: Uint8Array) => Answer;
  /** Reads an input with entries, then each entry. Says how many it read. */
  readonly load: (data: Uint8Array, keep: boolean) => number;
  readonly encode: (root: string, described: Uint8Array) => Answer;
  /** The bytes of one message in a list, by its place in the schema. */
  readonly sizeOf: (message: number) => number;
  readonly memory: () => number;
}

export const loadBlood = async (schema: Schema): Promise<Blood> => {
  const names = schema.messages.filter(({ root }) => root !== undefined).map(({ name }) => name);
  const made = await WebAssembly.instantiate(await readBuilt("codec"), {});
  const wasm = parse(exportsSchema, { ...made.instance.exports });
  const { memory } = wasm;
  const handle = wasm.check_open();
  let stopped: { readonly error: unknown } | undefined;

  const whileAlive = <T>(work: () => T): T => {
    if (stopped !== undefined) {
      throw new Error("the codec stopped and gets no more calls", { cause: stopped.error });
    }

    try {
      return work();
    } catch (error) {
      stopped = { error };
      throw error;
    }
  };

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const at = wasm.blood_alloc(Math.max(size, 1), 16) >>> 0;
    assert.notEqual(at, 0, `no room for ${size} bytes`);

    const result = work(at);

    wasm.blood_free(at, Math.max(size, 1));

    return result;
  };

  const reply = (size: number): Answer => {
    assert.notEqual(size, NO_HANDLE, "Blood lost its session");

    return withBuffer(size, (at) => {
      assert.equal(wasm.check_read(handle, at, size), size);

      return answerOf(new Uint8Array(memory.buffer).slice(at, at + size));
    });
  };

  const give = (data: Uint8Array, work: (at: number, size: number) => number): number =>
    withBuffer(data.length, (at) => {
      new Uint8Array(memory.buffer).set(data, at);

      return work(at, data.length) >>> 0;
    });

  const recode = (root: string, mode: number, data: Uint8Array): Answer =>
    whileAlive(() =>
      reply(
        give(data, (at, size) => wasm.check_recode(handle, names.indexOf(root), mode, at, size)),
      ),
    );

  return {
    recode: (root, data) => recode(root, 2, data),
    rewrite: (root, data) => recode(root, 1, data),
    read: (root, data) => recode(root, 0, data),
    load: (data, keep) =>
      whileAlive(() => give(data, (at, size) => wasm.check_load(handle, keep ? 1 : 0, at, size))),
    encode: (root, described) =>
      whileAlive(() =>
        reply(
          give(described, (at, size) => wasm.check_encode(handle, names.indexOf(root), at, size)),
        ),
      ),
    sizeOf: (message) => whileAlive(() => wasm.check_size(message)),
    memory: () => memory.buffer.byteLength,
  };
};

const isOptional = ({ type }: Field): boolean => type.kind === "message" && !type.required;
const hex = (value: Uint8Array): string => Buffer.from(value).toString("hex");

const asBytes = (value: PlainValue): Uint8Array => parse(instance(Uint8Array), value);

const nameValue = (schema: Schema, type: FieldType, value: PlainValue): string => {
  switch (type.kind) {
    case "flag":
      return value === true ? "f1" : "f0";
    case "unsigned":
    case "signed":
    case "enum":
      return `n${String(value)}`;
    case "text":
      return `t${Buffer.from(String(value)).toString("hex")}`;
    case "bytes":
      return `b${hex(asBytes(value))}`;
    case "message":
      return nameFields(schema, messageOf(schema, type.name), asPlain(value));
  }
};

/** The value with the name of every field, as `describe` in Blood writes it. */
export const nameFields = (schema: Schema, message: Message, plain: Plain): string => {
  const parts = slotsOf(message).map((slot) => {
    if (slot.kind === "oneof") {
      const chosen = asPlain(plain[camel(slot.oneof.name)]);
      const member = slot.members.find(({ name }) => camel(name) === chosen["case"]);

      const shown =
        member === undefined
          ? "?"
          : `${member.name}:${nameValue(schema, member.type, chosen["value"])}`;

      return `${slot.oneof.name}=${shown};`;
    }

    const { field } = slot;
    const found = plain[camel(field.name)];

    if (field.maxCount !== undefined) {
      const items = asItems(found).map((item) => `${nameValue(schema, field.type, item)},`);

      return `${field.name}=[${items.join("")}];`;
    }

    if (isOptional(field) && found === undefined) {
      return `${field.name}=-;`;
    }

    return `${field.name}=${nameValue(schema, field.type, found)};`;
  });

  const { unknown } = plain;

  return `{${parts.join("")}unknown=b${unknown === undefined ? "" : hex(asBytes(unknown))}}`;
};

const number32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);

  return out;
};

const number64 = (value: number): Uint8Array => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true);

  return out;
};

const packValue = (
  schema: Schema,
  type: FieldType,
  value: PlainValue,
  out: Array<Uint8Array>,
): void => {
  switch (type.kind) {
    case "flag":
      out.push(number32(value === true ? 1 : 0));

      return;
    case "unsigned":
      out.push(type.bits === 32 ? number32(Number(value)) : number64(Number(value)));

      return;
    case "signed":
      out.push(number32(Number(value) < 0 ? 1 : 0), number64(Math.abs(Number(value))));

      return;
    case "enum":
      out.push(number32(Number(value)));

      return;
    case "text":
      packBytes(Buffer.from(String(value)), out);

      return;
    case "bytes":
      packBytes(asBytes(value), out);

      return;
    case "message":
      pack(schema, messageOf(schema, type.name), asPlain(value), out);
  }
};

const packBytes = (value: Uint8Array, out: Array<Uint8Array>): void => {
  out.push(number32(value.length), value);
};

const pack = (schema: Schema, message: Message, plain: Plain, out: Array<Uint8Array>): void => {
  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const chosen = asPlain(plain[camel(slot.oneof.name)]);
      const index = slot.members.findIndex(({ name }) => camel(name) === chosen["case"]);
      const member = slot.members[index];
      out.push(number32(index + 1));

      if (member !== undefined) {
        packValue(schema, member.type, chosen["value"], out);
      }

      continue;
    }

    const { field } = slot;
    const found = plain[camel(field.name)];

    if (field.maxCount !== undefined) {
      const items = asItems(found);
      out.push(number32(items.length));

      for (const item of items) {
        packValue(schema, field.type, item, out);
      }
    } else if (isOptional(field)) {
      out.push(number32(found === undefined ? 0 : 1));

      if (found !== undefined) {
        packValue(schema, field.type, found, out);
      }
    } else {
      packValue(schema, field.type, found, out);
    }
  }

  packBytes(plain["unknown"] === undefined ? new Uint8Array() : asBytes(plain["unknown"]), out);
};

/** The value without keys and limits, as `take` in Blood reads it. */
export const packed = (schema: Schema, message: Message, plain: Plain): Uint8Array => {
  const out: Array<Uint8Array> = [];
  pack(schema, message, plain, out);

  return Uint8Array.from(Buffer.concat(out));
};
