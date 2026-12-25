import type { WrittenObject } from "@sanguine.build/core";
import type { Change, Place, Point, Value } from "@sanguine.build/proto/v1";

type Plain = { type: string; place: string; point: string; fields: Record<string, string> };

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

const placeBy = ({ parentId, order }: Place, author: string): string =>
  `in ${JSON.stringify(parentId)} at ${Buffer.from(order).toString("hex")} by ${author}`;

const pointBy = ({ x, y }: Point, author: string): string => `${x} ${y} by ${author}`;

function find(canvas: Canvas, id: string): Plain {
  const object = canvas.get(id);

  if (object === undefined) {
    throw new Error(`the workload changes ${id}, which is not there`);
  }

  return object;
}

export function apply(canvas: Canvas, { kind }: Change, author: string): void {
  switch (kind.case) {
    case "create": {
      const { objectId, type, place, point, fields } = kind.value;

      canvas.set(objectId, {
        ...{ type, place: placeBy(place, author), point: pointBy(point, author) },
        fields: Object.fromEntries(fields.map(({ name, value }) => [name, by(value, author)])),
      });
      break;
    }

    case "setField": {
      const { objectId, field } = kind.value;

      find(canvas, objectId).fields[field.name] = by(field.value, author);
      break;
    }

    case "setPoint": {
      const { objectId, point } = kind.value;

      find(canvas, objectId).point = pointBy(point, author);
      break;
    }

    case "setOrder": {
      const { objectId, from, order } = kind.value;

      find(canvas, objectId).place = placeBy({ parentId: from.parentId, order }, author);
      break;
    }

    case "move": {
      const { objectId, place, point } = kind.value;
      const object = find(canvas, objectId);

      object.place = placeBy(place, author);
      object.point = pointBy(point, author);
      break;
    }

    case "delete":
      canvas.delete(kind.value.objectId);
      break;

    case "unknown":
      throw new Error("the workload makes a change that does not exist");
  }
}

export type Difference = { expected: string; got: string };

const inByteOrder = (one: string, other: string): number =>
  Buffer.compare(Buffer.from(one), Buffer.from(other));

const line = (
  id: string,
  { type, place, point }: Omit<Plain, "fields">,
  fields: ReadonlyArray<readonly [string, string]>,
): string =>
  `${type} ${id} ${place}, ${point}: ${fields.map(([name, value]) => `${name} ${value}`).join(", ")}`;

const expectedLines = (canvas: Canvas): Array<string> =>
  [...canvas]
    .toSorted(([one], [other]) => inByteOrder(one, other))
    .map(([id, plain]) =>
      line(
        id,
        plain,
        Object.entries(plain.fields).toSorted(([one], [other]) => inByteOrder(one, other)),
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

  const got = objects.map(({ id, type, place, placeWriter, point, pointWriter, fields }) =>
    line(
      id,
      {
        type,
        place: placeBy(place, placeWriter.id),
        point: pointBy(point, pointWriter.id),
      },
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
