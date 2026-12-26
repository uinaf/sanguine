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
- **Two `LiveCanvas` of the same canvas share one open canvas.** It closes when the last one leaves the page. Whoever shows it again goes on with the unsent work.
- **`getPass` brings a signed pass** to a server that checks people. [The client](../client/README.md#people-who-sign-in) says what it has to do. The canvas keeps the function that it opened with.
- **Define the canvas outside of a component.** With a new definition, `LiveCanvas` closes the canvas and opens it again.
- **A change renders only the nodes that changed.** `useNodes` renders its own component again when one of its nodes changed.

## While a person types or drags

```tsx
const Title = ({ node }: NodeProps<typeof Task>) => {
  const plan = useCanvas(Plan);
  const { take, letGo } = useHold(node);

  return (
    <input
      defaultValue={node.title}
      onFocus={take}
      onBlur={({ target }) => {
        plan.edit(Task.update(node, { title: target.value })).catch(reportError);
        letGo();
      }}
    />
  );
};
```

- **Call `letGo` after the last edit,** without waiting for its answer. Agents wait until that edit is decided. It also lets go when the component leaves the page.
- **Use one `useHold` for each way to hold a node,** for example one for typing and one for dragging. The first `letGo` ends the hold of its own `useHold`, whoever called `take`.
- **A person never waits.** `isGranted` only says that agents are refused now, so do not disable anything with it.

## What was not saved

```tsx
const Unsaved = () =>
  useUnsaved().map(({ id, message, next, canSendAgain, drop, sendAgain }) => (
    <p key={id} role="alert">
      {message} {next}
      {canSendAgain && <button onClick={() => void sendAgain()}>Send again</button>}
      <button onClick={() => void drop()}>Drop it</button>
    </p>
  ));
```

- **Show this list in every app.** It has the changes that the server refused, and what a closed tab could not send. Nothing leaves it by itself, and it is there after a reload too.
- **Then a click needs no code for a refusal.** Call `edit` and go on. If it is not saved, it comes to this list. Only when the list is full does it not, and then `useSaveState().why` is `too_many_unsaved`.

## Starting an agent

```tsx
const Agents = () => {
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <>
      {useAgents().map(({ name, task, isWorking, canStart, start }) => (
        <button key={name} disabled={!canStart} onClick={async () => setProblem(await start())}>
          {isWorking ? `${name} is at work` : task}
        </button>
      ))}
      {problem}
    </>
  );
};
```

- **`start` gives null when the agent has begun,** and otherwise a sentence for the person. It never throws.
- **`canStart` is false while a change of this page is not saved,** because the agent would not see it. It is also false without a connection, on a page that is too old, and while that agent works.
- **Every open page learns that an agent works or has ended,** also when another page started it. It asks the server each second while an agent works. When none works, it asks when it opens, when a person comes back to it, when the connection comes back, and a second after somebody else changed the canvas. So an agent that has changed nothing yet can look idle in another page. If a person starts it there, `start` says that it works already.
- **It works only with the agents of `startLocalServer`,** on the server that the page came from.

## Stopping and undoing the work of an agent

```tsx
const Runs = () =>
  useAgentRuns(Plan).map(
    ({ number, agent, name, state, canStop, canUndo, whyNoUndo, stop, undo }) => (
      <p key={number}>
        {agent}: {name}
        <button disabled={!canStop} onClick={() => void stop()}>
          Stop
        </button>
        <button disabled={!canUndo} onClick={() => void undo()}>
          Undo
        </button>
        {whyNoUndo && `${whyNoUndo.message} ${whyNoUndo.next}`}
        {state.case === "undone" && `${state.kept.length} skipped`}
      </p>
    ),
  );
```

- **An undo is final.** Nobody can take it back, so tell people before they click.
- **`whyNoUndo` says why an undo has to wait,** for example until the changes of a closed tab are saved. It is `null` when the run can be undone, and when there is nothing to undo.
- **It never takes back what somebody changed later.** `state.kept` says which nodes, fields, places and points stayed and why. `gone` has the last fields of a removed node. `state.elsewhere` lists nodes that came back under a different parent.
- **`waiting` is `stop` or `undo` after a click,** until the canvas has it. Without a connection that can take hours, and it is still there after a reload.
- **A click that did not work comes to `useUnsaved`,** with `work.kind` `stop` or `undo`. If `id` is null in the answer, it is not on that list, so show its `message` and `next` yourself.
