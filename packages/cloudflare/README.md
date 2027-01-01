# @sanguine.build/cloudflare

Runs canvases on Cloudflare. Each canvas is one Durable Object, with its room, its log and its agents.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)). **This version has not been run on a real account.** An early version was tried once on a real account; where a number comes from that trial, the text labels it as the early version. The current code is tested only in `workerd`, the server that Cloudflare publishes.

```ts
import { cloudflareServer } from "@sanguine.build/cloudflare";
import { Plan } from "./plan.ts";

const app = cloudflareServer<Env>({
  canvases: [Plan],
  person: async (request, env) => findPerson(request, env),
});

export const { Canvas } = app;
export { Checker } from "@sanguine.build/cloudflare/checker";
export default { fetch: app.fetch };
```

```jsonc
// wrangler.jsonc
{
  "name": "plan",
  "main": "worker.ts",
  "compatibility_date": "2026-12-01",
  "assets": { "directory": "dist" },
  "durable_objects": {
    "bindings": [
      { "name": "CANVAS", "class_name": "Canvas" },
      { "name": "CHECKER", "class_name": "Checker" },
    ],
  },
  "migrations": [
    { "tag": "v1", "new_sqlite_classes": ["Canvas"] },
    { "tag": "v2", "new_sqlite_classes": ["Checker"] },
  ],
}
```

