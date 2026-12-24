import { helpers } from "./helpers.ts";
import type { Expression, Program, Statement, Test, Type } from "./program.ts";
import type { Random } from "./random.ts";

type Name = { name: string; type: Type; origin: "state" | "taken" };

type Names = Array<Name>;

const localNames = ["a", "b", "c", "inner", "f64_count", "Row1", "All", "at", "items", "len", "v2"];

const num = (value: number): Expression => ({ kind: "number", value });
const named = (name: string): Expression => ({ kind: "name", name });

const partsOf: Partial<Record<Type, Array<{ type: Type; of: (base: Expression) => Expression }>>> =
  {
    row: [
      { type: "num", of: (base) => ({ kind: "field", base, field: "at" }) },
      { type: "list", of: (base) => ({ kind: "field", base, field: "items" }) },
    ],
    point: [{ type: "num", of: (base) => ({ kind: "field", base, field: "at" }) }],
    list: [{ type: "num", of: (base) => ({ kind: "item", base, index: num(0) }) }],
    rows: [{ type: "row", of: (base) => ({ kind: "item", base, index: num(0) }) }],
    points: [{ type: "point", of: (base) => ({ kind: "item", base, index: num(0) }) }],
    grid: [{ type: "list", of: (base) => ({ kind: "item", base, index: num(0) }) }],
    part: [{ type: "num", of: (base) => ({ kind: "item", base, index: num(0) }) }],
  };

const states: Array<{ name: string; type: Type }> = [
  { name: "n", type: "num" },
  { name: "v", type: "list" },
  { name: "r", type: "row" },
  { name: "p", type: "point" },
  { name: "all", type: "rows" },
  { name: "dots", type: "points" },
  { name: "grid", type: "grid" },
  { name: "o", type: "maybe" },
];

function rootOf(place: Expression): string {
  return place.kind === "field" || place.kind === "item"
    ? rootOf(place.base)
    : place.kind === "name"
      ? place.name
      : "";
}

function placesOf(type: Type, names: Names): Array<Expression> {
  const inside = (base: Expression, from: Type): Array<Expression> => [
    ...(from === type ? [base] : []),
    ...(partsOf[from] ?? []).flatMap((part) => inside(part.of(base), part.type)),
  ];

  return names.flatMap((item) => inside(named(item.name), item.type));
}

