import type { Point } from "@sanguine.build/proto/v1";

const scripts = ["Мы вместе рисуем. ", "我们一起画", "نرسم معا ", "éx", "ağ漢🩸", "🩸🎨"] as const;

const lengths = [331, 700, 258, 1400] as const;

/** Every third edit has a long text. The id alone decides it, so an old seed keeps its story. */
export function textOf(id: number): string {
  const mark = `edit ${id}`;

  if (id % 3 !== 0) {
    return mark;
  }

  const turn = id / 3 - 1;
  const script = scripts[turn % scripts.length] ?? scripts[0];
  const length = lengths[turn % lengths.length] ?? lengths[0];

  return `${mark} ${script.repeat(Math.ceil(length / script.length))}`;
}

export const idIn = (text: string): number =>
  Number(/^edit (\d+)(?: |$)/u.exec(text)?.[1] ?? Number.NaN);

/** Every drag and every move carries the id of its edit in its point. */
export const pointOf = (id: number): Point => ({ x: 64 * id, y: -id });

export const sayPoint = ({ x, y }: Point): string =>
  x > 0 && x === -64 * y ? `edit ${-y}` : `${x}, ${y}`;

/** The other way round, for the rules that count with a point. */
export function readPoint(said: string): Point {
  const id = idIn(said);

  if (!Number.isNaN(id)) {
    return pointOf(id);
  }

  const [x = 0, y = 0] = said.split(", ").map(Number);

  return { x, y };
}

const keyByteOf = (id: number): number => 64 * (1 + (id % 3));

export const orderOf = (id: number): Uint8Array => Uint8Array.of(keyByteOf(id));

/** A change of the order alone has nothing else that could carry the id. */
export const orderWithIdOf = (id: number): Uint8Array =>
  Uint8Array.of(keyByteOf(id), id >> 16, (id >> 8) & 255, id & 255);

export function sayOrder(order: Uint8Array): string {
  const [first = 0, high, middle, low] = order;

  return order.length === 4 && high !== undefined && middle !== undefined && low !== undefined
    ? `edit ${(high << 16) | (middle << 8) | low} at ${first}`
    : order.join(".");
}

export function readOrder(said: string): Uint8Array {
  const [, id, first] = /^edit (\d+) at (\d+)$/u.exec(said) ?? [];

  if (id === undefined || first === undefined) {
    return Uint8Array.from(said.split("."), Number);
  }

  const number = Number(id);

  return Uint8Array.of(Number(first), number >> 16, (number >> 8) & 255, number & 255);
}

/** A right text is said by its id alone, and a wrong one by where it goes wrong. */
export function sayText(text: string): string {
  const id = idIn(text);

  if (Number.isNaN(id)) {
    return text;
  }

  const right = textOf(id);

  if (text === right) {
    return `edit ${id}`;
  }

  let same = 0;

  while (same < text.length && text[same] === right[same]) {
    same += 1;
  }

  return `edit ${id} with a wrong text: ${text.length} of ${right.length} characters, and the first ${same} are right`;
}
