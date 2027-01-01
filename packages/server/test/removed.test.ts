import { join } from "node:path";

import { expect, onTestFinished } from "vite-plus/test";

import { secret } from "../../access/test/by-hand.ts";
import { openAccess } from "../src/access.ts";
import { openDoor } from "../src/door.ts";
import { openHost } from "../src/host.ts";
import { listen } from "../src/listen.ts";
import { newFolder, readLog } from "./harness.ts";
import { type PassHost, testRemoval } from "./removal-suite.ts";

const canvas = "weeks";
const expected = new Set(["a page needs a new pass: outdated"]);

async function openServer(port: number, file: string) {
  const problems: Array<string> = [];
  const access = openAccess({ secrets: [secret], now: Date.now, report: () => {} });

  const host = await openHost({
    ...{ file, note: () => {} },
    report: (problem) => {
      problems.push((Error.isError(problem) ? problem : problem.error).message);
    },
    passes: { ...access.passes, reach: "this_computer" },
  });

  const door = openDoor(host, access);
  const { close } = await listen(door, port);
  let ended: Promise<void> | undefined;

  const stop = (): Promise<void> => {
    ended ??= (async () => {
      close();
      await host[Symbol.asyncDispose]();
      door.closeAllConnections();
      expect(new Set(problems).difference(expected)).toEqual(new Set());
    })();

    return ended;
  };

  onTestFinished(stop);

  return { rooms: host.rooms, stop };
}

async function openNode(port: number): Promise<PassHost> {
  const file = join(newFolder(), "canvas.db");
  let server = await openServer(port, file);

  return {
    reached: () => server.rooms.reached(canvas),
    endAccess: (request) => server.rooms.endAccess(canvas, request),
    restart: async () => {
      await server.stop();
      server = await openServer(port, file);
    },
    countEntries: async () => {
      await server.stop();

      return readLog(file).length;
    },
  };
}

testRemoval("on Node", openNode);
