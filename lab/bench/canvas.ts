import type { CanvasObject, Change, Value } from "@sanguine.build/proto/v1";

type Plain = { type: string; fields: Record<string, string> };

/** What a canvas must show. It is worked out here, without the core. */
export type Canvas = Map<string, Plain>;

function show({ kind }: Value): string {
  switch (kind.case) {
    case "whole":
      return String(kind.value);
    case "text":
      return JSON.stringify(kind.value);
    default:
      return `a value of the kind ${kind.case}`;
  }
}

export function apply(canvas: Canvas, { kind }: Change): void {
  switch (kind.case) {
    case "create": {
      const { objectId, type, fields } = kind.value;

      canvas.set(objectId, {
        type,
        fields: Object.fromEntries(fields.map(({ name, value }) => [name, show(value)])),
      });
      break;
    }

    case "setField": {
      const { objectId, field } = kind.value;
      const object = canvas.get(objectId);

      if (object === undefined) {
        throw new Error(`the workload changes ${objectId}, which is not there`);
      }

      object.fields[field.name] = show(field.value);
      break;
    }

    case "delete":
      canvas.delete(kind.value.objectId);
      break;

    case "unknown":
      throw new Error("the workload makes a change that does not exist");
  }
}

export const fromObjects = (objects: ReadonlyArray<CanvasObject>): Canvas =>
  new Map(
    objects.map(({ id, type, fields }) => [
      id,
      { type, fields: Object.fromEntries(fields.map(({ name, value }) => [name, show(value)])) },
    ]),
  );

export type Difference = { expected: string; got: string };

function describe(id: string, object: Plain | undefined): string {
  const fields = Object.entries(object?.fields ?? {})
    .toSorted(([one], [other]) => (one < other ? -1 : 1))
    .map(([name, value]) => `${name} ${value}`);

  return object === undefined ? `no ${id}` : `${object.type} ${id}: ${fields.join(", ")}`;
}

/** The first object that is not as it must be. */
export function compare(expected: Canvas, got: Canvas): Difference | undefined {
  for (const id of new Set([...expected.keys(), ...got.keys()])) {
    const [mine, theirs] = [describe(id, expected.get(id)), describe(id, got.get(id))];

    if (mine !== theirs) {
      return { expected: mine, got: theirs };
    }
  }

  return undefined;
}
