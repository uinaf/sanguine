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
| `useUnsaved`   | What was not saved and needs a person, with `drop` and `sendAgain`              |
| `useAgents`    | The agents that `startLocalServer` has for this canvas, and a way to start each |

- **The children come once everything that was saved is there.** So an empty list means an empty canvas, if `useLeftOut()` is 0.
- **Two `LiveCanvas` of the same canvas share one open canvas.** It closes when the last one leaves the page. Whoever shows it again goes on with the unsent work.
- **Define the canvas outside of a component.** With a new definition, `LiveCanvas` closes the canvas and opens it again.
- **A change renders only the nodes that changed.** `useNodes` renders its own component again when one of its nodes changed.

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
