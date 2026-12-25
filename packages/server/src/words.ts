import type { Problem } from "@sanguine.build/room";

const inColumns = (rows: ReadonlyArray<readonly [string, string]>): string => {
  const width = Math.max(...rows.map(([name]) => name.length));

  return rows.map(([name, value]) => `${name.padEnd(width)}  ${value}`).join("\n");
};

type Started = {
  readonly canvases: ReadonlyArray<string>;
  readonly url: string;
  readonly file: string;
};

export const describe = ({ canvases, url, file }: Started): string =>
  [
    inColumns([...canvases.map((name) => [`Canvas "${name}"`, url] as const), ["Saved in", file]]),
    "Ctrl+C stops the server. What is saved stays.",
  ].join("\n");

const messagesOf = (error: Error): Array<string> => [
  error.message,
  ...(Error.isError(error.cause) ? messagesOf(error.cause) : []),
];

export const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

export const complain = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

export function tell(problem: Problem | Error): void {
  const time = new Date().toLocaleTimeString("en-GB");

  const [error, where] = Error.isError(problem)
    ? [problem, ""]
    : [problem.error, `Canvas "${problem.canvas}": `];

  complain(`${time}  ${where}${messagesOf(error).join(": ")}`);
}
