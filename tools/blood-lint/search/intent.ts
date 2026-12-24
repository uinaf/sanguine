import type { Random } from "./random.ts";

/**
 * A program that takes a value out of a place, hands it through some steps, changes it, and reads the
 * place back. The change is meant for that place. After an open `.clone()` it is meant for the copy.
 * This does not ask whether Blood may copy on the way: it asks whether the change arrived.
 */
export type Intent = { text: string; right: string };

type Kind = {
  name: string;
  make: (value: number) => string;
  read: (place: string) => string;
  changes: Array<(place: string) => string>;
};

type Held = { text: string; isName: boolean };

type Step = { open: string; close?: string; next: Held };

const changed = 8;

const kinds: Array<Kind> = [
  {
    name: "Cell",
    make: (value) => `Cell { n: ${value}u64 }`,
    read: (place) => `${place}.n`,
    changes: [
      (place) => `${place}.n = ${changed}u64`,
      (place) => `set(mut ${place})`,
      (place) => `${place}.put()`,
      (place) => `${place} = Cell { n: ${changed}u64 }`,
      (place) => `let _ = std.mem.replace(mut ${place}, Cell { n: ${changed}u64 })`,
      (place) => `set(mut (${place}))`,
      (place) => `set(mut if k == 1u64 { ${place} } else { cells[0u64] })`,
      (place) => `set(mut match k { 1 => (${place}, k).0, _ => (cells[0u64], k).0 })`,
    ],
  },
  {
    name: "Vec<u64>",
    make: (value) => `[${value}u64, 1u64]`,
    read: (place) => `${place}[0u64]`,
    changes: [
      (place) => `${place}[0u64] = ${changed}u64`,
      (place) => `${place}[k - 1u64] = ${changed}u64`,
      (place) => `fill(mut ${place})`,
      (place) => `${place} = [${changed}u64]`,
      (place) => `${place}.clear()\n${place}.push(${changed}u64)`,
      (place) => `for one in mut ${place} { one = ${changed}u64 }`,
    ],
  },
  {
    name: "str",
    make: (value) => `"${"x".repeat(value)}"`,
    read: (place) => `${place}.len()`,
    changes: [(place) => `${place} = "${"y".repeat(changed)}"`, (place) => `write(mut ${place})`],
  },
];

const always = (type: string): string => `
struct Cell { n: u64 }
struct Bag { one: ${type}, many: Vec<${type}>, at: u64 }
enum Either { Full(${type}), Named { one: ${type}, at: u64 }, Empty }
enum Bad { Never }
fn check() fails { Bad } { if [1u64].len() == 0u64 { fail Bad.Never } }
`;

/** Blood refuses a program with a bad function, so a program gets only the functions that it calls. */
const functions: Record<string, (type: string) => string> = {
  set: () => `fn set(mut c: Cell) { c.n = ${changed}u64 }`,
  put: () => `fn Cell.put(mut c: Cell) { c.n = ${changed}u64 }`,
  fill: () => `fn fill(mut v: Vec<u64>) { v[0u64] = ${changed}u64 }`,
  write: () => `fn write(mut s: str) { s = "${"y".repeat(changed)}" }`,
  keep: (type) => `fn keep(move x: ${type}) -> ${type} { x }`,
  give: (type) => `fn give(x: ${type}) -> ${type} { x }`,
  early: (type) =>
    `fn early(many: Vec<${type}>, k: u64) -> ${type} {\nif k == 1u64 { return many[0u64] }\nmany[k].clone()\n}`,
  back: (type) => `fn back(mut x: ${type}) -> ${type} { x }`,
  both: (type) => `fn both(many: Vec<${type}>) -> (${type}, u64) { (many[0u64], 1u64) }`,
  same: () => "fn same<T>(move x: T) -> T { x }",
  at: (type) => `fn at(many: Vec<${type}>, k: u64) -> ${type} { many[k] }`,
  run: (type) => `fn run(work: () -> ${type}) -> ${type} { work() }`,
};

const name = (text: string): Held => ({ text, isName: true });
const part = (text: string): Held => ({ text, isName: false });

