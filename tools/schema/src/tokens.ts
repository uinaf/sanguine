import protobuf from "protobufjs";

export interface Token {
  readonly text: string;
  readonly line: number;
}

export class SchemaError extends Error {}

const PART =
  /(?:[ \t\r\n\v\f]+|\/\/[^\n]*)|(?<token>\w+|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?!\/\*)[^"'])/guy;

const isQuote = (text: string): boolean => text.startsWith('"') || text.startsWith("'");

const cutByGenerator = (source: string): ReadonlyArray<string> => {
  const { next } = protobuf.tokenize(source, true);
  const parts: Array<string> = [];

  for (let token = next(); token !== null; token = next()) {
    if (isQuote(token)) {
      parts.push(`${token}${next()}${next()}`);
    } else {
      parts.push(...(token.match(/\w+|./gsu) ?? []));
    }
  }

  return parts;
};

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

  if (source.startsWith("/*", end)) {
    throw new SchemaError(
      `line ${line}: write comments with //, because readers end /* differently`,
    );
  }

  if (end !== source.length) {
    throw new SchemaError(`line ${line}: a string does not end`);
  }

  const parts = cutByGenerator(source);

  const other = tokens.find(
    ({ text }, index) => parts[index] !== (isQuote(text) ? protobuf.tokenize.unescape(text) : text),
  );

  if (other !== undefined || parts.length !== tokens.length) {
    throw new SchemaError(
      `line ${other?.line ?? line}: the generator reads this in another way, so write it more simply`,
    );
  }

  return tokens;
};
