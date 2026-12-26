import { expect, test } from "vite-plus/test";
import {
  decodeEditContent,
  type EditContent,
  encodeEditContent,
  maxBytes,
} from "../../../proto/gen/v1.ts";
import { encode, Writer } from "../../../proto/ts/wire.ts";
import { inOtherLibrary } from "./schema.ts";
import { editName, refusalOf } from "./values.ts";

const MOST_BYTES = 65_536;

const editOf = (texts: ReadonlyArray<string>): EditContent => ({
  changes: texts.map((value) => ({
    kind: {
      case: "setField",
      value: {
        type: "t",
        objectId: "o",
        field: { name: "n", value: { kind: { case: "text", value } } },
      },
    },
    seenUpTo: 0,
  })),
  run: 0,
  countsIn: "",
  ...editName,
});

const inOther = (texts: ReadonlyArray<string>): Buffer => {
  const type = inOtherLibrary("EditContent");

  const changes = texts.map((text) => ({
    setField: { type: "t", objectId: "o", field: { name: "n", value: { text } } },
  }));

  return Buffer.from(type.encode({ changes, ...editName }).finish());
};

const isSame = (texts: ReadonlyArray<string>): boolean => {
  const written = encodeEditContent(editOf(texts));

  return written.ok && inOther(texts).equals(written.bytes);
};

const endsOfEachSize = ["\u0000", "x", "\u007f", "\u0080", "é", "\u07ff", "\u0800", "漢", "\uffff"];
const pairs = ["\u{10000}", "🩸", "\u{10ffff}"];
const lengths = [0, 1, 31, 32, 33, 340, 341, 342, 5000];

const repeated = (character: string, length: number): string =>
  character.repeat(Math.floor(length / character.length));

const joined = (text: string): string =>
  Array.from(text).reduce((whole, character) => whole + character, "");

const cut = (text: string): string => `<<${text}>>`.slice(2, -2);

for (const character of [...endsOfEachSize, ...pairs]) {
  const name = `U+${(character.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`;

  test(`texts with ${name} have the bytes that another library writes`, () => {
    const wrong = lengths.flatMap((length) => {
      const plain = repeated(character, length);
      const late = `${"x".repeat(length)}${character}`;

      const texts = {
        ...{ plain, late, joined: joined(plain), cut: cut(plain) },
        ...{ "late and cut": cut(late), "at both ends": `${character}${late}` },
      };

      return Object.entries(texts).flatMap(([kind, text]) =>
        isSame([text]) ? [] : [`${kind}, ${length}`],
      );
    });

    expect(wrong).toEqual([]);
  });

  test(`a text with ${name} may have ${MOST_BYTES} bytes and not one more`, () => {
    const size = Buffer.byteLength(character);
    const most = character.repeat(Math.floor(MOST_BYTES / size)) + "x".repeat(MOST_BYTES % size);
    const written = encodeEditContent(editOf([most]));

    expect(written.ok ? refusalOf(decodeEditContent(written.bytes)) : written).toBe("accepted");
    expect(refusalOf(encodeEditContent(editOf([`${most}x`])))).toEqual({
      reason: "too_long",
      field: "Value.text",
    });
  });
}

const halves = ["\ud800", "\udbff", "\udc00", "\udfff"];

for (const half of halves) {
  test(`half of a pair is refused everywhere in a text: ${half.charCodeAt(0).toString(16)}`, () => {
    for (const around of ["", "x", "x".repeat(40), "漢".repeat(40)]) {
      for (const text of [`${half}${around}`, `${around}${half}`, `${around}${half}${around}`]) {
        expect(refusalOf(encodeEditContent(editOf([text])))).toEqual({
          reason: "bad_text",
          field: "Value.text",
        });
      }
    }
  });
}

test("long texts fill a message to its limit and not one byte more", () => {
  const texts = Array.from({ length: 16 }, () => "漢".repeat(21_820));
  const rest = maxBytes.editContent - inOther([...texts, "x".repeat(200)]).length + 200;
  const full = [...texts, "x".repeat(rest)];

  expect(inOther(full).length).toBe(maxBytes.editContent);
  expect(isSame(full)).toBe(true);
  expect(refusalOf(encodeEditContent(editOf([...texts, "x".repeat(rest + 1)])))).toEqual({
    reason: "message_too_large",
    field: "EditContent",
  });
});