export function generateIntent({ below, chance, pick }: Random, gap: () => string): Intent {
  const kind = pick(kinds);
  const type = kind.name;
  const before = 1 + below(7);
  const start = kind.make(before);
  const spare = kind.make(9);
  let names = 0;

  const fresh = (): string => {
    names += 1;

    return `${pick(["c", "p", "item", "Row", "len", "next"])}${names}`;
  };

  const space = (): string => gap() || " ";
  const typed = (): string => (chance(0.3) ? `: ${type}` : "");

  const steps: Array<(given: string, y: string, t: string) => Step> = [
    (given, y) => ({ open: `let ${y}${typed()} =${space()}${given}`, next: name(y) }),
    (given, _y, t) => ({ open: `let ${t} = (${given},${space()}k)`, next: part(`${t}.0`) }),
    (given, y) => ({ open: `let (${y}, _) = (${given}, k)`, next: name(y) }),
    (given, y, t) => ({
      open: `let ${t} = (${given}, k)\nlet (${y}, _) = move ${t}`,
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t} = (${given}, k)\nmatch ${pick(["", "move "])}${t} { (${y}, _) => {`,
      close: "} }",
      next: name(y),
    }),
    (given, y) => ({ open: `match (${given}, k) { (${y}, _) => {`, close: "} }", next: name(y) }),
    (given, y) => ({ open: `match ${given} { ${y} => {`, close: "} }", next: name(y) }),
    (given, _y, t) => ({
      open: `let ${t} = Bag { one:${space()}${given}, many: [], at: k }`,
      next: part(`${t}.one`),
    }),
    (given, y, t) => ({
      open: `let ${t} = Bag { one: ${given}, many: [], at: k }\nlet Bag { one: ${y}, .. } = move ${t}`,
      next: name(y),
    }),
    (given, _y, t) => ({
      open: `let ${t} = Bag { one: ${spare}, many: [], at: k }\n${t}.one =${space()}${given}`,
      next: part(`${t}.one`),
    }),
    (given, _y, t) => ({ open: `let ${t} = [${given}]`, next: part(`${t}[0u64]`) }),
    (given, y, t) => ({
      open: `let ${t} = [${given}]\nfor ${y} in ${pick(["", "mut ", "move "])}${t} {`,
      close: "}",
      next: name(y),
    }),
    (given, _y, t) => ({
      open: `let ${t}: Vec<${type}> = []\n${t}.push(${given})`,
      next: part(`${t}[0u64]`),
    }),
    (given, y, t) => ({
      open: `let ${t}: Option<${type}> = .Some(${given})\nlet .Some(${y}) =${space()}${pick(["", "move "])}${t} else { return 99u64 }`,
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t} = Option.Some(${given})\nmatch ${pick(["", "move "])}${t} { .None => {}, .Some(${y}) => {`,
      close: "} }",
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t} = Option.Some(${given})\nif ${pick(["", "move "])}${t} is .Some(${y}) {`,
      close: "}",
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t} = Option.Some(${given})\nlet ${y} = ${t} ?? ${spare}`,
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t} = Either.Full(${given})\nmatch ${pick(["", "move "])}${t} { .Full(${y}) => {`,
      close: "}, _ => {} }",
      next: name(y),
    }),
    (given, y, t) => ({
      open: `let ${t}: Either = .Named { one: ${given}, at: k }\nmatch ${pick(["", "move "])}${t} { .Named { one: ${y}, .. } => {`,
      close: "}, _ => {} }",
      next: name(y),
    }),
    (given, y) => ({ open: `let ${y}: ${type} = ${spare}\n${y} =${space()}${given}`, next: name(y) }),
    (given, y) => ({
      open: `let ${y}: ${type} = ${spare}\nlet _ = std.mem.replace(mut ${y}, ${given})`,
      next: name(y),
    }),
    (given, y) => ({
      open: `let ${y} = if k == 1u64 { ${given} } else { ${spare} }`,
      next: name(y),
    }),
    (given, y) => ({
      open: `let ${y} = match k { 1 => ${given}, _ => ${spare} }`,
      next: name(y),
    }),
    (given, y) => ({ open: `let ${y} = loop { break ${given} }`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = { let _ = k\n${given} }`, next: name(y) }),
    (given, y) => ({
      open: `let ${y} = try { check()?\n${given} } catch { _ => ${spare} }`,
      next: name(y),
    }),
    (given, y) => ({ open: `let ${y} = keep(${given})`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = give(${given})`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = early([${given}], k)`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = same(${given})`, next: name(y) }),
    (given, y) => ({ open: `let (${y}, _) = both([${given}])`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = back(mut ${given})`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = run({ => ${given} })`, next: name(y) }),
    (given, y) => ({ open: `let ${y} = at([${given}], 0u64)`, next: name(y) }),
    (given, _y, t) => ({
      open: `let ${t} = ((${given}, k), 2u64)`,
      next: part(`${t}.0.0`),
    }),
    (given, _y, t) => ({
      open: `let ${t}: Vec<${type}> = [${spare}]\n${t}[0u64] =${space()}${given}`,
      next: part(`${t}[0u64]`),
    }),
    (given, y, t) => ({
      open: `let ${t}: std.BTreeMap<u64, ${type}> = std.BTreeMap.new()\nlet _ = ${t}.insert(k, ${given})\nlet .Some(${y}) = ${t}.${pick(["get_view", "get_cloned"])}(k) else { return 99u64 }`,
      next: name(y),
    }),
    (given, y) => ({ open: `loop (${y} = ${given}) {`, close: "break }", next: name(y) }),
    (given, y) => ({ open: `let ${y} = { let inner = ${given}\ninner }`, next: name(y) }),
    (given, y) => ({
      open: `let ${y}: ${type} = ${spare}\nif k == 1u64 { ${y} = ${given} }`,
      next: name(y),
    }),
    (given, y) => ({
      open: `let ${y}turn: u64 = 0u64\nlet ${y}: ${type} = ${spare}\nwhile ${y}turn < 1u64 { ${y}turn += 1u64\n${y} = ${given} }`,
      next: name(y),
    }),
  ];

  const places: Array<{ held: Held; open?: string; close?: string }> = [
    { held: part("many[k]") },
    { held: part("many[k + 0u64]") },
    { held: part("bag.one") },
    { held: part("bag.many[k]") },
    { held: part("bags[0u64].one") },
    { held: part("pair.0") },
    { held: name("own") },
    { held: name("each"), open: "for each in mut many {", close: "}" },
    { held: name("each"), open: "for each in many {", close: "}" },
    { held: name("each"), open: "if many.get_view(k) is .Some(each) {", close: "}" },
    { held: name("kept"), open: "if ages.get_view(k) is .Some(kept) {", close: "}" },
    { held: name("found"), open: "if maybe is .Some(found) {", close: "}" },
    { held: name("found"), open: "match maybe { .None => {}, .Some(found) => {", close: "} }" },
  ];

  const origin = pick(places);
  let held = origin.held;

  let home = { each: "many[k]", found: "(maybe ?? own)", kept: "(ages.get_cloned(k) ?? own)" }[held.text] ?? held.text;
  let isInner = false;
  let isWanted = false;
  const lines = origin.open === undefined ? [] : [origin.open];
  const ends = origin.close === undefined ? [] : [origin.close];

  for (let count = below(4); count > 0; count -= 1) {
    const isMoved = held.isName ? chance(0.6) : chance(0.1);
    const isCopied = !isMoved && chance(0.15);
    const given = isMoved ? `move ${held.text}` : isCopied ? `${held.text}.clone()` : held.text;
    const { open, close, next } = pick(steps)(given, fresh(), fresh());

    lines.push(open);

    if (close !== undefined) {
      ends.push(close);
    }

    if (isMoved && home === held.text) {
      home = next.text;
      isInner = true;
    }

    isWanted ||= isCopied;
    held = next;
  }

  const readBack = `out = ${kind.read(home)}`;

  const body = [
    `let k: u64 = 1u64`,
    `let cells: Vec<Cell> = [Cell { n: 3u64 }, Cell { n: 4u64 }]`,
    `let own: ${type} = ${start}`,
    `let many: Vec<${type}> = [${spare}, ${start}]`,
    `let bag = Bag { one: ${start}, many: [${spare}, ${start}], at: 0u64 }`,
    `let bags = [Bag { one: ${start}, many: [], at: 0u64 }]`,
    `let pair = (${start}, 1u64)`,
    `let maybe: Option<${type}> = .Some(${start})`,
    `let ages: std.BTreeMap<u64, ${type}> = std.BTreeMap.new()`,
    `let _ = ages.insert(k, ${start})`,
    "let out: u64 = 0u64",
    ...lines,
    pick(kind.changes)(held.text),
    ...(isInner ? [readBack] : []),
    ...ends.toReversed(),
    ...(isInner ? [] : [readBack]),
    "out",
  ];

  const text = body.join("\n");

  const used = Object.entries(functions).flatMap(([key, declare]) =>
    new RegExp(`\\b${key}\\(`, "u").test(text) ? [declare(type)] : [],
  );

  return {
    text: `${always(type)}${used.join("\n")}\npub fn case() -> u64 {\n${text}\n}\n`,
    right: String(isWanted ? before : changed),
  };
}
