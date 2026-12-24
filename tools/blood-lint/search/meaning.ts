import { helpers, stop } from "./helpers.ts";
import { type Expression, failed, type Program, type Statement, type Test } from "./program.ts";
import { type Cell, clone, isCopy, isSame, number, numberIn, type Value } from "./value.ts";

type Names = Map<string, Cell>;

const outOfRange = new Error("the program reads an element that is not there");

/**
 * What the program must return: names stand for places, and arguments are read from left to right.
 * Nothing when the program reads an element that is not there.
 */
export function meaningOf(program: Program): number | undefined {
  const names: Names = new Map();

  try {
    run(program.start, names);
    run(program.body, program.inside ? new Map(names) : names);

    return numberIn(find(program.result, names));
  } catch (error) {
    if (error === outOfRange) {
      return undefined;
    }

    if (error === stop) {
      return failed;
    }

    throw error;
  }
}

function run(body: Array<Statement>, names: Names): void {
  for (const statement of body) {
    step(statement, names);
  }
}

function holds({ left, equals }: Test, names: Names): boolean {
  return numberIn(find(left, names)) === equals;
}

const bound = ({ value }: Cell): Cell => ({ value: isCopy(value) ? clone(value) : value });

function inside(cell: Cell): Cell {
  if (cell.value.kind !== "maybe") {
    throw new Error("the search has no option here");
  }

  return cell.value.inside;
}

function itemsOf(cell: Cell): Array<Cell> {
  if (cell.value.kind !== "list") {
    throw new Error("the search has no list here");
  }

  return cell.value.items;
}

function part(found: Cell | undefined, what: string): Cell {
  if (found === undefined) {
    throw new Error(`the search has no ${what} here`);
  }

  return found;
}

function step(statement: Statement, names: Names): void {
  switch (statement.kind) {
    case "let":
    case "let pair":
      names.set(statement.name, bound(find(statement.value, names)));
      break;
    case "let some":
      names.set(statement.name, bound(inside(find(statement.value, names))));
      break;
    case "let items": {
      const { value } = find(statement.value, names);

      names.set(
        statement.name,
        part(value.kind === "record" ? value.fields.get("items") : undefined, "items"),
      );
      break;
    }

    case "assign": {
      const place = find(statement.place, names);

      place.value = snapshot(find(statement.value, names));
      break;
    }

    case "increase": {
      const place = find(statement.place, names);
      const amount = numberIn(find(statement.value, names));

      place.value = number(numberIn(place) + amount);
      break;
    }

    case "ignore":
      find(statement.value, names);
      break;
    case "push": {
      const items = itemsOf(find(statement.list, names));

      items.push({ value: snapshot(find(statement.value, names)) });
      break;
    }

    case "match pair":
      run(statement.body, new Map(names).set(statement.name, bound(find(statement.value, names))));
      break;
    case "if some":
      run(
        statement.body,
        new Map(names).set(statement.name, bound(inside(find(statement.value, names)))),
      );
      break;
    case "each":
      for (const item of [...itemsOf(find(statement.list, names))]) {
        run(
          statement.body,
          new Map(names).set(statement.name, statement.mode === "mut" ? item : bound(item)),
        );
      }

      break;
    case "when":
      if (holds(statement.test, names)) {
        run(statement.body, new Map(names));
      }

      break;
    case "while": {
      const counter: Cell = { value: number(0) };

      names.set(statement.counter, counter);

      while (
        numberIn(counter) < statement.rounds &&
        (statement.test === undefined || holds(statement.test, names))
      ) {
        counter.value = number(numberIn(counter) + 1);
        run(statement.body, new Map(names));
      }

      break;
    }

    case "rounds": {
      const counter: Cell = { value: number(0) };

      names.set(statement.counter, counter);

      while (numberIn(counter) !== statement.rounds) {
        const inner = new Map(names);

        counter.value = number(numberIn(counter) + 1);
        run(statement.body, inner);
        find(statement.last, inner);
      }
    }
  }
}

function snapshot(cell: Cell): Value {
  return clone(cell.value);
}

function find(value: Expression, names: Names): Cell {
  switch (value.kind) {
    case "number":
      return { value: number(value.value) };
    case "name":
      return part(names.get(value.name), value.name);
    case "field": {
      const base = find(value.base, names).value;

      return part(base.kind === "record" ? base.fields.get(value.field) : undefined, value.field);
    }

    case "item": {
      const items = itemsOf(find(value.base, names));

      const item = items[numberIn(find(value.index, names))];

      if (item === undefined) {
        throw outOfRange;
      }

      return item;
    }

    case "call": {
      const cells = value.args.map(({ mode, value: argument }) => {
        const cell = find(argument, names);

        return mode === "mut" ? cell : { value: snapshot(cell) };
      });

      const helper = helpers[value.helper];

      if (helper === undefined) {
        throw new Error(`the search has no helper ${value.helper}`);
      }

      return { value: helper.run(...cells) };
    }

    case "add":
      return {
        value: number(numberIn(find(value.left, names)) + numberIn(find(value.right, names))),
      };
    case "rest":
      return { value: number(numberIn(find(value.of, names)) % value.by) };
    case "slice": {
      const all = itemsOf(find(value.of, names));
      const from = numberIn(find(value.from, names));
      const to = numberIn(find(value.to, names));

      if (from >= to || to > all.length) {
        throw outOfRange;
      }

      const part: Cell = { value: { kind: "list", items: all.slice(from, to) } };

      return value.owned ? { value: snapshot(part) } : part;
    }

    case "length":
      return { value: number(itemsOf(find(value.of, names)).length) };
    case "clone":
      return { value: snapshot(find(value.of, names)) };
    case "move":
    case "wrapped":
      return find(value.of, names);
    case "closure":
      return find(value.result, new Map(names));
    case "block":
    case "loop": {
      const inner = new Map(names);

      run(value.body, inner);

      return find(value.result, inner);
    }

    case "try":
      try {
        const inner = new Map(names);

        run(value.body, inner);

        return find(value.result, inner);
      } catch (error) {
        if (error === stop) {
          return find(value.other, names);
        }

        throw error;
      }

    case "if":
    case "match":
      return find(holds(value.test, names) ? value.yes : value.no, new Map(names));
    case "equal": {
      const left = snapshot(find(value.left, names));
      const right = snapshot(find(value.right, names));

      return { value: number(isSame(left, right) ? 1 : 2) };
    }

    case "pair":
      return {
        value: number(numberIn(find(value.left, names)) + numberIn(find(value.right, names)) * 3),
      };
    case "text":
      return {
        value: number(
          `${numberIn(find(value.left, names))}${numberIn(find(value.right, names))}`.length,
        ),
      };
    case "inside":
    case "opened":
      return find(
        value.result,
        new Map(names).set(value.name, bound(inside(find(value.of, names)))),
      );
    case "default":
      return inside(find(value.of, names));
    case "minus":
      return { value: number(value.signed ? 2 : 1) };
    case "made":
      return { value: made(value, names) };
  }
}

function made(value: Extract<Expression, { kind: "made" }>, names: Names): Value {
  const parts = value.parts.map((item): Cell => ({ value: snapshot(find(item, names)) }));
  const [first = { value: number(0) }, second = { value: number(0) }] = parts;

  switch (value.type) {
    case "row":
      return {
        kind: "record",
        copy: false,
        fields: new Map([
          ["at", first],
          ["items", second],
        ]),
      };
    case "point":
      return { kind: "record", copy: true, fields: new Map([["at", first]]) };
    case "maybe":
      return { kind: "maybe", inside: first };
    default:
      return { kind: "list", items: parts };
  }
}
