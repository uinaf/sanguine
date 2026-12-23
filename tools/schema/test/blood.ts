import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { slotsOf } from "../src/layout.ts";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import type { CodecRefusal } from "../../../proto/gen/v1.ts";
import { messageOf, type Plain } from "./values.ts";

const file = resolve(import.meta.dirname, "../../../blood/dist/schemacheck.wasm");

const reasons: readonly CodecRefusal[] = [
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

export interface Blood {
  /** Reads a message, writes it again and names every field. */
  readonly recode: (root: string, data: Uint8Array) => Answer;
  /** The same without the names. */
  readonly rewrite: (root: string, data: Uint8Array) => Answer;
  readonly read: (root: string, data: Uint8Array) => Answer;
  readonly encode: (root: string, described: Uint8Array) => Answer;
  readonly memory: () => number;
}

export const loadBlood = async (schema: Schema): Promise<Blood> => {
  const names = schema.messages.filter(({ root }) => root !== undefined).map(({ name }) => name);
  assert.ok(existsSync(file), `${file} is missing. Run the build script of tools/schema first.`);
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {});
  const { memory } = instance.exports;
  assert.ok(memory instanceof WebAssembly.Memory);

  const call = (name: string, ...args: readonly (number | bigint)[]): unknown => {
    const found = instance.exports[name];
    assert.ok(typeof found === "function", `no export ${name}`);

    return Reflect.apply(found, undefined, args);
  };
  const handle = call("check_open");
  assert.ok(typeof handle === "bigint");

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const at = Number(call("blood_alloc", Math.max(size, 1), 16)) >>> 0;
    assert.notEqual(at, 0, `no room for ${size} bytes`);

    try {
      return work(at);
    } finally {
      call("blood_free", at, Math.max(size, 1));
    }
  };

  const ask = (
    name: string,
    root: string,
    data: Uint8Array,
    ...mode: readonly number[]
  ): Answer => {
    const size = withBuffer(data.length, (at) => {
      new Uint8Array(memory.buffer).set(data, at);

      return Number(call(name, handle, names.indexOf(root), ...mode, at, data.length)) >>> 0;
    });
    assert.notEqual(size, 0xffff_ffff, "Blood lost its session");

    return withBuffer(size, (at) => {
      assert.equal(call("check_read", handle, at, size), size);

      return answerOf(new Uint8Array(memory.buffer).slice(at, at + size));
    });
  };

  return {
    recode: (root, data) => ask("check_recode", root, data, 2),
    rewrite: (root, data) => ask("check_recode", root, data, 1),
    read: (root, data) => ask("check_recode", root, data, 0),
    encode: (root, described) => ask("check_encode", root, described),
    memory: () => memory.buffer.byteLength,
  };
};

const isOptional = ({ type }: Field): boolean => type.kind === "message" && !type.required;
const hex = (value: Uint8Array): string => Buffer.from(value).toString("hex");

const asPlain = (value: unknown): Plain => {
  assert.ok(typeof value === "object" && value !== null);

  return value as Plain;
};

const asList = (value: unknown): readonly unknown[] => {
  assert.ok(Array.isArray(value));

  return value;
};

const asBytes = (value: unknown): Uint8Array => {
  assert.ok(value instanceof Uint8Array);

  return value;
};

const nameValue = (schema: Schema, type: FieldType, value: unknown): string => {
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
      return nameFields(schema, messageOf(schema, type.name), value);
  }
};

/** The value with the name of every field, as `describe` in Blood writes it. */
export const nameFields = (schema: Schema, message: Message, value: unknown): string => {
  const plain = asPlain(value);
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
      const items = asList(found).map((item) => `${nameValue(schema, field.type, item)},`);

      return `${field.name}=[${items.join("")}];`;
    }
    if (isOptional(field) && found === undefined) return `${field.name}=-;`;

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

const packValue = (schema: Schema, type: FieldType, value: unknown, out: Uint8Array[]): void => {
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
      pack(schema, messageOf(schema, type.name), value, out);
  }
};

const packBytes = (value: Uint8Array, out: Uint8Array[]): void => {
  out.push(number32(value.length), value);
};

const pack = (schema: Schema, message: Message, value: unknown, out: Uint8Array[]): void => {
  const plain = asPlain(value);

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const chosen = asPlain(plain[camel(slot.oneof.name)]);
      const index = slot.members.findIndex(({ name }) => camel(name) === chosen["case"]);
      const member = slot.members[index];
      out.push(number32(index + 1));
      if (member !== undefined) packValue(schema, member.type, chosen["value"], out);
      continue;
    }

    const { field } = slot;
    const found = plain[camel(field.name)];

    if (field.maxCount !== undefined) {
      const items = asList(found);
      out.push(number32(items.length));
      for (const item of items) packValue(schema, field.type, item, out);
    } else if (isOptional(field)) {
      out.push(number32(found === undefined ? 0 : 1));
      if (found !== undefined) packValue(schema, field.type, found, out);
    } else {
      packValue(schema, field.type, found, out);
    }
  }

  packBytes(plain["unknown"] === undefined ? new Uint8Array() : asBytes(plain["unknown"]), out);
};

/** The value without keys and limits, as `take` in Blood reads it. */
export const packed = (schema: Schema, message: Message, value: unknown): Uint8Array => {
  const out: Uint8Array[] = [];
  pack(schema, message, value, out);

  return Uint8Array.from(Buffer.concat(out));
};
