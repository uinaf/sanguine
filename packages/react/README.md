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

| Name           | What it gives                                                                  |
| -------------- | ------------------------------------------------------------------------------ |
| `LiveCanvas`   | The nodes in their places. Its children can use the hooks                      |
| `useNodes`     | All nodes of one type                                                          |
| `useNode`      | One node, or null                                                              |
| `useLeftOut`   | How many saved nodes do not fit the definition, so `useNodes` has not got them |
| `useSaveState` | Whether everything is saved, and why not                                       |
| `useCanvas`    | The open canvas. It does not render again by itself                            |

- **The children come once everything that was saved is there.** So an empty list means an empty canvas, if `useLeftOut()` is 0.
- **Two `LiveCanvas` of the same canvas share one open canvas.** It closes when the last one leaves the page. Whoever shows it again goes on with the unsent work.
- **Define the canvas outside of a component.** With a new definition, `LiveCanvas` closes the canvas and opens it again.
- **A change renders only the nodes that changed.** `useNodes` renders its own component again when one of its nodes changed.
