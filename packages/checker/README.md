# @sanguine.build/checker

Compares a snapshot of a canvas with what the log gives ([P2](../../docs/rules.md)). A snapshot counts only after that.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)). No server starts it yet ([#41](https://github.com/uinaf/sanguine/issues/41)).

```ts
import { checkSnapshot } from "@sanguine.build/checker";
import { openThread } from "@sanguine.build/checker/thread";

const { outcome, damaged } = await checkSnapshot({
  journal,
  place: { canvas, history, fence },
  name,
  openCore: () => openThread(module),
  sleep,
  stopped: signal,
});
```

- **It never writes.** The owner of the canvas stores the verdict with `storeVerdict`. `src/check.ts` says what each outcome means.
- **It has a core of its own that has read the log itself.** Otherwise a mistake in the open core would confirm itself.
- **On Node, this core runs in a thread.** When it stops, takes too much memory or never answers, the server goes on and can end. [`src/budget.ts`](src/budget.ts) has the limits. The limit of the heap has one gap: a single object that needs all of it at once ends the whole process. The thread never makes one, because each input has 1 MiB at most. The journal stays in the thread of the server, because a pool of `pg` cannot go into another one.
- **It holds one page of the log or one part at a time.** Run one check at a time: each needs the memory of a second core.
- **After `failed`, tell the operator.** There is no verdict, the snapshot still waits, and the owner takes no other one.
