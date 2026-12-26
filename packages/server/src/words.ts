import { printed } from "@sanguine.build/access/inside";
import { fileSpace } from "@sanguine.build/journal/inside";
import type { Problem } from "@sanguine.build/room";

const inColumns = (rows: ReadonlyArray<readonly [string, string]>): string => {
  const width = Math.max(...rows.map(([name]) => name.length));

  return rows.map(([name, value]) => `${name.padEnd(width)}  ${value}`).join("\n");
};

type Started = {
  readonly canvases: ReadonlyArray<string>;
  readonly people: ReadonlyArray<{ readonly name: string; readonly url: string }>;
  readonly file: string;
  readonly agents: ReadonlyArray<{ readonly name: string; readonly task: string }>;
};

export const describe = ({ canvases, people, file, agents }: Started): string =>
  [
    inColumns([
      ...canvases.flatMap((canvas) =>
        people.map(
          ({ name, url }) =>
            [
              `Canvas "${canvas}"${people.length === 1 && name === "you" ? "" : ` as ${name}`}`,
              url,
            ] as const,
        ),
      ),
      ["Saved in", file],
      ...agents.map(
        ({ name, task }) => ["Agent", `${name}: ${task}. Start it on the page.`] as const,
      ),
    ]),
    "Ctrl+C stops the server. What is saved stays.",
  ].join("\n");

export const diskIsFull =
  "There is too little space on the disk. Nothing is saved until there is more. Nothing that was saved is lost.";

const mebibytes = (bytes: number): string => `${Math.floor(bytes / 1024 / 1024)} MiB`;

export const diskIsLow = (leftBytes: number): string =>
  leftBytes < fileSpace.reserveBytes
    ? `The disk has only ${mebibytes(leftBytes)} left, so nothing is saved. Delete something or make the disk larger until ${mebibytes(fileSpace.enoughBytes)} are free. Then saving goes on by itself.`
    : `The disk has only ${mebibytes(leftBytes)} left. Below ${mebibytes(fileSpace.reserveBytes)} nothing is saved until there is space.`;

export const hasSpaceAgain = "There is space again. Saving goes on.";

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

const withTime = (text: string): string =>
  `${new Date().toLocaleTimeString("en-GB")}  ${text.replaceAll("\n", `\n${" ".repeat(10)}`)}`;

export const tellTime = (text: string): void => {
  say(withTime(text));
};

export function tell(problem: Problem | Error): void {
  const [error, where] = Error.isError(problem)
    ? [problem, ""]
    : [problem.error, `Canvas "${printed(problem.canvas)}": `];

  const lines = messagesOf(error).join(": ").split("\n");

  complain(withTime(`${where}${lines.map(printed).join("\n")}`));
}