type SetText = { readonly objectId: string; readonly name: string; readonly text: string };

const bytesOf = (sets: ReadonlyArray<SetText>): Buffer => {
  const type = inOtherLibrary("EditContent");

  const changes = sets.map(({ objectId, name, text }) => ({
    setField: { type: "t", objectId, field: { name, value: { text } } },
  }));

  return Buffer.from(type.encode({ changes, ...editName }).finish());
};

const written = (sets: ReadonlyArray<SetText>) =>
  encodeEditContent({
    changes: sets.map(({ objectId, name, text }) => ({
      kind: {
        case: "setField",
        value: {
          type: "t",
          objectId,
          field: { name, value: { kind: { case: "text", value: text } } },
        },
      },
      seenUpTo: 0,
    })),
    run: 0,
    countsIn: "",
    ...editName,
  });

const filler = (length: number): SetText => ({
  objectId: "o",
  name: "n",
  text: "x".repeat(length),
});

const upToTheLimit = (first: Partial<SetText>): ReadonlyArray<SetText> => {
  const sets = [{ ...filler(1), ...first }];

  while (bytesOf(sets).length < maxBytes.editContent - 61_000) {
    sets.push(filler(40_000));
  }

  const left = maxBytes.editContent - bytesOf([...sets, filler(20_000)]).length;

  return [...sets, filler(20_000 + left)];
};

for (const text of ["Straße und Öl", "Мы вместе. ".repeat(40), "a漢 é🩸".repeat(3000)]) {
  test(`a text of ${text.length} characters at the limit of the message keeps its bytes`, () => {
    const sets = upToTheLimit({ text });
    const result = written(sets);

    expect(bytesOf(sets).length).toBe(maxBytes.editContent);
    expect(result.ok && bytesOf(sets).equals(result.bytes)).toBe(true);
  });
}

const tooLong = [
  { field: "Value.text", first: { text: `${"é".repeat(MOST_BYTES / 2)}x` } },
  { field: "Field.name", first: { name: `${"é".repeat(32)}x` } },
  { field: "SetField.objectId", first: { objectId: `${"é".repeat(32)}x` } },
];

for (const { field, first } of tooLong) {
  test(`at the limit of the message, one byte too many is still refused: ${field}`, () => {
    expect(refusalOf(written(upToTheLimit(first)))).toEqual({ reason: "too_long", field });
  });
}

const withHalf = [
  { field: "Value.text", first: { text: `${"é".repeat(30)}\ud800` } },
  { field: "Field.name", first: { name: `${"é".repeat(30)}\ud800` } },
  { field: "SetField.objectId", first: { objectId: `${"é".repeat(30)}\ud800` } },
];

for (const { field, first } of withHalf) {
  test(`at the limit of the message, half of a pair is still refused: ${field}`, () => {
    expect(refusalOf(written(upToTheLimit(first)))).toEqual({ reason: "bad_text", field });
  });
}

test("a text that is too long and has half of a pair is refused as too long", () => {
  const text = `\ud800${"x".repeat(MOST_BYTES)}`;

  expect(refusalOf(encodeEditContent(editOf([text])))).toEqual({
    reason: "too_long",
    field: "Value.text",
  });
});

test("a text takes a buffer of three bytes for each of its characters and no more", () => {
  const writer = new Writer();
  writer.reset(16 * MOST_BYTES, "Test");
  writer.text(10, "x".repeat(MOST_BYTES), 0, MOST_BYTES, "Test.text");

  expect(writer.data.length).toBeLessThanOrEqual(3 * MOST_BYTES);
});

test("the buffer of a large message is not kept for the next one", () => {
  const sizeAfter = (length: number): number => {
    let size = 0;
    encode("x".repeat(length), 16 * MOST_BYTES, "Test", (writer, text) => {
      writer.text(10, text, 0, MOST_BYTES, "Test.text");
    });
    encode("", MOST_BYTES, "Test", (writer) => {
      size = writer.data.length;
    });

    return size;
  };

  expect(sizeAfter(10_000)).toBeGreaterThan(10_000);
  expect(sizeAfter(MOST_BYTES)).toBeLessThanOrEqual(MOST_BYTES);
});
