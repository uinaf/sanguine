import {
  asks,
  createAt,
  create,
  decide,
  decideWhile,
  edit,
  endRun,
  move,
  newCore,
  remove,
  seenUpTo,
  set,
  setOrder,
  setPoint,
  startRun,
  stored,
  takeAll,
  undoRun,
} from "./words.ts";
import type { CoreInputKind } from "../gen/core.ts";
import { ask } from "../src/core.ts";

export type Saved = {
  readonly entries: ReadonlyArray<Uint8Array>;
  readonly snapshots: ReadonlyArray<{ after: number; parts: ReadonlyArray<Uint8Array> }>;
};

/**
 * A canvas with every kind of entry, value and change that a server can store, and a snapshot with
 * runs in each stage.
 */
export async function saveEveryKind(): Promise<Saved> {
  const core = await newCore();
  const entries: Array<Uint8Array> = [];
  const snapshots: Array<Saved["snapshots"][number]> = [];

  const save = (input: CoreInputKind): void => {
    const said = ask(core, input);

    if (said.case !== "toStore" || said.value.entries.length !== 1) {
      throw new Error(`the core does not save entry ${entries.length + 1} of the canvas`);
    }

    entries.push(...said.value.entries);
    ask(core, stored(entries.length));
  };

  const inRun = (...asked: Parameters<typeof edit>): void =>
    save(decide(seenUpTo(entries.length, edit(...asked))));

  const keep = (): void => {
    snapshots.push({ after: entries.length, parts: takeAll(core) });
  };

  save(
    decide(
      edit("A1/a", "ann", [
        createAt("frame", { order: "40", x: 64, y: -128 }, { name: "Plan" }),
        createAt(
          "card",
          { in: "frame", order: "80", x: 640, y: 320 },
          {
            empty: null,
            flag: true,
            whole: -42,
            text: "Grüße 👋",
            data: new Uint8Array([0, 1, 255]),
          },
        ),
        createAt("note", { order: "c0" }, { text: "first", color: "red" }),
        createAt("loose", { order: "d0" }, { text: "by hand" }),
        createAt("torn", { order: "d8" }, { text: "whole" }),
        createAt("returned", { order: "dc" }, { text: "original" }),
        createAt("gone", { order: "e0" }, { text: "old" }),
      ]),
    ),
  );
  save(decide(edit("B1/b", "bob", [set("note", "text", "from Bob")])));
  save(decide(edit("A2/c", "ann", [remove("gone")])));
  save(decide(edit("B2/d", "bob", [move("note", { in: "frame", order: "a0", x: 5, y: 6 }, "")])));
  save(decide(asks("C1/e", "bot for ann", startRun("tidy", 3))));
  inRun("C2/f", "bot 5/ann", [
    set("card", "text", "by the bot"),
    set("card", "extra", 7),
    set("note", "color", "blue"),
    set("frame", "name", "Bot's plan"),
    set("loose", "text", "by the bot"),
    set("loose", "extra", true),
    create("temporary", { text: "draft" }),
    remove("returned"),
    move("loose", { in: "", order: "cc", x: 10, y: 20 }, ""),
    set("torn", "text", "by the bot"),
  ]);
  save(decide(edit("B3/g", "bob", [set("note", "color", "green"), remove("torn")])));
  save(decide(asks("D1/h", "bot for bob", startRun("write"))));
  inRun("D2/i", "bot 8/bob", [set("card", "whole", 43)]);
  keep();
  save(decideWhile(["frame"], asks("A3/j", "ann", undoRun(5), 3)));
  inRun("D3/k", "bot 8/bob", [set("card", "flag", false), create("late", { text: "new" })]);
  save(decide(asks("D4/l", "bot 8/bob", endRun(8))));
  save(
    decide(edit("B4/m", "bob", [setPoint("card", 1280, "frame"), setOrder("card", "b0", "frame")])),
  );
  save(decide(asks("C3/n", "bot for ann", startRun("again"))));
  inRun("C4/o", "bot 14/ann", [set("late", "text", "newer")]);
  keep();
  save(decide(edit("B5/p", "bob", [remove("late")])));

  return { entries, snapshots };
}
