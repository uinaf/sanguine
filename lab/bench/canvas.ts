import type { WrittenObject } from "@sanguine.build/core";
import type { Change, Point, Value } from "@sanguine.build/proto/v1";

type Plain = { type: string; point: string; fields: Record<string, string> };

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

const at = ({ x, y }: Point, author: string): string => `at ${x} ${y} by ${author}`;

export function apply(canvas: Canvas, { kind }: Change, author: string): void {
  switch (kind.case) {
    case "create": {
      const { objectId, type, fields, point } = kind.value;

      canvas.set(objectId, {
        ...{ type, point: at(point, author) },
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

    case "setPoint": {
      const { objectId, point } = kind.value;
      const object = canvas.get(objectId);

      if (object === undefined) {
        throw new Error(`the workload moves ${objectId}, which is not there`);
      }

      object.point = at(point, author);
      break;
    }

    case "delete":
      canvas.delete(kind.value.objectId);
      break;

    case "move":
    case "setOrder":
    case "unknown":
      throw new Error(`no workload makes a change of the kind ${kind.case}`);
  }
}

/** Whether a page shows this change. Entries come whole and in order, so it has every earlier one. */
export function hasChange(
  objects: ReadonlyMap<
    string,
    {
      readonly point: Point;
      readonly fields: ReadonlyArray<{ readonly name: string; readonly value: Value }>;
    }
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

    case "setPoint": {
      const { objectId, point } = kind.value;
      const shown = objects.get(objectId)?.point;

      return shown?.x === point.x && shown.y === point.y;
    }

    default:
      throw new Error(`the bench cannot see a change of the kind ${kind.case}`);
  }
}

export type Difference = { expected: string; got: string };

export const inByteOrder = (one: string, other: string): number =>
  Buffer.compare(Buffer.from(one), Buffer.from(other));

const line = (
  { id, type, point }: Omit<Plain, "fields"> & { id: string },
  fields: ReadonlyArray<readonly [string, string]>,
): string =>
  `${type} ${id} ${point}: ${fields.map(([name, value]) => `${name} ${value}`).join(", ")}`;

const expectedLines = (canvas: Canvas): Array<string> =>
  [...canvas]
    .toSorted(([one], [other]) => inByteOrder(one, other))
    .map(([id, { type, point, fields }]) =>
      line(
        { id, type, point },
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

  const got = objects.map(({ id, type, point, pointWriter, fields }) =>
    line(
      { id, type, point: at(point, pointWriter.id) },
      fields.map(({ name, value, writer }) => [name, by(value, writer.id)] as const),
    ),
  );

  const first = Array.from({ length: Math.max(expected.length, got.length) }).findIndex(
    (_, index) => expected[index] !== got[index],
  );

  return first === -1
    ? undefined
    : {
        expected: `object ${first + 1} of ${expected.length}: ${expected[first] ?? "nothing"}`,
        got: `object ${first + 1} of ${got.length}: ${got[first] ?? "nothing"}`,
      };
}
