import { type Change, maxSize } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  brief,
  bytesOf,
  create,
  created,
  createdIn,
  createIn,
  decide,
  edit,
  entry,
  fieldSet,
  load,
  newCore,
  object,
  deleted,
  moveTo,
  remove,
  set,
  setOrder,
  setPoint,
  stored,
  tell,
} from "./words.ts";

const longest = 65_536;
const text = (length: number): string => "a".repeat(length);

const room = maxSize.canvasObject - 520 - 4 * 257 - 3 * longest;

const fields = (last: number) => ({
  a: text(longest),
  b: text(longest),
  c: text(longest),
  d: text(last),
});

test("an object may be as large as the limit, and no larger", async () => {
  const core = await newCore();

  expect(tell(core, decide(edit("A1/x", "ann", [create("card", fields(room + 1))])))).toEqual({
    answers: ["A1 refused objectTooLarge"],
  });
  expect(tell(core, decide(edit("A2/x", "ann", [create("card", fields(room))])))).toMatchObject({
    after: 0,
  });
  tell(core, stored(1));
  expect(
    tell(
      core,
      decide(
        edit("A3/x", "ann", [set("card", "d", text(room + 1))]),
        edit("A4/x", "ann", [set("card", "e", null)]),
        edit("A5/x", "ann", [set("card", "d", text(room - 1)), set("card", "d", text(room))]),
        edit("A6/x", "ann", [remove("card")]),
      ),
    ),
  ).toMatchObject({ after: 1 });
  expect(tell(core, stored(3))).toMatchObject({
    answers: [
      "A3 refused objectTooLarge",
      "A4 refused objectTooLarge",
      "A5 saved at 2",
      "A6 saved at 3",
    ],
  });
});

test("a field that is added later counts with its name", async () => {
  const core = await newCore();
  const name = "n".repeat(64);
  const rest = maxSize.canvasObject - 520 - 3 * 257 - 3 * longest - 256 - name.length;
  const { a, b, c } = fields(0);

  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card", { a, b, c })]))));
  expect(brief(core, decide(edit("A1/x", "ann", [set("card", name, text(rest + 1))])))).toBe(
    "A1 refused objectTooLarge",
  );
  expect(brief(core, decide(edit("A2/x", "ann", [set("card", name, text(rest))])))).toBe(
    "1 to store after 1",
  );
});

test("the size of a text is its number of bytes", async () => {
  const core = await newCore();
  const wide = "\u00e9".repeat(room / 2);

  expect(
    tell(
      core,
      decide(
        edit("A1/x", "ann", [create("card", { ...fields(0), d: `${wide}a` })]),
        edit("A2/x", "ann", [create("card", { ...fields(0), d: wide })]),
      ),
    ),
  ).toMatchObject({ after: 0 });
  expect(tell(core, stored(1))).toMatchObject({
    answers: ["A1 refused objectTooLarge", "A2 saved at 1"],
  });
});

const withBytes = (size: number): Change =>
  create("card", { ...fields(0), d: new Uint8Array(size) });

test("the size of a bytes value is its number of bytes", async () => {
  const core = await newCore();
  expect(brief(core, decide(edit("A1/x", "ann", [withBytes(room + 1)])))).toBe(
    "A1 refused objectTooLarge",
  );
  expect(brief(core, decide(edit("A2/x", "ann", [withBytes(room)])))).toBe("1 to store after 0");
});

const eightSets = 1024 + 8 * 261 + 15 * longest;
const left = maxSize.entry - eightSets - 261;

const full = (last: number): Array<Change> => [
  ...Array.from({ length: 8 }, () => set("card", "x", text(longest))),
  set("card", "y", text(last)),
];

