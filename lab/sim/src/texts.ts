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
