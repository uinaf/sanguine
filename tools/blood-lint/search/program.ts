import { helpers } from "./helpers.ts";

export type Type = "num" | "list" | "row" | "point" | "rows" | "points" | "grid" | "maybe" | "part";

export type Mode = "view" | "mut" | "move";

export type Argument = { mode: Mode; value: Expression };

export type Expression =
  | { kind: "number"; value: number }
  | { kind: "name"; name: string }
  | { kind: "field"; base: Expression; field: string }
  | { kind: "item"; base: Expression; index: Expression }
  | { kind: "call"; helper: string; style: "plain" | "method"; args: Array<Argument> }
  | { kind: "add"; left: Expression; right: Expression }
  | { kind: "rest"; of: Expression; by: number }
  | { kind: "slice"; of: Expression; from: Expression; to: Expression; owned: boolean }
  | { kind: "length"; of: Expression }
  | { kind: "clone"; of: Expression }
  | { kind: "move"; of: Expression }
  | { kind: "wrapped"; of: Expression }
  | { kind: "block"; body: Array<Statement>; result: Expression }
  | { kind: "if"; test: Test; yes: Expression; no: Expression }
  | { kind: "match"; test: Test; yes: Expression; no: Expression }
  | { kind: "loop"; body: Array<Statement>; result: Expression }
  | { kind: "try"; body: Array<Statement>; result: Expression; other: Expression }
  | { kind: "inside"; of: Expression; name: string; result: Expression; other: Expression }
  | { kind: "opened"; of: Expression; name: string; result: Expression; other: Expression }
  | { kind: "equal"; left: Expression; right: Expression }
  | { kind: "pair"; left: Expression; right: Expression }
  | { kind: "text"; left: Expression; right: Expression }
  | { kind: "default"; of: Expression; other: Expression }
  | { kind: "closure"; result: Expression }
  | { kind: "made"; type: Type; parts: Array<Expression> }
  | { kind: "minus"; digits: number; signed: boolean };

export type Test = { left: Expression; equals: number };

export type Statement =
  | { kind: "let"; name: string; type: Type | undefined; value: Expression }
  | { kind: "let some"; name: string; value: Expression }
  | { kind: "let items"; name: string; value: Expression }
  | { kind: "let pair"; name: string; value: Expression }
  | { kind: "match pair"; name: string; value: Expression; body: Array<Statement> }
  | { kind: "assign"; place: Expression; value: Expression }
  | { kind: "increase"; place: Expression; value: Expression }
  | { kind: "ignore"; value: Expression }
  | { kind: "push"; style: "plain" | "method"; list: Expression; value: Expression }
  | { kind: "if some"; name: string; value: Expression; body: Array<Statement> }
  | { kind: "each"; name: string; mode: Mode; list: Expression; body: Array<Statement> }
  | { kind: "when"; test: Test; body: Array<Statement> }
  | {
      kind: "while";
      counter: string;
      rounds: number;
      test: Test | undefined;
      body: Array<Statement>;
    }
  | {
      kind: "rounds";
      counter: string;
      rounds: number;
      body: Array<Statement>;
      last: Expression;
      named: boolean;
    };

/**
 * With `inside`, the statements run in a function that gets each start value as `mut`. With `fails`,
 * a call can fail on the way, and then the answer is `failed`.
 */
export type Program = {
  fails: boolean;
  helpers: Map<string, string>;
  inside: boolean;
  start: Array<Extract<Statement, { kind: "let" }>>;
  body: Array<Statement>;
  result: Expression;
};

export const failed = 77_777;

/** `from` is the namespace of the declarations, with a dot, when they are in another package. */
export type Print = { gap: () => string; from: string };

const typeNames = (from: string): Record<Type, string> => ({
  num: "u64",
  list: "Vec<u64>",
  row: `${from}Row`,
  point: `${from}Point`,
  rows: `Vec<${from}Row>`,
  points: `Vec<${from}Point>`,
  grid: "Vec<Vec<u64>>",
  maybe: "Option<Vec<u64>>",
  part: "[u64]",
});

