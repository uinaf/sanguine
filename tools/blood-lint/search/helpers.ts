import type { Mode, Type } from "./program.ts";
import { type Cell, clone, listOf, number, numberIn, type Value } from "./value.ts";

export type Helper = {
  params: Array<{ mode: Mode; type: Type | "work" }>;
  result: Type;
  owner: "Row" | "Point" | undefined;
  /** Some calls fail. Then `run` throws `stop`. */
  fails?: boolean;
  names: Array<string>;
  declare: (name: string) => string;
  run: (...cells: Array<Cell>) => Value;
};

/** What a call throws when it fails in Blood. */
export const stop = new Error("the call fails");

const field = (cell: Cell | undefined, name: string): Cell => {
  const found = cell?.value.kind === "record" ? cell.value.fields.get(name) : undefined;

  if (found === undefined) {
    throw new Error(`the search has no field ${name} here`);
  }

  return found;
};

const items = (cell: Cell | undefined): Array<Cell> => {
  if (cell?.value.kind !== "list") {
    throw new Error("the search has no list here");
  }

  return cell.value.items;
};

const add = (cell: Cell, amount: number): void => {
  cell.value = number(numberIn(cell) + amount);
};

const readers = ["length", "Length", "len", "get", "f64_size", "total"];

const writers = ["push_len", "PushLen", "next", "get", "len", "clone_from", "Some", "read"];

