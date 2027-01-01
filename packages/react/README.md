# @sanguine.build/react

Shows a canvas in React and keeps it live.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

```tsx
import { LiveCanvas, type NodeProps, useNodes, useSaveState } from "@sanguine.build/react";
import { Plan, Task } from "./plan.ts";

const TaskCard = ({ node }: NodeProps<typeof Task>) => (
  <p>
    {node.title}, week {node.week}
  </p>
);

const Bar = () => (
  <header>
    {useNodes(Task).length} tasks, {useSaveState().state}
  </header>
);

const App = () => (
  <LiveCanvas canvas={Plan} views={{ task: TaskCard }}>
    <Bar />
  </LiveCanvas>
);
```

| Name           | What it gives                                                                   |
| -------------- | ------------------------------------------------------------------------------- |
| `LiveCanvas`   | The nodes in their places. Its children can use the hooks                       |
| `useNodes`     | All nodes of one type                                                           |
| `useNode`      | One node, or null                                                               |
| `useLeftOut`   | How many saved nodes do not fit the definition, so `useNodes` has not got them  |
| `useSaveState` | Whether everything is saved, and why not                                        |
| `useCanvas`    | The open canvas. It does not render again by itself                             |
| `useHold`      | Keeps agents away from a node while a person has it in the hand                 |
| `useUnsaved`   | What was not saved and needs a person, with `drop` and `sendAgain`              |
| `useAgents`    | The agents that `startLocalServer` has for this canvas, and a way to start each |
| `useAgentRuns` | Every run of an agent, newest first, with `stop` and `undo`                     |
| `useYou`       | Who this page is. Compare its `id` with `person` and `by.id` of a run           |