export function printProgram(program: Program, declarations: string, { gap, from }: Print): string {
  const types = typeNames(from);

  const list = (items: Array<string>): string =>
    items.length === 0 ? "" : `${gap()}${items.join(`,${gap() || " "}`)}${gap()}`;

  const test = ({ left, equals }: Test): string => `${wrap(left)} == ${equals}`;

  const block = (body: Array<Statement>, result?: Expression): string => {
    const lines = [...body.map(statement), ...(result === undefined ? [] : [expression(result)])];

    return lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n}`;
  };

  const inline = (value: Expression): string => {
    const text = expression(value);

    return text.includes("\n") ? `{\n${text}\n}` : `{${gap() || " "}${text}${gap() || " "}}`;
  };

  const wrap = (value: Expression): string =>
    ["name", "field", "item", "call", "length", "number", "wrapped", "clone", "slice"].includes(
      value.kind,
    )
      ? expression(value)
      : `(${expression(value)})`;

  const argument = ({ mode, value }: Argument): string =>
    `${mode === "view" ? "" : `${mode}${gap() || " "}`}${expression(value)}`;

  const call = (value: Extract<Expression, { kind: "call" }>): string => {
    const name = program.helpers.get(value.helper) ?? value.helper;
    const [first, ...others] = value.args;

    const end = helpers[value.helper]?.fails === true ? "?" : "";

    return value.style === "method" && first !== undefined
      ? `${wrap(first.value)}${gap()}.${name.slice(name.indexOf(".") + 1)}(${list(others.map(argument))})${end}`
      : `${from}${name}(${list(value.args.map(argument))})${end}`;
  };

  const made = ({ type, parts }: Extract<Expression, { kind: "made" }>): string => {
    const [first = "", second = ""] = parts.map(expression);

    switch (type) {
      case "row":
        return `${from}Row {${gap() || " "}at: ${first}, items: ${second}${gap() || " "}}`;
      case "point":
        return `${from}Point { at: ${first} }`;
      case "maybe":
        return `Option.Some(${gap()}${first}${gap()})`;
      default:
        return `[${list(parts.map(expression))}]`;
    }
  };

  const inText = (value: Expression): string => expression(value).replaceAll(/\/\/ note|\n/gu, " ");

  const expression = (value: Expression): string => {
    switch (value.kind) {
      case "number":
        return `${value.value}u64`;
      case "name":
        return value.name;
      case "field":
        return `${wrap(value.base)}.${value.field}`;
      case "item":
        return `${wrap(value.base)}[${gap()}${expression(value.index)}${gap()}]`;
      case "call":
        return call(value);
      case "add":
        return `${wrap(value.left)} +${gap() || " "}${wrap(value.right)}`;
      case "rest":
        return `${wrap(value.of)} %${gap() || " "}${value.by}u64`;
      case "slice":
        return `${wrap(value.of)}[${expression(value.from)}..${expression(value.to)}]${value.owned ? `${gap()}.to_vec()` : ""}`;
      case "length":
        return `${wrap(value.of)}${gap()}.len()`;
      case "clone":
        return `${wrap(value.of)}${gap()}.clone()`;
      case "move":
        return `move ${wrap(value.of)}`;
      case "wrapped":
        return `(${gap()}${expression(value.of)}${gap()})`;
      case "block":
        return block(value.body, value.result);
      case "if":
        return `if ${test(value.test)} ${inline(value.yes)} else ${inline(value.no)}`;
      case "match":
        return `match ${test(value.test)} {\ntrue => ${expression(value.yes)}\nfalse => ${expression(value.no)}\n}`;
      case "loop":
        return `loop ${block([...value.body, { kind: "ignore", value: { kind: "number", value: 0 } }]).slice(0, -1)}break ${expression(value.result)}\n}`;
      case "try":
        return `try {\n${value.body.map(statement).join("\n")}\n${from}check()?\n${expression(value.result)}\n} catch {\n_ => ${expression(value.other)}\n}`;
      case "inside":
        return `if ${wrap(value.of)} is .Some(${value.name}) ${inline(value.result)} else ${inline(value.other)}`;
      case "opened":
        return `match ${wrap(value.of)} {\n.Some(${value.name}) => ${expression(value.result)}\n.None => ${expression(value.other)}\n}`;
      case "equal":
        return `if ${wrap(value.left)} ==${gap() || " "}${wrap(value.right)} { 1u64 } else { 2u64 }`;
      case "pair":
        return `{\nlet (one, two) = (${list([value.left, value.right].map(expression))})\none + two * 3u64\n}`;
      case "text":
        return `"\${${inText(value.left)}}\${${inText(value.right)}}".len()`;
      case "default":
        return `${wrap(value.of)} ??${gap() || " "}${wrap(value.other)}`;
      case "closure":
        return `{ =>${gap() || " "}${expression(value.result)}${gap() || " "}}`;
      case "made":
        return made(value);
      case "minus": {
        const inner = value.signed ? `(-${value.digits}i64)` : `-${value.digits}i64`;

        return `if ${inner}${gap()}.abs() < 0i64 { 1u64 } else { 2u64 }`;
      }
    }
  };

  const statement = (value: Statement): string => {
    switch (value.kind) {
      case "let": {
        const type = value.type === undefined ? "" : `: ${types[value.type]}`;

        return `let ${value.name}${type} =${gap() || " "}${expression(value.value)}`;
      }

      case "let some":
        return `let .Some(${value.name}) = ${expression(value.value)} else { return 0u64 }`;
      case "let items":
        return `let ${from}Row { items: ${value.name}, .. } = ${expression(value.value)}`;
      case "let pair":
        return `let (${value.name}, _) = (${expression(value.value)}, 1u64)`;
      case "match pair":
        return `match (${expression(value.value)}, 1u64) {\n(${value.name}, _) => ${block(value.body)}\n}`;
      case "assign":
        return `${expression(value.place)} =${gap() || " "}${expression(value.value)}`;
      case "increase":
        return `${expression(value.place)} +=${gap() || " "}${expression(value.value)}`;
      case "ignore":
        return `let _ = ${expression(value.value)}`;
      case "push":
        return value.style === "method"
          ? `${wrap(value.list)}${gap()}.push(${list([expression(value.value)])})`
          : `Vec.push(${list([`mut ${expression(value.list)}`, expression(value.value)])})`;
      case "if some":
        return `if ${wrap(value.value)} is .Some(${value.name}) ${block(value.body)}`;
      case "each":
        return `for ${value.name} in ${value.mode === "view" ? "" : `${value.mode} `}${wrap(value.list)} ${block(value.body)}`;
      case "when":
        return `if ${test(value.test)} ${block(value.body)}`;
      case "while": {
        const { counter, rounds, body } = value;
        const more = value.test === undefined ? "" : ` && ${test(value.test)}`;
        const lines = [`${counter} += 1u64`, ...body.map(statement)];

        return `let ${counter}: u64 = 0u64\nwhile ${counter} < ${rounds}u64${more} {\n${lines.join("\n")}\n}`;
      }

      case "rounds": {
        const { counter, rounds, body, last, named } = value;

        const lines = [
          `if ${counter} == ${rounds}u64 { break${named ? "" : " 0u64"} }`,
          `${counter} += 1u64`,
          ...body.map(statement),
          `${named ? "let _ = " : ""}${expression(last)}`,
        ];

        return `let ${counter}: u64 = 0u64\n${named ? "" : "let _ = "}loop {\n${lines.join("\n")}\n}`;
      }
    }
  };

  const end = program.fails ? "?" : "";
  const fails = program.fails ? ` fails { ${from}Bad }` : "";

  const asCase = (name: string, body: string): string =>
    program.fails
      ? `fn ${name}() -> u64${fails} ${body}\npub fn case() -> u64 { try { ${name}()? } catch { _ => ${failed}u64 } }`
      : `pub fn case() -> u64 ${body}`;

  if (!program.inside) {
    const body = [...program.start, ...program.body];

    return `${declarations}\n${asCase("whole", block(body, program.result))}\n`;
  }

  const params = program.start.map(({ name, type }) => `mut ${name}: ${types[type ?? "num"]}`);
  const given = program.start.map(({ name }) => `mut ${name}`);
  const inner = block(program.body, { kind: "number", value: 0 });
  const lines = [...program.start.map(statement), `let _ = inside(${given.join(", ")})${end}`];
  const outer = `{\n${lines.join("\n")}\n${expression(program.result)}\n}`;

  return `${declarations}\nfn inside(${list(params)}) -> u64${fails} ${inner}\n${asCase("whole", outer)}\n`;
}
