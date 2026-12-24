export type Cell = { value: Value };

export type Value =
  | { kind: "number"; number: number }
  | { kind: "list"; items: Array<Cell> }
  | { kind: "record"; copy: boolean; fields: Map<string, Cell> }
  | { kind: "maybe"; inside: Cell };

export const number = (value: number): Value => ({ kind: "number", number: value });

export const listOf = (numbers: Array<number>): Value => ({
  kind: "list",
  items: numbers.map((value) => ({ value: number(value) })),
});

export function numberIn(cell: Cell | undefined): number {
  if (cell?.value.kind !== "number") {
    throw new Error("the search has no number here");
  }

  return cell.value.number;
}

export function clone(value: Value): Value {
  const cell = (inner: Cell): Cell => ({ value: clone(inner.value) });

  switch (value.kind) {
    case "number":
      return value;
    case "list":
      return { kind: "list", items: value.items.map(cell) };
    case "record":
      return {
        ...value,
        fields: new Map([...value.fields].map(([name, inner]) => [name, cell(inner)])),
      };
    case "maybe":
      return { kind: "maybe", inside: cell(value.inside) };
  }
}

export function isCopy(value: Value): boolean {
  return value.kind === "number" || (value.kind === "record" && value.copy);
}

/** Only numbers and lists are compared. */
export function isSame(left: Value, right: Value): boolean {
  if (left.kind === "list" && right.kind === "list") {
    return (
      left.items.length === right.items.length &&
      left.items.every((item, index) => {
        const other = right.items[index];

        return other !== undefined && isSame(item.value, other.value);
      })
    );
  }

  return left.kind === "number" && right.kind === "number" && left.number === right.number;
}
