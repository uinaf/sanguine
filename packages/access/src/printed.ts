const mostShown = 64;

/** A terminal obeys some characters, and others start a line or turn the text around. This shows them. */
export const printed = (text: string): string =>
  text.replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, (sign) => `\\u{${sign.codePointAt(0)?.toString(16)}}`);

/** A name that anybody can invent, for the operator. */
export function strangeName(name: string): string {
  let shown = "";

  for (const sign of name) {
    const next = sign === '"' ? "'" : printed(sign);

    if (shown.length + next.length > mostShown) {
      return `${shown}…`;
    }

    shown += next;
  }

  return shown;
}
