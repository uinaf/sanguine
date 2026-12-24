export interface Token {
  readonly text: string;
  readonly line: number;
}

const PART =
  /(?:[ \t\r\n\v\f]+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<token>\w+|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?!\/\*)[^"'])/guy;

export class SchemaError extends Error {}

/** The words and signs of a .proto file as they are written, without comments and white space. */
export const tokensOf = (source: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = [];
  let line = 1;
  let end = 0;

  for (const { 0: part, groups } of source.matchAll(PART)) {
    const text = groups?.["token"];

    if (text !== undefined) {
      tokens.push({ text, line });
    }

    line += part.split("\n").length - 1;
    end += part.length;
  }

  if (end !== source.length) {
    throw new SchemaError(`line ${line}: a string or a comment does not end`);
  }

  return tokens;
};

/** The first place where the files differ in more than comments and white space. */
export const firstChange = (before: string, after: string): string | undefined => {
  const old = tokensOf(before);
  const now = tokensOf(after);
  const at = old.findIndex(({ text }, index) => text !== now[index]?.text);
  const index = at === -1 ? old.length : at;

  if (index === old.length && index === now.length) {
    return undefined;
  }

  const has = now[index] ?? { text: "nothing more", line: now.at(-1)?.line ?? 1 };

  return `line ${has.line} has ${has.text} and had ${old[index]?.text ?? "nothing more"}`;
};
