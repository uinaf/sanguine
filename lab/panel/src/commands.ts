import type { LabServer } from "./server.ts";
import type { Wire } from "./wire.ts";

export type Lab = { readonly server: LabServer; readonly wire: Wire };

export type Command = {
  readonly name: string;
  readonly label: string;
  readonly says: string;
  readonly run: (lab: Lab) => Promise<void> | void;
};

export const slowMs = 2000;

/** The buttons of the page and the commands of the terminal. */
export const commands: ReadonlyArray<Command> = [
  {
    name: "kill",
    label: "Kill the server",
    says: "The process ends at once and cannot finish anything.",
    run: ({ server }) => server.kill(),
  },
  {
    name: "start",
    label: "Bring the server back",
    says: "It starts again on the same file.",
    run: ({ server }) => server.start(),
  },
  {
    name: "slow",
    label: "Slow the network",
    says: `Every message takes ${slowMs / 1000} seconds, in both directions.`,
    run: ({ wire }) => {
      wire.slow(slowMs);
    },
  },
  {
    name: "lose-edit",
    label: "Lose the next edit",
    says: "A browser sends it. The server never gets it.",
    run: ({ wire }) => {
      wire.loseNext("edit");
    },
  },
  {
    name: "lose-answer",
    label: "Lose the next answer",
    says: "The next edit is stored. The browser never hears that.",
    run: ({ wire }) => {
      wire.loseNext("answer");
    },
  },
  {
    name: "cut",
    label: "Cut the connections",
    says: "Every tab loses its connection once and may connect again.",
    run: ({ wire }) => {
      wire.cut();
    },
  },
  {
    name: "offline",
    label: "Go offline",
    says: "Every tab loses its connection and cannot connect again.",
    run: ({ wire }) => {
      wire.goOffline();
    },
  },
  {
    name: "normal",
    label: "Return to normal",
    says: "The network is good again and the server runs.",
    run: async ({ server, wire }) => {
      wire.calmDown();
      await server.start();
    },
  },
];
