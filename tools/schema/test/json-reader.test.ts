import { editName } from "./values.ts";
import { expect, test } from "vite-plus/test";
import {
  type EditContentJson,
  type Json,
  readClientMessageJson,
  readEditContentJson,
  readServerMessageJson,
  writeEditContentJson,
} from "../../../proto/gen/v1.json.ts";

const nameJson = { madeIn: "history", madeAt: 0, random: "AAAAAAAAAAAAAAAAAAAAAA==" };

const withField = (field: Json): Json => ({
  changes: [
    { kind: { case: "setField", value: { type: "t", objectId: "card", field } }, seenUpTo: 0 },
  ],
  run: 0,
  countsIn: "",
  ...nameJson,
});

const title = { name: "title", value: { kind: { case: "text", value: "Paint" } } };
const inField = ["changes", 0, "kind", "value", "field"];

const saying = (json: Json) => {
  const read = readEditContentJson(json);

  return read.ok ? "read" : read.refusal;
};

test("an edit comes back from JSON as it was", () => {
  const content = {
    changes: [
      {
        kind: {
          case: "setField",
          value: {
            type: "t",
            objectId: "card",
            field: {
              name: "scan",
              value: { kind: { case: "data", value: Uint8Array.of(0, 1, 254, 255) } },
            },
          },
        },
        seenUpTo: 7,
      },
    ],
    run: 0,
    countsIn: "history",
    ...editName,
  } as const;

  const json: EditContentJson = {
    changes: [
      {
        kind: {
          case: "setField",
          value: {
            type: "t",
            objectId: "card",
            field: { name: "scan", value: { kind: { case: "data", value: "AAH+/w==" } } },
          },
        },
        seenUpTo: 7,
      },
    ],
    run: 0,
    countsIn: "history",
    ...nameJson,
  };

  expect(writeEditContentJson(content)).toEqual({ ok: true, json });
  expect(readEditContentJson(structuredClone(json))).toEqual({
    ok: true,
    value: content,
  });
});

test.each<[what: string, field: Json, reason: string, ...at: Array<string>]>([
  ["a key that the protocol lacks", { ...title, nmae: "x" }, "unknown_key", "nmae"],
  ["the key __proto__", JSON.parse('{"name":"a","__proto__":1}'), "unknown_key", "__proto__"],
  ["no name", { value: title.value }, "missing", "name"],
  ["a number for a name", { ...title, name: 1 }, "wrong_type", "name"],
  ["a name of 65 bytes", { ...title, name: "x".repeat(65) }, "too_long", "name"],
  ["half a letter", { ...title, name: "\ud800" }, "bad_text", "name"],
  [
    "an unknown kind",
    { ...title, value: { kind: { case: "colour" } } },
    "unknown_case",
    "value",
    "kind",
    "case",
  ],
  ["no kind", { ...title, value: { kind: {} } }, "missing", "value", "kind", "case"],
  [
    "a value beside an unknown kind",
    { ...title, value: { kind: { case: "unknown", value: 1 } } },
    "unknown_key",
    "value",
    "kind",
    "value",
  ],
  [
    "bytes that are not base64",
    { ...title, value: { kind: { case: "data", value: "a_-=" } } },
    "bad_base64",
    "value",
    "kind",
    "value",
  ],
  [
    "base64 with lost bits",
    { ...title, value: { kind: { case: "data", value: "AB==" } } },
    "bad_base64",
    "value",
    "kind",
    "value",
  ],
  [
    "a number with a fraction",
    { ...title, value: { kind: { case: "whole", value: 1.5 } } },
    "out_of_range",
    "value",
    "kind",
    "value",
  ],
  ["null for an object", null, "wrong_type"],
  ["a list for an object", [], "wrong_type"],
])("%s is refused with its place", (_what, field, reason, ...at) => {
  expect(saying(withField(title))).toBe("read");
  expect(saying(withField(field))).toEqual({ reason, path: [...inField, ...at] });
});

test("what only the whole message shows has the name that the codec gives it", () => {
  const text = "x".repeat(65_536);
  const field = { name: "title", value: { kind: { case: "text", value: text } } };

  const change = {
    kind: { case: "setField", value: { type: "t", objectId: "card", field } },
    seenUpTo: 0,
  };

  const content = {
    changes: Array.from({ length: 17 }, () => change),
    run: 0,
    countsIn: "",
    ...nameJson,
  };

  expect(saying(content)).toMatchObject({ reason: "message_too_large", path: [] });
  expect(
    readClientMessageJson({
      oldestOpenEdit: 1,
      kind: {
        case: "edit",
        value: { ...content, clientId: "A", number: 1, digest: `${"A".repeat(43)}=` },
      },
    }),
  ).toMatchObject({ ok: false, refusal: { reason: "message_too_large", path: ["kind", "value"] } });
});

test("the writer refuses what the codec refuses, and the reader would too", () => {
  expect(writeEditContentJson({ changes: [], run: -1, countsIn: "", ...editName })).toEqual({
    ok: false,
    refusal: { reason: "out_of_range", field: "EditContent.run" },
  });
});

test("nothing that a program can pass makes the reader throw", () => {
  const odd: ReadonlyArray<Json> = [
    ...[undefined, null, true, 0, Number.NaN, Infinity, "", [], {}],
    ...[() => {}, new Date(), new Map(), Object(1), Object("x"), { toString: 1, valueOf: 1 }],
    ...[Object.create(null), Array(3), new Uint8Array(3)],
  ];

  expect(readEditContentJson("{}"), "the text in place of what it says").toEqual({
    ok: false,
    refusal: { reason: "wrong_type", path: [] },
  });

  for (const json of odd) {
    expect(readEditContentJson(json).ok).toBe(false);
    expect(readServerMessageJson({ kind: json }).ok).toBe(false);
    expect(readServerMessageJson({ kind: { case: json } }).ok).toBe(false);
    expect(saying(withField(json))).not.toBe("read");
    expect(saying(withField({ ...title, name: json }))).not.toBe("read");
  }
});

test("the largest bytes that a message may hold are read", () => {
  const deflate = `${"AAAA".repeat(5_500_000)}`;

  expect(
    readServerMessageJson({ kind: { case: "compressed", value: { size: 1, deflate } } }).ok,
  ).toBe(true);
  expect(
    readServerMessageJson({
      kind: { case: "compressed", value: { size: 1, deflate: `${deflate}AA_=` } },
    }),
  ).toMatchObject({ ok: false, refusal: { reason: "bad_base64" } });
});