- **The names `CANVAS`, `CHECKER`, `Canvas` and `Checker` are fixed,** and the classes need SQLite. Each class has a migration of its own, because Cloudflare applies a tag only once: a Worker that has `v1` from before `Checker` gets it with `v2`.
- **The object keeps snapshots of its canvas,** so once one is checked, a start reads only the log after it. An object of the class `Checker` checks each one before it counts (P2). It gets the log and the snapshot from the canvas, stores nothing and cannot ask for more. When a check ends without an answer, the logs say so once. Below the [log limit](#limits-today), the pause is a minute, then 10 minutes, then a day. The first eligible edit after the pause starts another check.
- **The compatibility date is 2026-08-04 or later.** From then on a Worker has `node:crypto`, with which the room computes the digest of each edit. An older date needs the flag `nodejs_compat`.
- **`person` says who sent a request.** It has no default, because everybody whom it gives an id can read and change every canvas. Its answer `{ id }` is the author of what this person changes. `null` refuses the request with 403.
- **A page has the paths of [the local server](../server/README.md#agents):** the canvas `plan` is at `/sanguine/canvas/plan`, and the agents are at `/sanguine/agents`. Give every request that begins with `/sanguine/` to `app.fetch`.
- **Only a page of the same address can open a canvas or start an agent.** The browser says in `Origin` where a page is from. The list of agents asks only `person`. Agent discovery fetches `/sanguine/agents` on the page's own origin, so the page and the Worker must share an origin.
- **An agent works in the object of its canvas, and a restart ends it.** A deploy, a crash and too little memory all restart the object. What the agent saved stays, and its run stays open. Nothing starts it again by itself (S8). Undo the run, or start the agent again from the page. The new run does not know what the old one did, so let the agent look at the canvas first.
- **After a restart, an agent can wait up to 6 seconds** before its first edit is saved. That happens only when somebody dragged a card just before, because that person may still count on it (H5).
- **What goes wrong is in the logs of the Worker.**

## Passes

Instead of `person`, a server can take `secrets`. Then each page brings a [signed pass](../access/README.md), and the object of the canvas checks it for every operation.

```ts
const app = cloudflareServer<Env>({
  canvases: [Plan],
  secrets: (env) => [env.PASS_SECRET],
});

const pass = await signPass({
  secrets: [env.PASS_SECRET],
  canvas: "plan",
  person: { id: "ada", name: "Ada" },
  can: ["view", "edit"],
  ...(await app.reached(env, "plan")),
});

const answer = await app.endAccess(env, "plan", {
  ...{ personId: "ada", by: "owner", endsRuns: true },
  requestId: crypto.getRandomValues(new Uint8Array(16)),
});
```

- **To remove somebody,** stop signing passes for them first and store the request id. Then call `endAccess` until it answers `stored`, each time with the same request. Before that, nothing is certain. After every start of the object, it can take 6 seconds.
- **To hide objects from everybody,** call `hide(env, "plan", ids)` with the ids of all objects that are hidden from now on. From then on, every page and everybody who comes later gets their fields blank: empty texts, 0 and `false`. An object that is not valid that way is not in the lists of a page at all. Their type, place, writer and times still go out. All connections start again.
- **Who already has an object on the screen keeps it** until an edit changes it. So save an edit that empties its fields too. Call `hide` first, or the old content still goes to people who come in between.
- **Hiding deletes nothing.** The storage and its backups keep the content, and `hide` without the id shows it again.
- **To delete the content for good,** delete the objects with an edit, then call `erase(env, "plan", ids)`. It takes what was in them out of every saved entry and deletes all snapshots. All connections start again, and the next opening reads the whole log. If it throws, call it again with the same ids. It changes nothing when an object is still on the canvas, or when the whole log has more than 200,000 entries or 32 MiB, because the canvas could not open again. There is no way back.
- **What `erase` does not reach:** a copy of the object under another id, pages that still have it on the screen, and your own storage. Cloudflare can [restore an object to any point in the past 30 days](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api). Traces can also stay in unused space of the database file until something else takes that space.
- **`reached`, `endAccess`, `hide` and `erase` check nobody.** Call them only from your own backend, and never straight from a request of a page.
- **No agents yet.** A server with `secrets` refuses to start with `agents`, and it turns away a pass that names an agent. A stopped agent could still start again with an old pass ([#47](https://github.com/uinaf/sanguine/issues/47)).

## Run Checker in a separate Worker

The example above runs both classes in one Worker. They can share memory. If a check exhausts that memory, the canvas can restart too. To give checks a separate memory budget, use a second Worker in the same account. This uses **two isolates** in local `workerd`. It does not show that the workload fits in one, and several checks can still share an isolate.

Use the same core version in both Workers. Set up `plan-checker` first. It needs no route, assets or binding to the canvas.

```ts
// checker.ts
export { Checker } from "@sanguine.build/cloudflare/checker";
```

```jsonc
// wrangler.checker.jsonc
{
  "name": "plan-checker",
  "main": "checker.ts",
  "compatibility_date": "2026-12-01",
  "workers_dev": false,
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Checker"] }],
}
```

In `plan`, keep `CANVAS` as it is. Replace the `CHECKER` binding with this one:

```json
{ "name": "CHECKER", "class_name": "Checker", "script_name": "plan-checker" }
```

- **Fresh install:** In `plan`, export only `Canvas` and the default request handler. Use only the `v1` migration for `Canvas`. The new Worker's `v1` belongs to `plan-checker` alone.
- **Already at `v2`:** In `plan`, keep both migrations and the `Checker` export. Change only the binding. The old class can stay unused. To switch back, remove `script_name` from the binding.

The canvas still reads its log and snapshot parts and records the verdict ([P2](../../docs/rules.md)). If the core versions differ, Checker answers 409. In that case, or if the check stops without a verdict, the snapshot stays `stored`. While new edits wait at the [log limit](#limits-today), the pause after a failure is at most one minute. A restart keeps the original deadline. The canvas can still wait for a busy checker or for storage.

## Which cores share memory?

The [inventory test](test/inventory.test.ts) opens one canvas and starts 20 agents on the same history. They all stay until a snapshot passes its check. The test counts distinct WebAssembly memories in each Worker as they open.

| During the check in local `workerd` | Canvas Worker            | Separate Checker Worker |
| ----------------------------------- | ------------------------ | ----------------------- |
| Default                             | 3: room, agents, checker | None                    |
| External `CHECKER` binding          | 2: room, agents          | 1: checker              |

These are peak counts for this check. A page runs its own core outside the Worker.

- The [room](src/canvas.ts) keeps its core while the canvas stays open. If a snapshot fails to load, the room can [open another core](../room/src/opening.ts) during the same startup.
- The [agents](../client/src/shared.ts) share a core for one definition and history. A late arrival can use it while one agent remains. After the last one leaves, the next run opens a new core. Old and new histories can overlap, and a failed preview can leave an agent with a private copy.
- The [checker](src/checker.ts) opens a core for a matching request and drops its reference when the socket closes or fails. Other canvases can check at the same time.

Memory can remain until garbage collection. The room and checker [check their core sizes after each step](../core/src/core.ts). The agents' core has no such limit.

The count says nothing about peak bytes. For example, undo can grow the room core. The [room](../room/src/room.ts) then holds the encoded entries while it waits for the journal. The agents' core can still be live throughout that wait. Adding peaks from separate runs cannot tell you how much memory the Worker used at once.

The [one-Worker](https://github.com/uinaf/sanguine/issues/580#issuecomment-8090105454) and [two-Worker](https://github.com/uinaf/sanguine/issues/580#issuecomment-8090332915) trials sampled core memory, JavaScript heap and backing storage together. They can miss short peaks and leave native overhead unmeasured.

## Limits today

**This host is not finished.** Use it only in tests. These parts are missing:

- **With `person`, nobody can be removed for good.** That needs [passes](#passes), and those do not work with agents yet.
- **Nothing stops a canvas from growing too large.** 10 MiB are planned for an object of 128 MB ([#128](https://github.com/uinaf/sanguine/issues/128)).

And these limits hold:

- **Several canvases can share 128 MB.** Cloudflare says that [objects of one class may run in the same isolate](https://developers.cloudflare.com/durable-objects/platform/pricing/). In our trial of an early version on a real account, 20 open canvases shared none, and of 150 up to 4 were together. Five full ones of 10 MB in one isolate restarted at the same moment, and no saved edit was lost. Those numbers belong to the early version; the numbers here count for one busy canvas alone, and this version has not been tried ([#75](https://github.com/uinaf/sanguine/issues/75)). A checker without enough memory could restart its canvas too, once for each try.
- **Do not put it on the internet yet,** because of what is missing, and because this version has not been tried on a real account ([#72](https://github.com/uinaf/sanguine/issues/72)).
- **New edits wait when the log reaches 200,000 entries or 32 MiB since the newest checked snapshot** ([P11](../../docs/rules.md)). Stop and undo can take the log past either threshold. The first waiting edit requests a snapshot. While edits wait, the pause after a failure is at most one minute. Pages show the wait. The Worker logs a warning halfway to either threshold and again at the threshold. In `workerd` with 128 MB, a canvas of 1,000,000 small edits without a snapshot opened with one page and nobody at work. The page had all of it after 12 seconds, and the memory was almost full. A page still reads the whole log, also when the object started from a snapshot ([#41](https://github.com/uinaf/sanguine/issues/41)).
- **For up to 5 seconds, an old object can still show its canvas.** For a moment, Cloudflare can run an old object beside a new one. The old one cannot save. It shows something only when a write has proved within the last 5 seconds that it is still the object (O3 and O6). The early trial did not show this; the current version has not been tried on a real account.
- **320 connections for each canvas,** and a Node server takes 512. The [room subtotal](../room/test/small-host.test.ts) counts one core and estimates for queues and caches. It allows for two journal pages at once: the newest page in the cache and the next read. Each can end with a whole 4 MiB entry. The remaining 12 MiB of 128 MB must also cover JavaScript, other buffers, the agents' shared core and any checker in the same isolate. The agent core alone can exceed that remainder ([#580](https://github.com/uinaf/sanguine/issues/580)). The room checks its core size after each step, so one group of edits can take it over the limit ([#128](https://github.com/uinaf/sanguine/issues/128)). When thousands of pages leave while their last edits wait for an answer, the room keeps what they dragged until then.
- **Both hosts send at most 32 small messages of one drag round to each reader.** Larger places count for more, and many readers share the 896 KiB limit. A Node server tracks up to 100 dragged objects of one sender at once, and this host 32. The shared drawing editor shows a drag of up to 32 marks live. For larger selections, others see the whole move on drop (W9 in [the rules](../../docs/rules.md#11-what-is-on-its-way-to-a-reader)).
- **20 agents at once on 10,000 small cards fit for a minute, and not for ten.** In `workerd` with 128 MB, beside 50 people and 200 viewers, the memory was used up after about six minutes of work. The object started again, all connections closed and the agents ended. No confirmed edit was lost. All agents of an object share one copy of the canvas, but each keeps a list of its own that grows with the cards that agents change ([#526](https://github.com/uinaf/sanguine/issues/526)). All together made about 30 edits a second, each of one card. Nothing limits the number of agents yet.
- **A canvas holds 1 GB until you say more.** On a paid plan, set `objectBytes: 10_000_000_000`, because the object cannot ask for its limit. Never set more than your plan gives: a full object starts again and again. A little before the limit, edits wait and the canvas can still be read. A Stop waits with them, and no edit of the agent is saved meanwhile. All are saved by themselves once there is space, or after a deploy with a larger number. The page of such an edit stays connected and says why. The logs of the Worker say once when a tenth is left, and again at the first save after each new start of the object. They say it once when saving stops, and once more when saving goes on. This is tested only in `workerd`, with a small limit.
- **An open page keeps its object awake,** and Cloudflare charges for that time. Objects that sleep come with [#73](https://github.com/uinaf/sanguine/issues/73).
- **`person` is asked once for each connection.** Whoever may not come in any more keeps the one that is open ([#47](https://github.com/uinaf/sanguine/issues/47)).
