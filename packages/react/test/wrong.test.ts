import { defineCanvas, defineNode, field, type NodeId } from "@sanguine.build/core/define";
import { createElement } from "react";
import { expect, test } from "vite-plus/test";

import {
  LiveCanvas,
  type NodeProps,
  useAgentRuns,
  useAgents,
  useCanvas,
  useHold,
  useLeftOut,
  useNode,
  useNodes,
  useSaveState,
  useUnsaved,
  useYou,
} from "../src/react.ts";

const size = { width: 1, height: 1 };
const Task = defineNode("task", { fields: { title: field.string() }, size });
const Note = defineNode("note", { fields: { text: field.string() }, size });
const Plan = defineCanvas("plan", { nodes: [Task] });

const TaskCard = ({ node }: NodeProps<typeof Task>) => node.title;
const NoteCard = ({ node }: NodeProps<typeof Note>) => node.text;

const canvas = Plan;

const all = await import("../src/react.ts");

type Hook = Extract<keyof typeof all, `use${string}`>;

type Row = readonly [unknown, ...ReadonlyArray<unknown>];

const wrong = {
  LiveCanvas: [
    // @ts-expect-error each type of node needs its component
    () => createElement(LiveCanvas<typeof Plan>, { canvas, views: {} }),
    // @ts-expect-error a card for notes
    () => createElement(LiveCanvas<typeof Plan>, { canvas, views: { task: NoteCard } }),
    () =>
      createElement(LiveCanvas<typeof Plan>, {
        ...{ canvas, views: { task: TaskCard } },
        // @ts-expect-error a pass as a text runs out, so it is a function
        getPass: "abc",
      }),
  ],
  useCanvas: [
    // @ts-expect-error the plan has no notes
    () => useCanvas(Plan).edit(Note.create({ text: "a" })),
  ],
  useNodes: [
    // @ts-expect-error a task has no text
    (): ReadonlyArray<{ text: string }> => useNodes(Task),
  ],
  useNode: [
    // @ts-expect-error nobody knows if the node is there
    (id: NodeId<"task">): { title: string } => useNode(Task, id),
    // @ts-expect-error the id of a note
    (id: NodeId<"note">) => useNode(Task, id),
  ],
  useLeftOut: [
    // @ts-expect-error the type itself, and not its name
    () => useLeftOut("task"),
  ],
  useSaveState: [
    // @ts-expect-error there is no such state
    () => useSaveState().state === "lost",
  ],
  useHold: [
    // @ts-expect-error a text is no id before a node had it
    () => useHold({ id: "one" }),
  ],
  useAgents: [
    // @ts-expect-error an agent starts only itself
    () => useAgents().map(({ start }) => start("Planner")),
  ],
  useAgentRuns: [
    // @ts-expect-error a run needs its canvas
    () => useAgentRuns(),
    // @ts-expect-error the answer of an undo comes later
    (): ReadonlyArray<{ status: string }> => useAgentRuns(Plan).map(({ undo }) => undo()),
    // @ts-expect-error a run stops only itself
    () => useAgentRuns(Plan).map(({ stop }) => stop(2)),
  ],
  useUnsaved: [
    // @ts-expect-error unsaved work drops only itself
    () => useUnsaved().map(({ drop }) => drop("A/1")),
  ],
  useYou: [
    // @ts-expect-error at first nobody knows who this is
    () => useYou().id,
  ],
} satisfies Record<Hook | "LiveCanvas", Row>;

test("wrong uses of the React package do not compile", () => {
  expect(Object.keys(wrong).toSorted()).toEqual(Object.keys(all).toSorted());
});
