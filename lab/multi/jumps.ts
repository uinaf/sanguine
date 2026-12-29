import {
  array,
  type InferOutput,
  maxLength,
  minValue,
  number,
  parseJson,
  pipe,
  regex,
  safeInteger,
  safeParse,
  strictObject,
  string,
} from "valibot";
import { maxDrawings, maxDrawingsLength, Writer } from "./limits.ts";

const key = "sanguine:my-drawings";

const Jump = strictObject({
  id: pipe(string(), regex(/^[a-f0-9]{32}$/u)),
  writer: Writer,
  position: pipe(number(), safeInteger(), minValue(1)),
});

const List = pipe(
  string(),
  maxLength(maxDrawingsLength),
  parseJson(),
  array(Jump),
  maxLength(maxDrawings),
);

type Jump = InferOutput<typeof Jump>;

export function drawings() {
  let recent: Array<Jump> = [];
  let temporary = false;
  let previous: ReadonlySet<string> | undefined;
  let owner: string | undefined;

  function read() {
    try {
      const saved = safeParse(List, localStorage.getItem(key) ?? "[]");
      recent = saved.success ? saved.output : [];
    } catch {
      temporary = true;
    }
  }

  read();

  return {
    temporary: () => temporary,
    list: () => recent.filter(({ writer }) => writer === owner),
    update(writer: string, position: number, marks: ReadonlySet<string>) {
      const before = previous;
      previous = marks;

      if (owner !== writer || !before) {
        owner = writer;

        return true;
      }

      const added = new Set<string>();

      for (const id of marks) {
        if (!before.has(id) && safeParse(Jump, { id, writer, position }).success) {
          added.add(id);
        }
      }

      if (!added.size) {
        return marks.size !== before.size;
      }

      if (!temporary) {
        read();
      }

      recent = [
        ...Array.from(added, (id) => ({ id, writer, position })),
        ...recent.filter((jump) => jump.writer === writer && !added.has(jump.id)),
      ].slice(0, maxDrawings);

      if (!temporary) {
        try {
          localStorage.setItem(key, JSON.stringify(recent));
        } catch {
          temporary = true;
        }
      }

      return true;
    },
  };
}
