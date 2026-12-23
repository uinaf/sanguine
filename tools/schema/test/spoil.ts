import { slotsOf } from "../src/layout.ts";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { below, pick, type Random } from "./random.ts";
import { makeMessage, messageOf, type Plain } from "./values.ts";

type Spoiler = () => void;

const spoiled = (type: FieldType, random: Random): readonly unknown[] => {
  switch (type.kind) {
    case "unsigned": {
      const widest = type.bits === 32 ? 2 ** 32 - 1 : 2 ** 53;

      return [...(type.min > 0 ? [type.min - 1] : []), ...(type.max < widest ? [type.max + 1] : [])];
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
      });
    }

    const held = holder[name];

    if (field.type.kind === "message" && held !== undefined) {
      collect(schema, messageOf(schema, field.type.name), held as Plain, random, out);
    }
  };

  out.push(() => {
    value["unknown"] = strangeUnknown(random);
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
      if (maxCount > 10_000) return;
      const one = items[0] ?? makeItem(schema, field, random);
      value[name] = Array.from({ length: maxCount + 1 }, () => one);
    });
    for (const spoil of spoiled(field.type, random)) {
      out.push(() => {
        value[name] = [...items, spoil];
      });
    }
  }
};

const makeItem = (schema: Schema, field: Field, random: Random): unknown =>
  field.type.kind === "message"
    ? makeMessage(schema, messageOf(schema, field.type.name), random).value
    : new Uint8Array(1);

/** Makes a message and breaks one to three things in it. */
export const spoiledMessage = (schema: Schema, message: Message, random: Random): Plain => {
  const { value } = makeMessage(schema, message, random);

  for (let count = 1 + below(random, 3); count > 0; count -= 1) {
    const spoilers: Spoiler[] = [];
    collect(schema, message, value, random, spoilers);
    spoilers[below(random, spoilers.length)]?.();
  }

  return value;
};
