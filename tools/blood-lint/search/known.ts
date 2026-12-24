import type { Random } from "./random.ts";

/** A program that uses something which a rule must refuse. The parts say so, not the lint. */
export type Known = { rule: "copy-shift" | "core-pure"; text: string };

type Part = { declare?: string; before?: string; value: string };

type Element = { type: string; value: string; declare?: string };

const elements: Array<Element> = [
  { type: "u64", value: "1u64" },
  { type: "u8", value: "1u8" },
  { type: "bool", value: "true" },
  { type: "Spot", value: "Spot { x: 1u64 }", declare: "@derive(Copy)\nstruct Spot { x: u64 }" },
  {
    type: "Shape",
    value: "Shape.Round(1u64)",
    declare: "@derive(Copy)\nenum Shape { Round(u64), Flat }",
  },
  { type: "Slot", value: "1u64", declare: "type Slot = u64 where self < 100" },
  { type: "(u64, u8)", value: "(1u64, 1u8)" },
  { type: "[u8; 2]", value: "[1u8, 2u8]" },
];

const lists: Array<(type: string, value: string) => Part> = [
  (type, value) => ({ before: `let v: Vec<${type}> = [${value}]`, value: "v" }),
  (type) => ({ before: `let v = Vec.new<${type}>()`, value: "v" }),
  (type) => ({ before: `let v: std.Vec<${type}> = []`, value: "v" }),
  (type) => ({
    declare: `struct Factory { n: u64 }\nfn Factory.make<T>() -> Vec<T> { [] }`,
    before: `let v = Factory.make<${type}>()`,
    value: "v",
  }),
  (type) => ({
    declare: `struct Factory { n: u64 }\nfn Factory.new() -> Vec<${type}> { [] }`,
    before: "let v = Factory.new()",
    value: "v",
  }),
  (type) => ({
    declare: `type Items = Vec<${type}> where self.len() < 100`,
    before: "let v: Items = []",
    value: "v",
  }),
  (type) => ({
    declare: `struct Board { items: Vec<${type}> }`,
    before: "let b = Board { items: [] }",
    value: "b.items",
  }),
  (type) => ({
    declare: `struct Board { items: Vec<${type}> }\nfn Board.new() -> Board { Board { items: [] } }`,
    before: "let b = Board.new()",
    value: "b.items",
  }),
  (type) => ({
    declare: `struct Board<T> { items: Vec<T> }`,
    before: `let b: Board<${type}> = Board { items: [] }`,
    value: "b.items",
  }),
  (type) => ({
    before: `let all: Vec<Vec<${type}>> = [[], []]`,
    value: "all[0]",
  }),
  (type) => ({
    before: `let o: Option<Vec<${type}>> = .Some([])\nlet .Some(v) = move o else { return 9u64 }`,
    value: "v",
  }),
  (type) => ({
    before: `let v = { let inner: Vec<${type}> = []\nmove inner }`,
    value: "v",
  }),
  (type) => ({
    before: `let first: Vec<${type}> = []\nlet v = first.clone()`,
    value: "v",
  }),
  (type) => ({
    declare: `fn both() -> (Vec<${type}>, u64) { ([], 1u64) }`,
    before: "let (v, _) = both()",
    value: "v",
  }),
  (type) => ({
    declare: `fn maybe() -> Vec<${type}> fails { std.NotFound } { [] }`,
    before: "let v = try { maybe()? } catch { _ => return 9u64 }",
    value: "v",
  }),
];

const shifts: Array<(list: string, value: string) => string> = [
  (list, value) => `${list}.insert(0u64, ${value})?`,
  (list, value) => `Vec.insert(mut ${list}, 0u64, ${value})?`,
  (list, value) => `std.Vec.insert(mut ${list}, 0u64, ${value})?`,
  (list, value) => `(${list})\n.insert(\n0u64, ${value}\n)?`,
  (list) => `let _ = ${list}.remove(0u64)?`,
  (list) => `let _ = Vec.remove(mut ${list}, 0u64)?`,
  (list) => `let _ = { ${list}.remove(0u64)? }`,
];

const floats: Array<Part> = [
  { value: "1.5" },
  { value: "2e3" },
  { value: "1f64" },
  { value: "n.to_f64()" },
  { value: "std.u64.to_f64(n)" },
  { value: "(n + 1u64).to_f64()" },
  { value: "std.perf.stats.median_sorted([])" },
  { value: "std.perf\n.stats.median_sorted([])" },
  { value: "std.f64.HALF_PI" },
  { value: "std.f64.EPSILON.sqrt()" },
  { value: '(try { std.num.parse_f64("1")? } catch { _ => return 9u64 })' },
  { declare: "fn half() -> f64 { 0.5 }", value: "half()" },
  {
    declare: "type Real = f64 where self < 100.0\nfn half(r: Real) -> Real { r }",
    value: "half(1.0)",
  },
  { declare: "const HALF: f64 = 0.5", value: "HALF" },
  { declare: "struct Size { wide: f64 }", before: "let s = Size { wide: 1.0 }", value: "s.wide" },
  { before: "let x = n.to_f64()", value: "x" },
  { before: "let xs = [n.to_f64()]", value: "xs[0]" },
  { before: "let x = if n == 1u64 { n.to_f64() } else { n.to_f64() }", value: "x" },
];

const uses: Array<(float: string) => string> = [
  (float) => `${float}.to_u64()`,
  (float) => `(${float}).to_u64()`,
  (float) => `if ${float} < ${float} { 1u64 } else { 2u64 }`,
  (float) => `{ let _ = ${float}\n3u64 }`,
  (float) => `{ let inner = ${float}\ninner.to_u64() }`,
  (float) => `n + ${float}.to_u64() * 2u64`,
];

const localNames = ["v", "items", "Vec1", "f64_count", "insert", "row"];

export function generateKnown({ pick, chance }: Random): Known {
  if (chance(0.5)) {
    const float = pick(floats);

    return {
      rule: "core-pure",
      text: `${float.declare ?? ""}\npub fn case() -> u64 {\nlet n: u64 = 1u64\n${float.before ?? ""}\n${pick(uses)(float.value)}\n}\n`,
    };
  }

  const { type, value, declare = "" } = pick(elements);
  const list = pick(lists)(type, value);
  const shift = pick(shifts)(list.value, value);
  const rename = pick(localNames);

  const body =
    `${list.before ?? ""}\ntry {\n${shift}\n} catch { _ => return 9u64 }\n1u64`.replaceAll(
      /\bv\b/gu,
      rename,
    );

  return {
    rule: "copy-shift",
    text: `${declare}\n${list.declare ?? ""}\npub fn case() -> u64 {\n${body}\n}\n`,
  };
}