test("an entry may be as large as the limit, and no larger", async () => {
  const core = await newCore();

  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card")]))));
  expect(
    tell(
      core,
      decide(
        edit("A1/x", "ann", full(left + 1)),
        edit("A2/x", "ann", [...full(left + 1), remove("none")]),
        edit("A3/x", "ann", full(left)),
      ),
    ),
  ).toMatchObject({ after: 1 });
  expect(tell(core, stored(2))).toMatchObject({
    answers: ["A1 refused editTooLarge", "A2 refused objectMissing", "A3 saved at 2"],
  });
});

const levels = 64;
const nameAt = (level: number): string => `level${level}`.padEnd(8, "-");

const chain = Array.from({ length: levels }, (_, at) =>
  createdIn(nameAt(at + 1), at === 0 ? "top 80" : `${nameAt(at)} 80`),
);

const [deepest, above] = [nameAt(levels), nameAt(levels - 1)];

test.for<[string, number, Change]>([
  ["a set point", 256 + 8, setPoint(deepest, above, [1, 1])],
  ["a set order", 512 + 8, setOrder(deepest, `${above} ${"ff".repeat(64)}`)],
  ["a move", 768 + 8, moveTo(deepest, above, `${nameAt(1)} 80`)],
  ["a create", 512 + 3 + 4, createIn("new", `${above} 80`)],
  ["a delete with 63 ancestors", 512 + 8 + 4 + 63 * 256, remove(deepest, above)],
])("%s counts %i in the size of an entry", async ([, size, change]) => {
  const core = await newCore();
  const rest = left - size;

  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card"), ...chain]))));
  expect(
    tell(
      core,
      decide(
        edit("A1/x", "ann", [...full(rest + 1), change]),
        edit("A2/x", "ann", [...full(rest), change]),
      ),
    ),
  ).toMatchObject({ after: 1 });
  expect(tell(core, stored(2))).toMatchObject({
    answers: ["A1 refused editTooLarge", "A2 saved at 2"],
  });
});

test("the largest object on the last level can be deleted", async () => {
  const core = await newCore();
  const whole = maxSize.canvasObject - 520 - 4 * 257 - 3 * longest;
  const object = create("deep", fields(whole), "card", `${above} 80`);

  tell(core, load(0, bytesOf(entry("S1/s", "ann", chain.slice(0, -1)))));
  expect(brief(core, decide(edit("A1/x", "ann", [object])))).toBe("1 to store after 1");
  tell(core, stored(2));
  expect(brief(core, decide(edit("A2/x", "ann", [remove("deep", above)])))).toBe(
    "1 to store after 2",
  );
});

test("a stored entry above a limit is never applied", async () => {
  const core = await newCore();

  const sets = (last: number) => [
    fieldSet("card", "x", text(longest), null),
    ...Array.from({ length: 7 }, () => fieldSet("card", "x", text(longest), text(longest), "ann")),
    fieldSet("card", "y", text(last), null),
  ];

  expect(
    tell(core, load(0, bytesOf(entry("A1/x", "ann", [created("card", fields(room + 1))])))),
  ).toBe("fault badEntry");
  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card")]))));
  expect(tell(core, load(1, bytesOf(entry("A1/x", "ann", sets(left + 1)))))).toBe("fault badEntry");
  expect(tell(core, load(1, bytesOf(entry("A1/x", "ann", sets(left)))))).toBe("nothing");
  expect(
    tell(
      core,
      load(
        2,
        bytesOf(
          entry("A2/x", "ann", [
            deleted(object("card", { x: [text(longest), "ann"], y: [text(left), "ann"] })),
          ]),
        ),
      ),
    ),
  ).toBe("nothing");
});

test("a stored entry with too many new objects is never applied", async () => {
  const core = await newCore();

  const objects = (last: number) =>
    ["one1", "two2", "six6", "ten0"].map((id, index) =>
      created(id, fields(index === 3 ? last : room)),
    );

  expect(brief(core, load(0, bytesOf(entry("A1/x", "ann", objects(room - 1023)))))).toBe(
    "fault badEntry",
  );
  expect(brief(core, load(0, bytesOf(entry("A1/x", "ann", objects(room - 1024)))))).toBe("nothing");
});
