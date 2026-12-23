import { slotsOf } from "../src/layout.ts";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { below, pick, type Random } from "./random.ts";
import { makeMessage, messageOf, type Plain } from "./values.ts";

/** Breaks one thing. Says whether the message is now too long to break more. */
type Spoiler = () => boolean | undefined;

const spoiled = (type: FieldType, random: Random): readonly unknown[] => {
  switch (type.kind) {
    case "unsigned": {
      const widest = type.bits === 32 ? 2 ** 32 - 1 : 2 ** 53;

      return [
        ...(type.min > 0 ? [type.min - 1] : []),
        ...(type.max < widest ? [type.max + 1] : []),
      ];
    }
    case "signed":
      return [2 ** 53, -(2 ** 53)];
    case "enum":
      return [0, 2 ** 31, 2 ** 32 - 1];
    case "text":
      return ["", "x".repeat(type.maxBytes + 1), `${"x".repeat(type.maxBytes - 1)}é`];
    case "bytes":
      return [
        new Uint8Array(Math.max(type.minBytes - 1, 0)),
        ...(type.maxBytes < 100_000 ? [new Uint8Array(type.maxBytes + 1)] : []),
        new Uint8Array(below(random, 40)),
      ];
    case "flag":
    case "message":
      return [];
  }
};

const strangeUnknown = (random: Random): Uint8Array =>
  pick(random, [
    Uint8Array.of(0xf8, 0x07, 1),
    Uint8Array.of(8, 1),
    Uint8Array.of(0xfa, 0x07, 5, 1),
    Uint8Array.of(0xf8),
    Uint8Array.of(0xfd, 0x07, 1, 2, 3, 4),
    Uint8Array.of(0xfb, 0x07),
    Uint8Array.from({ length: 1 + below(random, 6) }, () => below(random, 256)),
  ]);

const collect = (
  schema: Schema,
  message: Message,
  value: Plain,
  random: Random,
  out: Spoiler[],
): void => {
  const visit = (field: Field, holder: Plain, name: string): void => {
    for (const next of spoiled(field.type, random)) {
      out.push(() => {
        holder[name] = next;

        return false;
      });
    }

    const held = holder[name];

    if (field.type.kind === "message" && held !== undefined) {
      collect(schema, messageOf(schema, field.type.name), held as Plain, random, out);
    }
  };

  out.push(() => {
    value["unknown"] = strangeUnknown(random);

    return false;
  });

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const chosen = value[camel(slot.oneof.name)] as Plain;
      const member = slot.members.find(({ name }) => camel(name) === chosen["case"]);
      if (member !== undefined) visit(member, chosen, "value");
      continue;
    }

    const { field } = slot;
    const name = camel(field.name);

    if (field.maxCount === undefined) {
      visit(field, value, name);
      continue;
    }

    const items = value[name] as unknown[];
    const holder = { ...items } as Plain;
    const { maxCount } = field;

    for (const index of items.keys()) {
      visit(field, holder, String(index));
    }

    out.push(() => {
      if (maxCount > 10_000) return false;
      const one = smallest(schema, field.type);
      value[name] = Array.from({ length: maxCount + 1 }, () => one);

      return true;
    });
    for (const spoil of spoiled(field.type, random)) {
      out.push(() => {
        value[name] = [...items, spoil];

        return false;
      });
    }
  }
};

const smallest = (schema: Schema, type: FieldType): unknown => {
  switch (type.kind) {
    case "flag":
      return false;
    case "unsigned":
    case "enum":
      return type.min;
    case "signed":
      return 0;
    case "text":
      return "x".repeat(type.minBytes);
    case "bytes":
      return new Uint8Array(type.minBytes);
    case "message": {
      const out: Plain = { unknown: undefined };

      for (const slot of slotsOf(messageOf(schema, type.name))) {
        if (slot.kind === "oneof") {
          out[camel(slot.oneof.name)] = { case: "unknown" };
        } else if (slot.field.maxCount !== undefined) {
          out[camel(slot.field.name)] = [];
        } else {
          const { type: inner } = slot.field;
          const isAbsent = inner.kind === "message" && !inner.required;
          out[camel(slot.field.name)] = isAbsent ? undefined : smallest(schema, inner);
        }
      }

      return out;
    }
  }
};

/** Makes a message and breaks one to three things in it. */
export const spoiledMessage = (schema: Schema, message: Message, random: Random): Plain => {
  const { value } = makeMessage(schema, message, random);

  for (let count = 1 + below(random, 3); count > 0; count -= 1) {
    const spoilers: Spoiler[] = [];
    collect(schema, message, value, random, spoilers);
    if (spoilers[below(random, spoilers.length)]?.() === true) break;
  }

  return value;
};