export function generate(random: Random): Program {
  const { below, chance, pick } = random;
  const fails = chance(0.35);
  const used = new Map<string, string>();

  const helperNames = new Map(
    Object.entries(helpers).map(([key, { names, owner }]) => {
      const free = names.filter((name) => used.get(`${owner ?? ""}.${name}`) === undefined);
      const name = pick(free.length === 0 ? [`${key}_x`] : free);

      used.set(`${owner ?? ""}.${name}`, key);

      return [key, owner === undefined ? name : `${owner}.${name}`];
    }),
  );

  const test = (names: Names, depth: number): Test =>
    chance(0.7)
      ? { left: num(1), equals: below(2) }
      : { left: numeric(names, depth - 1), equals: below(3) };

  const list = (): Expression => ({
    kind: "made",
    type: "list",
    parts: [num(below(9)), num(below(9))],
  });

  const point = (): Expression => ({ kind: "made", type: "point", parts: [num(below(9))] });

  const fresh = (type: Type, names: Names, depth: number): Expression => {
    const row = (): Expression => ({
      kind: "made",
      type: "row",
      parts: [
        depth > 1 && chance(0.2) ? numeric(names, depth - 1) : num(below(9)),
        depth > 1 && chance(0.2) ? value("list", names, depth - 1) : list(),
      ],
    });

    switch (type) {
      case "num":
        return num(below(9));
      case "list":
        return list();
      case "row":
        return row();
      case "point":
        return point();
      case "rows":
        return { kind: "made", type, parts: [row(), row()] };
      case "points":
        return { kind: "made", type, parts: [point(), point()] };
      case "grid":
        return { kind: "made", type, parts: [list(), list()] };
      case "maybe":
        return { kind: "made", type, parts: [list()] };
      case "part":
        return { kind: "slice", of: list(), from: num(0), to: num(1), owned: false };
    }
  };

  const index = (names: Names): Expression => {
    const roll = below(10);

    if (roll < 5) {
      return num(0);
    }

    if (roll < 7) {
      return num(1);
    }

    if (roll === 7 && turns.length > 0) {
      return { kind: "rest", of: named(pick(turns)), by: 2 };
    }

    const of = roll === 8 ? (writeTo(names, 0) ?? num(1)) : numeric(names, 0);

    return { kind: "rest", of, by: 2 };
  };

  const reindexed = (at: Expression, names: Names): Expression => {
    if (at.kind === "field") {
      return { ...at, base: reindexed(at.base, names) };
    }

    return at.kind === "item"
      ? { ...at, base: reindexed(at.base, names), index: index(names) }
      : at;
  };

  const slice = (names: Names, owned: boolean): Expression | undefined => {
    const of = place("list", names);

    return of === undefined
      ? undefined
      : {
          kind: "slice",
          of,
          from: chance(0.7) ? num(0) : index(names),
          to: num(1 + below(2)),
          owned,
        };
  };

  let nested = 0;

  const turns: Array<string> = [];

  const within = (make: () => Expression): Expression => {
    nested += 1;

    const made = make();

    nested -= 1;

    return made;
  };

  const place = (type: Type, names: Names): Expression | undefined => {
    const found = placesOf(type, names);

    if (found.length === 0) {
      return undefined;
    }

    const at = pick(found);

    return nested > 0 || chance(0.6) ? at : within(() => reindexed(at, names));
  };

  const target = (type: Type, names: Names, depth: number): Expression | undefined => {
    const plain = place(type, names);
    const other = place(type, names);

    return plain !== undefined && other !== undefined && depth > 0 && chance(0.12)
      ? pick<Expression>([
          { kind: "if", test: test(names, 0), yes: plain, no: other },
          { kind: "match", test: test(names, 0), yes: plain, no: other },
          { kind: "wrapped", of: plain },
          { kind: "block", body: [], result: plain },
          { kind: "loop", body: [], result: plain },
        ])
      : plain;
  };

  const call = (helper: string, names: Names, depth: number): Expression | undefined => {
    const found = helpers[helper];
    const args: Array<Extract<Expression, { kind: "call" }>["args"][number]> = [];

    const [first] = found?.params ?? [];

    const start =
      first !== undefined && first.type !== "work" && depth > 0 && chance(0.5)
        ? place(first.type, names)
        : undefined;

    const next = (): Expression =>
      start === undefined ? numeric(names, depth - 1) : change(names, start, depth - 1);

    for (const { mode, type } of found?.params ?? []) {
      const given =
        args.length === 0 && start !== undefined
          ? start
          : type === "work"
            ? ({ kind: "closure", result: next() } satisfies Expression)
            : mode === "mut"
              ? target(type, names, depth)
              : type === "num"
                ? next()
                : type === "part"
                  ? (slice(names, false) ?? fresh(type, names, 0))
                  : value(type, names, depth - 1);

      if (given === undefined) {
        return undefined;
      }

      args.push({ mode: mode === "move" && given.kind !== "name" ? "view" : mode, value: given });
    }

    return {
      kind: "call",
      helper,
      style: found?.owner !== undefined && chance(0.6) ? "method" : "plain",
      args,
    };
  };

  const allowed = Object.keys(helpers).filter((key) => fails || helpers[key]?.fails !== true);

  const writers = allowed.filter((key) => helpers[key]?.params.some(({ mode }) => mode === "mut"));

  const writeTo = (names: Names, depth: number): Expression | undefined => {
    for (let tries = 0; tries < 12; tries += 1) {
      const made = call(pick(writers), names, depth);

      if (made !== undefined) {
        return made;
      }
    }

    return undefined;
  };

  const change = (names: Names, at: Expression, depth: number): Expression => {
    const root = rootOf(at);
    const own = names.filter(({ name }) => name === root);
    const inner = writeTo(own, 0) ?? numeric(names, depth);
    const roll = depth <= 0 ? 0 : below(12);

    switch (roll) {
      case 6:
        return { kind: "if", test: test(names, 0), yes: inner, no: num(below(9)) };
      case 7:
        return { kind: "match", test: test(names, 0), yes: inner, no: num(below(9)) };
      case 8:
        return { kind: "block", body: [{ kind: "ignore", value: inner }], result: num(below(9)) };
      case 9:
        return { kind: "add", left: num(below(9)), right: inner };
      case 10:
        return {
          kind: "call",
          helper: "run",
          style: "plain",
          args: [{ mode: "view", value: { kind: "closure", result: inner } }],
        };
      case 11:
        return { kind: "loop", body: [], result: inner };
      default:
        return inner;
    }
  };

  const callTo = (type: Type, names: Names, depth: number): Expression => {
    const known = allowed.filter((key) => helpers[key]?.result === type);

    return call(pick(known), names, depth) ?? fresh(type, names, depth);
  };

  const numeric = (names: Names, depth: number): Expression => {
    if (depth <= 0) {
      return place("num", names) ?? num(below(9));
    }

    const roll = below(24);

    if (roll < 9) {
      return callTo("num", names, depth);
    }

    if (roll >= 20) {
      const type = roll === 20 ? "list" : "num";

      return {
        kind: roll < 22 ? "equal" : roll === 22 ? "pair" : "text",
        left: value(type, names, depth - 1),
        right: value(type, names, depth - 1),
      };
    }

    if (roll < 11) {
      return { kind: "add", left: numeric(names, depth - 1), right: numeric(names, depth - 1) };
    }

    if (roll < 13) {
      return { kind: "length", of: value("list", names, depth - 1) };
    }

    return roll === 13
      ? { kind: "minus", digits: 1 + below(9), signed: chance(0.3) }
      : value("num", names, depth);
  };

  const scoped = (names: Names, depth: number): [Array<Statement>, Names] => {
    const inner = [...names];
    const count = below(3);
    const body: Array<Statement> = [];

    for (let index = 0; index < count; index += 1) {
      body.push(...statement(inner, depth - 1));
    }

    return [body, inner];
  };

  const value = (type: Type, names: Names, depth: number): Expression => {
    const plain = (): Expression => place(type, names) ?? fresh(type, names, depth);

    if (depth <= 0) {
      return plain();
    }

    const roll = below(24);

    if (roll < 8) {
      return plain();
    }

    if (roll < 10) {
      return fresh(type, names, depth);
    }

    if (roll < 12) {
      return type === "num"
        ? callTo(type, names, depth)
        : ((type === "list" && chance(0.4) ? slice(names, true) : undefined) ?? {
            kind: "clone",
            of: plain(),
          });
    }

    switch (roll) {
      case 12:
      case 13:
        return {
          kind: "if",
          test: test(names, depth),
          yes: value(type, names, depth - 1),
          no: value(type, names, depth - 1),
        };
      case 14:
      case 15:
        return {
          kind: "match",
          test: test(names, depth),
          yes: value(type, names, depth - 1),
          no: value(type, names, depth - 1),
        };
      case 16: {
        const [body, inner] = scoped(names, depth);

        return { kind: "loop", body, result: value(type, inner, depth - 1) };
      }

      case 17: {
        const [body, inner] = scoped(names, depth);

        return {
          kind: "try",
          body,
          result: value(type, inner, depth - 1),
          other: fresh(type, names, 0),
        };
      }

      case 18:
      case 22: {
        const o = place("maybe", names);
        const name = pick(localNames);

        return o === undefined
          ? plain()
          : {
              kind: roll === 18 ? "inside" : "opened",
              of: chance(0.2) ? { kind: "move", of: o } : o,
              name,
              result: value(
                type,
                [
                  ...names.filter((item) => item.name !== name),
                  { name, type: "list", origin: "taken" },
                ],
                depth - 1,
              ),
              other: fresh(type, names, 0),
            };
      }

      case 19:
        return { kind: "wrapped", of: value(type, names, depth - 1) };
      case 20: {
        const o = place("maybe", names);

        return type === "list" && o !== undefined
          ? { kind: "default", of: o, other: fresh("list", names, 0) }
          : plain();
      }

      case 21: {
        const whole = names.filter((item) => item.type === type && item.origin === "taken");

        return whole.length === 0 ? plain() : { kind: "move", of: named(pick(whole).name) };
      }

      default: {
        const [body, inner] = scoped(names, depth);

        return { kind: "block", body, result: value(type, inner, depth - 1) };
      }
    }
  };

  const again = (names: Names, from: string, type: Type): Expression =>
    pick<Expression>([
      named(from),
      { kind: "move", of: named(from) },
      { kind: "move", of: named(from) },
      { kind: "wrapped", of: named(from) },
      { kind: "block", body: [], result: { kind: "move", of: named(from) } },
      { kind: "loop", body: [], result: { kind: "move", of: named(from) } },
      {
        kind: "if",
        test: test(names, 0),
        yes: { kind: "move", of: named(from) },
        no: fresh(type, names, 0),
      },
      { kind: "match", test: test(names, 0), yes: named(from), no: fresh(type, names, 0) },
    ]);

  const declare = (names: Names, type: Type): string => {
    const name = pick(localNames);
    const old = names.findIndex((item) => item.name === name);

    if (old >= 0) {
      names.splice(old, 1);
    }

    names.push({ name, type, origin: "taken" });

    return name;
  };

  const inBody = (names: Names, name: string, type: Type, depth: number): Array<Statement> => {
    const inner: Names = [
      ...names.filter((item) => item.name !== name),
      { name, type, origin: "taken" },
    ];

    return [write(inner, depth - 1, name), ...(chance(0.3) ? statement(inner, depth - 1) : [])];
  };

  const write = (names: Names, depth: number, name?: string): Statement => {
    const own = name === undefined ? names : names.filter((item) => item.name === name);
    const from = own.length === 0 ? names : own;
    const number = place("num", from);
    const list = target("list", from, depth);
    const roll = below(10);

    if (roll < 3 && list !== undefined) {
      return {
        kind: "push",
        style: chance(0.7) ? "method" : "plain",
        list,
        value: numeric(names, depth - 1),
      };
    }

    if (roll < 6 && number !== undefined) {
      return {
        kind: chance(0.7) ? "increase" : "assign",
        place: number,
        value: chance(0.3) ? change(names, number, depth) : numeric(names, depth),
      };
    }

    return { kind: "ignore", value: writeTo(from, Math.max(depth, 1)) ?? numeric(names, depth) };
  };

  const statement = (names: Names, depth: number): Array<Statement> => {
    const type = pick<Type>([
      "num",
      "list",
      "list",
      "row",
      "row",
      "point",
      "rows",
      "maybe",
      "grid",
    ]);

    const roll = depth <= 0 ? 20 : below(20);

    if (roll < 7) {
      const given = value(type, names, depth);
      const written = given.kind === "made" || chance(0.4) ? type : undefined;
      const name = declare(names, type);
      const first: Statement = { kind: "let", name, type: written, value: given };

      if (chance(0.7)) {
        return [first, ...(chance(0.75) ? [write(names, depth - 1, name)] : [])];
      }

      const next = again(names, name, type);

      if (chance(0.3)) {
        const inner = pick(localNames);

        return [
          first,
          { kind: "match pair", name: inner, value: next, body: inBody(names, inner, type, depth) },
        ];
      }

      const second = declare(names, type);

      return [
        first,
        chance(0.3)
          ? { kind: "let pair", name: second, value: next }
          : { kind: "let", name: second, type: undefined, value: next },
        write(names, depth - 1, second),
      ];
    }

    if (roll === 7) {
      const given = value("maybe", names, depth - 1);
      const name = declare(names, "list");

      return [{ kind: "let some", name, value: given }, write(names, depth - 1, name)];
    }

    if (roll === 8) {
      const name = pick(localNames);

      return [
        {
          kind: "if some",
          name,
          value: value("maybe", names, depth - 1),
          body: inBody(names, name, "list", depth),
        },
      ];
    }

    if (roll === 9) {
      const [from, item] = pick<[Type, Type]>([
        ["rows", "row"],
        ["grid", "list"],
        ["points", "point"],
        ["list", "num"],
      ]);

      const list = target(from, names, depth);
      const name = pick(localNames);

      if (list !== undefined) {
        return [
          {
            kind: "each",
            name,
            mode: chance(0.7) ? "mut" : "view",
            list,
            body: inBody(names, name, item, depth),
          },
        ];
      }
    }

    if (roll === 10) {
      const [body] = scoped(names, depth);

      return [{ kind: "when", test: test(names, depth), body }];
    }

    if (roll === 11) {
      const [body, inner] = scoped(names, depth);
      const counter = `turn${names.length}`;

      return [
        {
          kind: "rounds",
          counter,
          rounds: 1 + below(3),
          body,
          last: numeric(inner, depth - 1),
          named: chance(0.5),
        },
      ];
    }

    if (roll === 14) {
      const given = slice(names, false);

      if (given !== undefined) {
        const name = declare(names, "part");

        const read =
          place(
            "num",
            names.filter((item) => item.name === name),
          ) ?? num(0);

        const others = names.filter((item) => item.name !== name && item.origin === "state");
        const sum = place("num", others);

        return [
          { kind: "let", name, type: undefined, value: given },
          write(names, depth - 1),
          ...(sum === undefined ? [] : [{ kind: "increase" as const, place: sum, value: read }]),
        ];
      }
    }

    if (roll === 15 || roll === 16) {
      const counter = `turn${names.length}`;
      const more = chance(0.4) ? test(names, 1) : undefined;

      turns.push(counter);

      const [first, inner] = scoped(names, depth);
      const body = [...first, write(inner, depth - 1)];

      turns.pop();

      return [
        {
          kind: "while",
          counter,
          rounds: 1 + below(3),
          test: more,
          body,
        },
      ];
    }

    if (roll === 13) {
      const given = value("row", names, depth);
      const name = declare(names, "list");

      return [{ kind: "let items", name, value: given }, write(names, depth - 1, name)];
    }

    if (roll === 12) {
      const left = target(type, names, 0);

      if (left !== undefined) {
        return [{ kind: "assign", place: left, value: value(type, names, depth) }];
      }
    }

    return [write(names, depth)];
  };

  const kept = states.filter(() => chance(0.45));
  const chosen = kept.length === 0 ? states.slice(1, 3) : kept;
  const names: Names = chosen.map(({ name, type }) => ({ name, type, origin: "state" }));

  const start = chosen.map(({ name, type }) => ({
    kind: "let" as const,
    name,
    type,
    value: fresh(type, [], 0),
  }));

  const inside = chance(0.25);

  const actions = Array.from({ length: 1 + below(2) }, () => statement(names, 1 + below(3))).flat();

  const seenIn = (type: Type, base: Expression): Array<Expression> => {
    if (type === "num") {
      return [base];
    }

    if (type === "list") {
      return [
        { kind: "call", helper: "seen", style: "plain", args: [{ mode: "view", value: base }] },
      ];
    }

    return type === "maybe"
      ? [
          {
            kind: "call",
            helper: "has",
            style: "plain",
            args: [
              { mode: "view", value: base },
              { mode: "view", value: num(0) },
            ],
          },
        ]
      : (partsOf[type] ?? []).flatMap((part) => {
          const first = part.of(base);

          return [first, ...(first.kind === "item" ? [{ ...first, index: num(1) }] : [])].flatMap(
            (item) => seenIn(part.type, item),
          );
        });
  };

  const observed = chosen
    .filter(
      ({ name }) => inside || names.some((item) => item.name === name && item.origin === "state"),
    )
    .flatMap(({ name, type }) => seenIn(type, named(name)));

  const result = observed.reduce<Expression>(
    (sum, item) => ({
      kind: "add",
      left: { kind: "call", helper: "blend", style: "plain", args: [{ mode: "view", value: sum }] },
      right: item,
    }),
    num(1),
  );

  return { helpers: helperNames, fails, inside, start, body: actions, result };
}
