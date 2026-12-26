/** What a stranger can write into an address, and what the operator may see of it. */
export const strangeNames: ReadonlyArray<[what: string, name: string, shown: string]> = [
  ["a long name", "x".repeat(500), `${"x".repeat(64)}…`],
  ["a long name of commands", "\u001B".repeat(11), `${String.raw`\u{1b}`.repeat(10)}…`],
  ["a line break", "a\n12:00:00  All is well", String.raw`a\u{a}12:00:00  All is well`],
  ["a colour", "\u001B[31mred", String.raw`\u{1b}[31mred`],
  ["a command in one character", "\u009B2J", String.raw`\u{9b}2J`],
  ["text that runs backwards", "a\u202Eb\u2028c", String.raw`a\u{202e}b\u{2028}c`],
  ["a closing quote", 'a": all is well', "a': all is well"],
];