export const helpers: Record<string, Helper> = {
  grow: {
    params: [{ mode: "mut", type: "list" }],
    result: "num",
    owner: undefined,
    names: writers,
    declare: (name) => `fn ${name}(mut v: Vec<u64>) -> u64 { v.push(7u64); v.len() }`,
    run: (list) => {
      items(list).push({ value: number(7) });

      return number(items(list).length);
    },
  },
  size: {
    params: [
      { mode: "view", type: "list" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    names: readers,
    declare: (name) => `fn ${name}(v: Vec<u64>, n: u64) -> u64 { v.len() * 10u64 + n }`,
    run: (list, n) => number(items(list).length * 10 + numberIn(n)),
  },
  step: {
    params: [{ mode: "mut", type: "row" }],
    result: "num",
    owner: "Row",
    names: writers,
    declare: (name) => `fn ${name}(mut r: Row) -> u64 { r.at += 1u64; 10u64 }`,
    run: (row) => {
      add(field(row, "at"), 1);

      return number(10);
    },
  },
  advance: {
    params: [{ mode: "mut", type: "row" }],
    result: "num",
    owner: "Row",
    fails: true,
    names: writers,
    declare: (name) =>
      `fn ${name}(mut r: Row) -> u64 fails { Bad } { if r.at > 9u64 { fail Bad.Never }; r.at += 1u64; 10u64 }`,
    run: (row) => {
      if (numberIn(field(row, "at")) > 9) {
        throw stop;
      }

      add(field(row, "at"), 1);

      return number(10);
    },
  },
  take: {
    params: [
      { mode: "mut", type: "list" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    fails: true,
    names: writers,
    declare: (name) =>
      `fn ${name}(mut v: Vec<u64>, n: u64) -> u64 fails { Bad } { if v.len() > 4u64 { fail Bad.Never }; v.push(n); v[0u64] += 1u64; v.len() }`,
    run: (list, n) => {
      const [first] = items(list);

      if (items(list).length > 4) {
        throw stop;
      }

      items(list).push({ value: number(numberIn(n)) });

      if (first !== undefined) {
        add(first, 1);
      }

      return number(items(list).length);
    },
  },
  peek: {
    params: [
      { mode: "view", type: "part" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    names: readers,
    declare: (name) => `fn ${name}(v: [u64], n: u64) -> u64 { v[0] * 11u64 + v.len() * 3u64 + n }`,
    run: (list, n) => number(numberIn(items(list)[0]) * 11 + items(list).length * 3 + numberIn(n)),
  },
  store: {
    params: [
      { mode: "mut", type: "row" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: "Row",
    names: writers,
    declare: (name) => `fn ${name}(mut r: Row, n: u64) -> u64 { r.items.push(n); r.at += n; r.at }`,
    run: (row, n) => {
      items(field(row, "items")).push({ value: number(numberIn(n)) });
      add(field(row, "at"), numberIn(n));

      return field(row, "at").value;
    },
  },
  read: {
    params: [
      { mode: "view", type: "row" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: "Row",
    names: readers,
    declare: (name) =>
      `fn ${name}(r: Row, n: u64) -> u64 { r.at * 3u64 + r.items.len() * 5u64 + n }`,
    run: (row, n) =>
      number(numberIn(field(row, "at")) * 3 + items(field(row, "items")).length * 5 + numberIn(n)),
  },
  bump: {
    params: [{ mode: "mut", type: "num" }],
    result: "num",
    owner: undefined,
    names: writers,
    declare: (name) => `fn ${name}(mut n: u64) -> u64 { n += 1u64; 10u64 }`,
    run: (n) => {
      if (n !== undefined) {
        add(n, 1);
      }

      return number(10);
    },
  },
  mix: {
    params: [
      { mode: "view", type: "num" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    names: readers,
    declare: (name) => `fn ${name}(a: u64, b: u64) -> u64 { a + b * 3u64 }`,
    run: (a, b) => number(numberIn(a) + numberIn(b) * 3),
  },
  count: {
    params: [
      { mode: "view", type: "rows" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    names: readers,
    declare: (name) =>
      `fn ${name}(all: Vec<Row>, n: u64) -> u64 { all.len() + all[0].at * 2u64 + n }`,
    run: (rows, n) =>
      number(items(rows).length + numberIn(field(items(rows)[0], "at")) * 2 + numberIn(n)),
  },
  wipe: {
    params: [{ mode: "mut", type: "rows" }],
    result: "num",
    owner: undefined,
    names: writers,
    declare: (name) => `fn ${name}(mut all: Vec<Row>) -> u64 { all[0].at += 4u64; 1u64 }`,
    run: (rows) => {
      add(field(items(rows)[0], "at"), 4);

      return number(1);
    },
  },
  nudge: {
    params: [{ mode: "mut", type: "point" }],
    result: "num",
    owner: "Point",
    names: writers,
    declare: (name) => `fn ${name}(mut p: Point) -> u64 { p.at += 2u64; 1u64 }`,
    run: (point) => {
      add(field(point, "at"), 2);

      return number(1);
    },
  },
  where: {
    params: [
      { mode: "view", type: "point" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: "Point",
    names: readers,
    declare: (name) => `fn ${name}(p: Point, n: u64) -> u64 { p.at * 7u64 + n }`,
    run: (point, n) => number(numberIn(field(point, "at")) * 7 + numberIn(n)),
  },
  refill: {
    params: [{ mode: "mut", type: "maybe" }],
    result: "num",
    owner: undefined,
    names: writers,
    declare: (name) =>
      `fn ${name}(mut o: Option<Vec<u64>>) -> u64 { o = .Some([1u64, 2u64, 3u64]); 2u64 }`,
    run: (maybe) => {
      if (maybe !== undefined) {
        maybe.value = { kind: "maybe", inside: { value: listOf([1, 2, 3]) } };
      }

      return number(2);
    },
  },
  has: {
    params: [
      { mode: "view", type: "maybe" },
      { mode: "view", type: "num" },
    ],
    result: "num",
    owner: undefined,
    names: readers,
    declare: (name) =>
      `fn ${name}(o: Option<Vec<u64>>, n: u64) -> u64 { match o { .Some(v) => v.len() + n, .None => n } }`,
    run: (maybe, n) =>
      number((maybe?.value.kind === "maybe" ? items(maybe.value.inside).length : 0) + numberIn(n)),
  },
  same: {
    params: [{ mode: "view", type: "list" }],
    result: "list",
    owner: undefined,
    names: ["same", "Same", "copied"],
    declare: (name) => `fn ${name}(v: Vec<u64>) -> Vec<u64> { v.clone() }`,
    run: (list) => clone({ kind: "list", items: items(list) }),
  },
  keep: {
    params: [{ mode: "move", type: "list" }],
    result: "list",
    owner: undefined,
    names: ["keep", "Keep"],
    declare: (name) => `fn ${name}(move v: Vec<u64>) -> Vec<u64> { v }`,
    run: (list) => clone({ kind: "list", items: items(list) }),
  },
  run: {
    params: [{ mode: "view", type: "work" }],
    result: "num",
    owner: undefined,
    names: ["run", "Run"],
    declare: (name) => `fn ${name}(work: () -> u64) -> u64 { work() }`,
    run: (work) => work?.value ?? number(0),
  },
  seen: {
    params: [{ mode: "view", type: "list" }],
    result: "num",
    owner: undefined,
    names: ["seen"],
    declare: (name) =>
      `fn ${name}(v: Vec<u64>) -> u64 { let sum: u64 = v.len() * 3u64; for x in v { sum = (sum * 5u64 + x) % 9973u64 }; sum }`,
    run: (list) =>
      number(
        items(list).reduce(
          (sum, item) => (sum * 5 + numberIn(item)) % 9973,
          items(list).length * 3,
        ),
      ),
  },
  blend: {
    params: [{ mode: "view", type: "num" }],
    result: "num",
    owner: undefined,
    names: ["blend"],
    declare: (name) => `fn ${name}(sum: u64) -> u64 { (sum * 31u64) % 65521u64 }`,
    run: (sum) => number((numberIn(sum) * 31) % 65_521),
  },
  late: {
    params: [
      { mode: "view", type: "num" },
      { mode: "view", type: "work" },
    ],
    result: "num",
    owner: undefined,
    names: ["late", "Late"],
    declare: (name) =>
      `fn ${name}(n: u64, work: () -> u64) -> u64 { let m = work(); n * 2u64 + m }`,
    run: (n, work) => number(numberIn(n) * 2 + numberIn(work)),
  },
};

const fixed = `
struct Row { at: u64, items: Vec<u64> }

@derive(Copy)
struct Point { at: u64 }

enum Bad { Never }

fn check() fails { Bad } { if [1u64].len() == 0u64 { fail Bad.Never } }
`;

/** The declarations that a program uses. Another package can use them only with `pub`. */
export function declarationsFor(names: Map<string, string>, isPublic: boolean): string {
  const used = [...names].flatMap(([key, name]) => helpers[key]?.declare(name) ?? []);
  const text = `${fixed}${used.join("\n")}`;

  return isPublic
    ? text
        .replaceAll(/^(?=struct|enum|fn)/gmu, "pub ")
        .replaceAll(/(?<=struct \w+ \{ |u64, )(?=at:|items:)/gu, "pub ")
    : text;
}
