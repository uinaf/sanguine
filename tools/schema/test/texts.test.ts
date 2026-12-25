import { expect, test } from "vite-plus/test";
import {
  decodeEditContent,
  type EditContent,
  encodeEditContent,
  maxBytes,
} from "../../../proto/gen/v1.ts";
import { inOtherLibrary } from "./schema.ts";
import { refusalOf } from "./values.ts";

const MOST_BYTES = 65_536;

const editOf = (texts: ReadonlyArray<string>): EditContent => ({
  changes: texts.map((value) => ({
    kind: {
      case: "setField",
      value: { objectId: "o", field: { name: "n", value: { kind: { case: "text", value } } } },
    },
  })),
});

const inOther = (texts: ReadonlyArray<string>): Buffer => {
  const type = inOtherLibrary("EditContent");

  const changes = texts.map((text) => ({
    setField: { objectId: "o", field: { name: "n", value: { text } } },
  }));

  return Buffer.from(type.encode({ changes }).finish());
};

const isSame = (texts: ReadonlyArray<string>): boolean => {
  const written = encodeEditContent(editOf(texts));

  return written.ok && inOther(texts).equals(written.bytes);
};

/** One character of each length in UTF-8, at both ends of the range that has this length. */
const characters = ["\u0000", "x", "\u007f", "\u0080", "é", "\u07ff", "\u0800", "漢", "\uffff"];
const pairs = ["\u{10000}", "🩸", "\u{10ffff}"];
const lengths = [0, 1, 31, 32, 33, 340, 341, 342, 5000];

const repeated = (character: string, length: number): string =>
  character.repeat(Math.floor(length / character.length));

const joined = (text: string): string =>
  Array.from(text).reduce((whole, character) => whole + character, "");

const cut = (text: string): string => `<<${text}>>`.slice(2, -2);

for (const character of [...characters, ...pairs]) {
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
