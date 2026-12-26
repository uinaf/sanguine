# @sanguine.build/cloudflare

Runs canvases on Cloudflare. Each canvas is one Durable Object, with its room, its log and its agents.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)). **Nobody has run it on a real account yet.** It is tested in `workerd`, the server that Cloudflare publishes.

```ts
import { cloudflareServer } from "@sanguine.build/cloudflare";
import { Plan } from "./plan.ts";

const app = cloudflareServer<Env>({
  canvases: [Plan],
  person: async (request, env) => findPerson(request, env),
});

export const { Canvas } = app;
export default { fetch: app.fetch };
```

```jsonc
// wrangler.jsonc
{
  "name": "plan",
  "main": "worker.ts",
  "compatibility_date": "2026-12-01",
  "assets": { "directory": "dist" },
  "durable_objects": { "bindings": [{ "name": "CANVAS", "class_name": "Canvas" }] },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Canvas"] }],
}
```

- **The names `CANVAS` and `Canvas` are fixed,** and the class needs SQLite.
- **The compatibility date is 2026-08-04 or later.** From then on a Worker has `node:crypto`, with which the room computes the digest of each edit. An older date needs the flag `nodejs_compat`.
- **`person` says who sent a request.** It has no default, because everybody whom it gives an id can read and change every canvas. Its answer `{ id }` is the author of what this person changes. `null` refuses the request with 403.
- **A page has the paths of [the local server](../server/README.md#agents):** the canvas `plan` is at `/sanguine/canvas/plan`, and the agents are at `/sanguine/agents`. Give every request that begins with `/sanguine/` to `app.fetch`.
- **Only a page of the same address can open a canvas or start an agent.** The browser says in `Origin` where a page is from. The list of agents asks only `person`.
- **An agent works in the object of its canvas, and a restart ends it.** A deploy, a crash and too little memory all restart the object. What the agent saved stays, and its run stays open. Nothing starts it again by itself (S8). Undo the run, or start the agent again from the page. The new run does not know what the old one did, so let the agent look at the canvas first.
- **After a restart, an agent can wait up to 6 seconds** before its first edit is saved. That happens only when somebody dragged a card just before, because that person may still count on it (H5).
- **What goes wrong is in the logs of the Worker.**

## Limits today

**This host is not finished.** Use it only in tests. These parts are missing:

- **Nobody can be removed for good** (S2 and S3 of [the rules](../../docs/rules.md)). After a start, the object does not ask its log who was removed.
- **The canvas gets no snapshots** (P1, P2 and P7). Every start reads the whole log.
- **Nothing stops a canvas from growing too large.** 10 MiB are planned for an object of 128 MB ([#128](https://github.com/uinaf/sanguine/issues/128)).

And these limits hold:

- **Do not put it on the internet yet,** because of what is missing, and because nobody has tried it on a real account ([#72](https://github.com/uinaf/sanguine/issues/72)).
- **A canvas takes 200,000 changes or 32 MiB of them, and then new ones wait** ([P11](../../docs/rules.md)). They wait for a snapshot, and this host takes none yet ([#72](https://github.com/uinaf/sanguine/issues/72)). The logs of the Worker say it at half of the limit and at the limit. In `workerd` with 128 MB, a canvas of 1,000,000 small edits opened with one page and nobody at work. The page had all of it after 12 seconds. While the canvas opened, the memory was almost full, so this proves nothing for a busy one. That is why the limit is far lower.
- **For up to 5 seconds, an old object can still show its canvas.** For a moment, Cloudflare can run an old object beside a new one. The old one cannot save. It shows something only when a write has proved within the last 5 seconds that it is still the object (O3 and O6). Nobody has seen this on a real account yet.
- **320 connections for each canvas,** and a Node server takes 512. Beside the agents, the room holds at most 102 MiB, with two exceptions. One group of edits can make the core larger ([#128](https://github.com/uinaf/sanguine/issues/128)). And when thousands of pages leave while their last edits wait for an answer, the room keeps what they dragged until then.
- **Who drags more than 32 objects at once** shows only 32 of them moving to the others. The rest jump when they are dropped. A Node server shows 100.
- **20 agents at once on 10,000 small cards fit for a minute, and not for ten.** In `workerd` with 128 MB, beside 50 people and 200 viewers, the memory was used up after about six minutes of work. The object started again, all connections closed and the agents ended. No confirmed edit was lost. All agents of an object share one copy of the canvas, but each keeps a list of its own that grows with the cards that agents change ([#526](https://github.com/uinaf/sanguine/issues/526)). All together made about 30 edits a second, each of one card. Nothing limits the number of agents yet.
- **A canvas holds 1 GB until you say more.** On a paid plan, set `objectBytes: 10_000_000_000`, because the object cannot ask for its limit. Never set more than your plan gives: a full object starts again and again. A little before the limit, edits wait and the canvas can still be read. A Stop waits with them, and no edit of the agent is saved meanwhile. All are saved by themselves once there is space, or after a deploy with a larger number. The page of such an edit stays connected and says why. The logs of the Worker say once when a tenth is left, and again at the first save after each new start of the object. They say it once when saving stops, and once more when saving goes on. This is tested only in `workerd`, with a small limit.
- **An open page keeps its object awake,** and Cloudflare charges for that time. Objects that sleep come with [#73](https://github.com/uinaf/sanguine/issues/73).
- **`person` is asked once for each connection.** Whoever may not come in any more keeps the one that is open ([#47](https://github.com/uinaf/sanguine/issues/47)).
