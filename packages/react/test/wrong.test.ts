import { defineCanvas, defineNode, field, type NodeId } from "@sanguine.build/core/define";
import { createElement } from "react";
import { expect, test } from "vite-plus/test";

import {
  LiveCanvas,
  type NodeProps,
  useAgentRuns,
  useCanvas,
  useHold,
  useLeftOut,
  useNode,
  useNodes,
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

const wrong = [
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
  // @ts-expect-error the plan has no notes
  () => useCanvas(Plan).edit(Note.create({ text: "a" })),
  // @ts-expect-error a task has no text
  (): ReadonlyArray<{ text: string }> => useNodes(Task),
  // @ts-expect-error nobody knows if the node is there
  (id: NodeId<"task">): { title: string } => useNode(Task, id),
  // @ts-expect-error the id of a note
  (id: NodeId<"note">) => useNode(Task, id),
  // @ts-expect-error a run needs its canvas
  () => useAgentRuns(),
  // @ts-expect-error the answer of an undo comes later
  (): ReadonlyArray<{ status: string }> => useAgentRuns(Plan).map(({ undo }) => undo()),
  // @ts-expect-error the type itself, and not its name
  () => useLeftOut("task"),
  // @ts-expect-error a text is no id before a node had it
  () => useHold({ id: "one" }),
  // @ts-expect-error a run stops only itself
  () => useAgentRuns(Plan).map(({ stop }) => stop(2)),
  // @ts-expect-error unsaved work drops only itself
  () => useUnsaved().map(({ drop }) => drop("A/1")),
  // @ts-expect-error at first nobody knows who this is
  () => useYou().id,
];

test("wrong uses of the React package do not compile", () => {
  expect(wrong).toHaveLength(14);
});
