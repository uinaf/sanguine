import type { WrittenObject } from "@sanguine.build/core";
import type { Change, Value } from "@sanguine.build/proto/v1";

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

const by = (value: Value, author: string): string => `${show(value)} by ${author}`;

export function apply(canvas: Canvas, { kind }: Change, author: string): void {
  switch (kind.case) {
    case "create": {
      const { objectId, type, fields } = kind.value;

      canvas.set(objectId, {
        type,
        fields: Object.fromEntries(fields.map(({ name, value }) => [name, by(value, author)])),
      });
      break;
    }

    case "setField": {
      const { objectId, field } = kind.value;
      const object = canvas.get(objectId);

      if (object === undefined) {
        throw new Error(`the workload changes ${objectId}, which is not there`);
      }

      object.fields[field.name] = by(field.value, author);
      break;
    }

    case "delete":
      canvas.delete(kind.value.objectId);
      break;

    case "unknown":
      throw new Error("the workload makes a change that does not exist");
  }
}

/** Whether a page shows this change. Entries come whole and in order, so it has every earlier one. */
export function hasChange(
  objects: ReadonlyMap<
    string,
    { readonly fields: ReadonlyArray<{ readonly name: string; readonly value: Value }> }
  >,
  { kind }: Change,
): boolean {
  switch (kind.case) {
    case "create":
      return objects.has(kind.value.objectId);
    case "delete":
      return !objects.has(kind.value.objectId);
    case "setField": {
      const { objectId, field } = kind.value;
      const shown = objects.get(objectId)?.fields.find(({ name }) => name === field.name);

      return shown !== undefined && show(shown.value) === show(field.value);
    }

    default:
      throw new Error(`the bench cannot see a change of the kind ${kind.case}`);
  }
}

export type Difference = { expected: string; got: string };

export const inByteOrder = (one: string, other: string): number =>
  Buffer.compare(Buffer.from(one), Buffer.from(other));

const line = (id: string, type: string, fields: ReadonlyArray<readonly [string, string]>): string =>
  `${type} ${id}: ${fields.map(([name, value]) => `${name} ${value}`).join(", ")}`;

const expectedLines = (canvas: Canvas): Array<string> =>
  [...canvas]
    .toSorted(([one], [other]) => inByteOrder(one, other))
    .map(([id, { type, fields }]) =>
      line(
        id,
        type,
        Object.entries(fields).toSorted(([one], [other]) => inByteOrder(one, other)),
      ),
    );

/**
 * The first difference. Section 8 of the core's page promises objects and fields in byte order, so
 * a wrong order and a second copy are differences too.
 */
export function compare(
  canvas: Canvas,
  objects: ReadonlyArray<WrittenObject>,
): Difference | undefined {
  const expected = expectedLines(canvas);

  const got = objects.map(({ id, type, fields }) =>
    line(
      id,
      type,
      fields.map(({ name, value, writer }) => [name, by(value, writer.id)] as const),
    ),
  );

  const at = Array.from({ length: Math.max(expected.length, got.length) }).findIndex(
    (_, index) => expected[index] !== got[index],
  );

  return at === -1
    ? undefined
    : {
        expected: `object ${at + 1} of ${expected.length}: ${expected[at] ?? "nothing"}`,
        got: `object ${at + 1} of ${got.length}: ${got[at] ?? "nothing"}`,
      };
}