- **The children come once everything that was saved is there.** So an empty list means an empty canvas, if `useLeftOut()` is 0.
- **Two `LiveCanvas` of the same canvas share one open canvas.** It closes when the last one leaves the page. Whoever shows it again goes on with the unsent work that the device kept; work with `isOnDevice: false` is lost with the page.
- **`getPass` brings a signed pass** to a server that checks people. [The client](../client/README.md#people-who-sign-in) says what it has to do. Give a stable function; when the function changes, the canvas closes and opens again with the new one.
- **Define the canvas outside of a component.** With a new definition, `LiveCanvas` closes the canvas and opens it again.
- **A change renders only the nodes that changed.** `useNodes` renders its own component again when one of its nodes changed.

## A whole drawing editor

```tsx
import { Editor, Place } from "@sanguine.build/react/editor";

const Board = () => (
  <div style={{ height: "100vh" }}>
    <Editor room={{ id: "drawing", presence: "/presence" }}>
      <Place x={40} y={-20}>
        <p>A card of your app</p>
      </Place>
    </Editor>
  </div>
);
```

- **Without `room` it needs no server,** and has undo and redo. The drawing is gone with the page, unless your app keeps what `onMarksChange` gives and brings it back as `defaultMarks`.
- **With `room` it draws together with others.** The server needs the canvas `Drawing` from `@sanguine.build/client/drawing`. `url`, `presence` and `getPass` say where the room is and who may enter. With a `url`, give an `id` too. The `id` separates device records and leaves the server address unchanged. `nameOf` gives the name beside the cursor of each writer. There is no undo in a room yet.
- **A person can move, erase or duplicate several marks at once.** Ctrl+D or Command+D duplicates. Without a room this is one step to undo. In a room it is one edit: all of it is saved, or nothing.
- **Wait for device writes before changing rooms or replacing `getPass`.** Either change closes the current drawing. A stroke in progress is cancelled, and work held only in this page can be lost, including moves or erases waiting for a new stroke to reach the device.
- **An editor can leave the page and come back while its drawing still opens,** also with a new `key`. The new one waits until the old opening has ended, and then opens with its own `getPass`. Two editors of the same `id` on one page at the same time do not work: the second one does not open.
- **In a room it says what is saved,** and why something is not. Work that was refused, or that a closed page never sent, stays on a list until the person sends it again or drops it. Nothing on the list goes out by itself.
- **A change of the room, its addresses or `getPass` gives up a stroke that is under way,** so it can never land in the next room.
- **The editor does not save what stands in a `<Place>`.** Your app keeps it, and shares it when it has to. `useEditor().toCanvas` turns the place of a pointer into `x` and `y`. A person can touch it only with the tool `select`; with every other tool they draw over it.
- **Choose what is in the bars** with `tools`, `defaultTool` and `controls`.
- **Change the look** with a `className` that sets `--sanguine-background`, `--sanguine-grid`, `--sanguine-panel`, `--sanguine-line`, `--sanguine-text`, `--sanguine-active`, `--sanguine-active-text`, `--sanguine-white-ink`, `--sanguine-red-ink` or `--sanguine-font`.

## A canvas of cards in a room

```tsx
import { type NodeProps } from "@sanguine.build/react";
import { Editor } from "@sanguine.build/react/editor";
import { Board, Card } from "./board.ts";

const CardView = ({ node }: NodeProps<typeof Card>) => <p>{node.title}</p>;

const App = () => (
  <div style={{ height: "100vh" }}>
    <Editor canvas={Board} views={{ card: CardView }} room={{ id: "plan" }} label="Board" />
  </div>
);
```

- **`canvas` is a canvas from `defineCanvas` with nodes that have `move` and `remove`,** such as cards. Add `Stroke` from `@sanguine.build/client/drawing` to let people draw; strokes are nodes on the same canvas. `views` gives one component for each node type except `Stroke`, which the editor draws as ink; `EditorViews<typeof Board>` names a missing view. A canvas editor needs a `room`.
- **The editor opens the canvas itself;** `room.id` only separates device records (default `canvas.name`), while `room.url` changes the address. The hooks above work in its `children`, `controls` and card views. `children` move and zoom with the canvas. For a fixed panel beside it, render the panel there with `createPortal` from `react-dom`, as [the board](../../examples/board/page.tsx) does.
- **Both editors open with (0, 0) in the middle;** when at least 700 pixels wide, the first view shows about x -500 to 500 and y -300 to 300, so put new cards near it.
- **One drag or delete is one edit,** also when it moves or removes cards and strokes together.
- **Nodes inside a dragged node go with it,** such as the guests at a table, and the app needs no drag code for that. [Nodes that move together](../client/README.md#nodes-that-move-together) shows how to put one node inside another.
- **A press on a field, link, button, select or label inside a card does not start a drag;** leave part of the card free, or the person cannot drag it.
- **The editor hears a press before React does,** so `stopPropagation()` in a React `onPointerDown` handler does not keep it from dragging; later pointer events of that drag do not reach the card.
- **Dragging takes a hold on up to 100 selected nodes, cards first,** until the drop is decided, so agents wait. A larger selection holds its cards and then as many strokes as fit.
- **`size` on `defineNode` is the default width and height of a new node** (unless `create` sets them), saved with the node; the editor uses those values for the card's box and marquee, so give the card CSS the same size.
- **`label` on `defineNode` names a card for screen readers** with the value of that field. The `label` on `Editor` names the drawing.
- **Not working yet:** other people see a card move only when the drop is saved, not while it is dragged.

## While a person types or drags

```tsx
import { type NodeProps, useCanvas, useHold } from "@sanguine.build/react";
import { useRef, useState } from "react";
import { Plan, Task } from "./plan.ts";

const Title = ({ node }: NodeProps<typeof Task>) => {
  const plan = useCanvas(Plan);
  const { take, letGo } = useHold(node);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const version = useRef(0);

  const leave = () => {
    if (draft === node.title) setProblem(null);
    if (draft !== null && draft !== node.title && problem === null) {
      const submitted = version.current;
      const restore = (message: string) => {
        if (version.current === submitted) {
          setDraft(draft);
          setProblem(message);
        }
      };
      plan.edit(Task.update(node, { title: draft })).then(
        (answer) => {
          if (answer.status !== "saved" && answer.id === null) {
            restore(`${answer.message} ${answer.next}`);
          }
        },
        (error) => {
          restore("Check the canvas before trying again.");
          reportError(error);
        },
      );
    }

    if (problem === null || draft === node.title) setDraft(null);
    letGo();
  };

  return (
    <>
      <input
        aria-label={`Title of ${node.title}`}
        value={draft ?? node.title}
        onFocus={take}
        onChange={({ target }) => {
          version.current += 1;
          setProblem(null);
          setDraft(target.value);
        }}
        onBlur={leave}
      />
      {problem !== null && draft !== node.title && (
        <p role="alert">{problem} Edit the title to try again.</p>
      )}
    </>
  );
};
```

- **Keep a draft while the person types.** `value={draft ?? node.title}` keeps what they typed when the node changes meanwhile.
- **Send nothing when the value on blur did not change.** An unchanged blur must not make an edit, or hold the card for nothing.
- **Call `letGo` after the last edit,** without waiting for its answer. The node shows the change at once, also without a network, where the answer can take hours. Agents wait until that edit is decided. It also lets go when the component leaves the page.
- **Use one `useHold` for each way to hold a node,** for example one for typing and one for dragging. The first `letGo` ends the hold of its own `useHold`, whoever called `take`.
- **A person never waits.** `isGranted` only says that agents are refused now, so do not disable anything with it.
- **`Editor` with a `room` shares live pointer drags of up to 32 marks (W9).** A larger selection moves for others on drop. Dragging a card takes a hold on the selected nodes, cards first, up to 100, until the drop is decided, so agents wait; other people see the card move on drop.

## What was not saved

```tsx
import { useUnsaved } from "@sanguine.build/react";

const Unsaved = () =>
  useUnsaved().map(({ id, work, message, next, canSendAgain, drop, sendAgain }) => (
    <p key={id} role="alert">
      <code>{JSON.stringify(work)}</code> {message} {next}
      {canSendAgain && <button onClick={() => void sendAgain()}>Send again</button>}
      <button onClick={() => void drop()}>Drop it</button>
    </p>
  ));
```

- **Show this list in every app.** It has the changes that the server refused, and what a closed tab could not send. A refused or undecided change stays until its entry comes, or the person calls `drop` or `sendAgain`. Work with `isOnDevice: true` is there after a reload; work with `isOnDevice: false` is lost with the page.
- **Check the answer to each edit.** When `id` is `null`, the list has no copy. Keep the input and show `message` and `next`. A large edit can fail to fit even when `useSaveState().why` does not say `too_many_unsaved`.

## Starting an agent

```tsx
import { useAgents } from "@sanguine.build/react";
import { useState } from "react";

const Agents = () => {
  const [problem, setProblem] = useState<string | null>(null);
  const agents = useAgents();

  return (
    <>
      <div aria-live="polite">
        {agents
          .filter(({ isWorking }) => isWorking)
          .map(({ name }) => (
            <p key={name}>{name} is at work. You can edit too.</p>
          ))}
      </div>
      {agents.map(({ name, task, canStart, start }) => (
        <button
          key={name}
          type="button"
          aria-disabled={!canStart}
          onClick={() => {
            if (canStart) {
              start().then(setProblem, reportError);
            }
          }}
        >
          {task}
        </button>
      ))}
      {problem !== null && <p role="alert">{problem}</p>}
    </>
  );
};
```

- **Keep the button in place when it starts.** A `disabled` button loses focus as soon as `canStart` turns false; use `aria-disabled` and ignore clicks while `canStart` is false. Put the words that it is at work outside the button.
- **`start` gives null when the agent has begun,** and otherwise a sentence for the person. It never throws.
- **`canStart` is false while a change of this page is not saved,** because the agent would not see it. It is also false without a connection, on a page that is too old, and while that agent works.
- **Every open page learns that an agent works or has ended,** also when another page started it. It asks the server each second while an agent works. When none works, it asks when it opens, when a person comes back to it, when the connection comes back, and a second after somebody else changed the canvas. So an agent that has changed nothing yet can look idle in another page. If a person starts it there, `start` says that it works already.
- **It works only with the agents of `startLocalServer`,** on the server that the page came from. `useAgents` asks `/sanguine/agents`, which lists the agents of all canvases, and keeps only those of this canvas.
- **Discovery assumes one origin.** The request is relative to the page's origin, with no separate API address or CORS. A page on another origin cannot discover or start these agents.

## Stopping and undoing the work of an agent

```tsx
import { type AgentRun, useAgentRuns } from "@sanguine.build/react";
import { useState } from "react";
import { Plan } from "./plan.ts";

type TaskRun = AgentRun<typeof Plan>;

const Runs = () => {
  const [problem, setProblem] = useState<string | null>(null);

  const click = (act: TaskRun["stop"]) => {
    act().then((answer) => {
      const isListed = answer.status === "saved" || answer.id !== null;

      setProblem(isListed ? null : `${answer.message} ${answer.next}`);
    }, reportError);
  };

  return (
    <>
      {useAgentRuns(Plan).map(
        ({ number, agent, name, state, canStop, canUndo, whyNoUndo, stop, undo }) => (
          <p key={number}>
            {agent}: {name}
            <button type="button" aria-disabled={!canStop} onClick={() => canStop && click(stop)}>
              Stop run {number}
            </button>
            <button type="button" aria-disabled={!canUndo} onClick={() => canUndo && click(undo)}>
              Undo run {number}
            </button>
            {whyNoUndo && `${whyNoUndo.message} ${whyNoUndo.next}`}
            {state.case === "undone" && `${state.kept.length} later changes stay`}
          </p>
        ),
      )}
      {problem !== null && <p role="alert">{problem}</p>}
    </>
  );
};
```

- **An undo is final.** Nobody can take it back, so tell people before they click.
- **An undo puts back everything the run changed, and keeps what somebody else changed later.** Show `message` and `next` from the answer or from `useUnsaved`. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items; an edit that would make a run full is refused with `run_full`, so every saved run can be undone.
- **Keep focus on the run.** Another tab can end it while a button has focus. Keep the button in place and check `canStop` or `canUndo` in the click handler.
- **`whyNoUndo` says why an undo has to wait,** for example until the changes of a closed tab are saved. It is `null` when the run can be undone, when there is nothing to undo, and while a stop or an undo of it waits already. It is also `null` for the moment after a page loads while it looks for what closed tabs left.
- **It never takes back what somebody changed later.** `state.kept` says what stayed: the node, the field, its value and who wrote it. Of a node that somebody removed, `gone` has the last state, missing when it does not fit the definition.
- **When `why` is `"held"`, the field stays even after the hold ends.** Tell the person they can change it by hand. `by` identifies the run that wrote the field. The log does not say who held it.
- **`waiting` is `stop` or `undo` after a click,** until the canvas has it. Without a connection that can take hours. It stays after a reload when the device kept the work; work with `isOnDevice: false` is lost with the page.
- **A click that did not work comes to `useUnsaved`,** with `work.kind` `stop` or `undo`, unless `id` is null in the answer. `id` is null when nothing reached the list, for example before the canvas loaded, for a run that this page does not know, or while an undo has to wait. Show its `message` and `next` yourself then. A listed entry stays until its entry comes or the person drops it or sends it again, and is lost with the page only with `isOnDevice: false`.
