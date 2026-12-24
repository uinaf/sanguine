export const camel = (name: string): string =>
  name.replaceAll(/_([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase());

export const pascal = (name: string): string => {
  const inner = camel(name);

  return inner.charAt(0).toUpperCase() + inner.slice(1);
};

export const snake = (name: string): string =>
  name.replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, "_").toLowerCase();

export const oneofName = (message: string, name: string): string => `${message}${pascal(name)}`;

export const docs = (comment: string | undefined, indent = ""): string =>
  comment === undefined ? "" : `${indent}/** ${comment.replaceAll("\n", " ")} */\n`;
