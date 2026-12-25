import node from "node:fs/promises";
import { dirname } from "node:path";

import type { Disk, Handle } from "../src/folder.ts";

/** What a disk was asked, in order. `flush` of a folder makes the names in it last. */
export type Event = { what: "make" | "write" | "flush" | "resolve"; path: string };

/** Goes before and after each step, so a test can stop, kill or fail there. */
export type Reach = (step: string, path: string) => Promise<void> | void;

/** The real disk, and `reach` hears of each step that changes something. */
export function watchedDisk(reach: Reach): Disk {
  const around = async <Done>(step: string, path: string, run: () => Promise<Done>) => {
    await reach(`before ${step}`, path);

    const done = await run();

    await reach(`after ${step}`, path);

    return done;
  };

  const watch = (handle: Handle, path: string, isFolder: boolean): Handle => ({
    writeFile: (content) =>
      around("the write", path, async () => {
        const half = Math.floor(content.length / 2);

        await handle.writeFile(content.subarray(0, half));
        await reach("in the middle of the write", path);
        await handle.writeFile(content.subarray(half));
      }),
    sync: () =>
      around(isFolder ? "the flush of a folder" : "the flush of a file", path, () => handle.sync()),
    close: () => handle.close(),
  });

  return {
    ...node,
    mkdir: (path) => around("the folder", path, () => node.mkdir(path)),
    open: async (path, flags) =>
      flags === "wx"
        ? watch(await around("the file", path, () => node.open(path, flags)), path, false)
        : watch(await node.open(path, flags), path, true),
  };
}

const events: Readonly<Record<string, Event["what"]>> = {
  "after the folder": "make",
  "after the file": "make",
  "in the middle of the write": "write",
  "after the write": "write",
  "after the flush of a folder": "flush",
  "after the flush of a file": "flush",
};

export const eventOf = (step: string, path: string): Array<Event> => {
  const what = events[step];

  return what === undefined ? [] : [{ what, path }];
};

/**
 * What a power cut after these events would take from a file, as POSIX has it: bytes last after a
 * flush of the file, and a name lasts after a flush of its folder. A folder that nobody was seen to
 * make is not flushed either.
 */
export function lostByPowerCut(seen: ReadonlyArray<Event>, file: string): Array<string> {
  const last = (what: Event["what"], path: string): number =>
    seen.findLastIndex((event) => event.what === what && event.path === path);

  const lost = last("flush", file) > last("write", file) ? [] : ["its bytes"];

  for (let path = file; path !== dirname(path); path = dirname(path)) {
    const made = seen.findIndex((event) => event.what === "make" && event.path === path);
    const flushed = last("flush", dirname(path));

    if (flushed === -1 || flushed < made) {
      lost.push(
        path === file
          ? "its name"
          : `the name of the folder ${file.slice(path.length).split("/").length - 1} above it`,
      );
    }
  }

  return lost;
}
