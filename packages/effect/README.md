# @sanguine.build/effect

The canvas for apps that already use [Effect](https://effect.website) 4. A thin layer: saving, reconnecting and the list of unsaved work are the ones of `@sanguine.build/client`.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

```ts
import {
  defineAgent,
  defineCanvas,
  defineNode,
  mustSave,
  openCanvas,
} from "@sanguine.build/effect";
import { Effect, Option, Schema, Stream } from "effect";

const Task = defineNode("task", {
  fields: { title: Schema.String, week: Schema.Int },
  label: "title",
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });

const page = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);

  yield* plan.loaded;
  yield* plan.edit(Task.create({ title: "Ship", week: 10 })).pipe(mustSave);
  yield* plan
    .watch((now) => now.list(Task))
    .pipe(Stream.runForEach((tasks) => Effect.log(tasks.length)));
}).pipe(Effect.scoped);

const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(function* (plan) {
    for (const { id } of yield* plan.list(Task)) {
      const task = yield* Effect.option(plan.get(Task, id));

      if (Option.isSome(task)) {
        yield* plan.edit(Task.update(task.value, { week: task.value.week + 1 }));
      }
    }
  }),
});
```

The agent reads each task again before its edit, because a person edits too. A task that is gone is then normal and no failure, so `Effect.option` fits.

## On your own computer

`/server` runs canvases in one process, as [`startLocalServer`](https://github.com/uinaf/sanguine/blob/main/packages/server/README.md) does. It takes the same options, and agents of this package:

```ts
import { LocalServer, runMain } from "@sanguine.build/effect/server";

runMain(LocalServer.launch({ canvases: [Plan], agents: [planner] }));
```

- **`storage` saves in another place than a file,** as [there](https://github.com/uinaf/sanguine/blob/main/packages/server/README.md): `storage: postgres(pool)`.
- **`launch` asks for the services of its agents** in its type. Give them with `Effect.provide`.
- **`LocalServer.layer` is the same server as a part of your program.** It ends with its scope, and has its address as `url` and the one of each person in `people`. It prints nothing, and `launch` prints where the canvases are.
- **What the agents do, and what goes wrong later,** goes to the log of Effect.
- **A Stop or an undo on the page interrupts the agent,** as Ctrl+C does. A cleanup must not edit: the server refuses every edit after that.
- **`ServerProblem` is what a person can put right,** such as a port that is taken. Its `message` says how. Any other failure at the start is a defect.
- **`runMain` ends with Ctrl+C and the code 0.** Before that, the agents are interrupted and the server closes. A `ServerProblem` is printed as one sentence, with the code 1. The runner of `@effect/platform-node` fits too, with its own codes and log lines.

## On Cloudflare

`/cloudflare` runs each canvas in a Durable Object, as [`cloudflareServer` of `@sanguine.build/cloudflare`](https://github.com/uinaf/sanguine/blob/main/packages/cloudflare/README.md) does. It has the same name, the same settings of the Worker and the same limits. **Read the limits first: that host is not finished.**

```ts
import { cloudflareServer, type ObjectNamespace } from "@sanguine.build/effect/cloudflare";
import { env } from "cloudflare:workers";
import { Context, Effect, Layer } from "effect";

type Env = {
  readonly CANVAS: ObjectNamespace;
  readonly CHECKER: ObjectNamespace;
  readonly TEAM_KEY: string;
};

class Model extends Context.Service<Model, { ask(text: string): Effect.Effect<string> }>()(
  "Model",
) {
  static readonly live = Layer.sync(Model, () => openModel(env.MODEL_KEY));
}

const app = cloudflareServer({
  canvases: [Plan],
  agents: [planner],
  layer: Model.live,
  person: (request: Request, env: Env) => Effect.promise(() => findPerson(request, env.TEAM_KEY)),
});

export const { Canvas } = app;
export { Checker } from "@sanguine.build/cloudflare/checker";
export default { fetch: app.fetch };
```

- **Install `@sanguine.build/cloudflare` too.** The class `Checker` comes from there. It checks the snapshots of a canvas.
- **`layer` gives the agents their services.** The type asks for it when an agent needs one. A secret comes from `env` of `cloudflare:workers`, also for an agent of the Promise SDK.
- **The layer is built for each run, and closed when the run ends,** also after a Stop or an undo. Two canvases can share one isolate, and Cloudflare lets no object use a connection that another one opened. So do not keep one outside of the layer.
- **When the object dies, nothing is closed.** After a crash or a deploy, the finalizers of a running layer do not run. Let nothing depend on them. Saving and undoing do not.
- **When the layer cannot be built,** the logs of the Worker say why, such as `Planner failed: MODEL_KEY is not set.` The run ends as failed, and the person can start the agent again.
- **`person` is an Effect that cannot fail.** It gives the `{ id }` of who sent the request, or `null` to refuse it. When it dies, nobody comes in. Everybody whom it gives an id can read and change every canvas.

## In a browser

**Browser types:** Use the TypeScript version and browser types that the [Promise SDK](https://github.com/uinaf/sanguine/blob/main/packages/client/README.md#a-page-without-react) names. The Effect version in [`pnpm-workspace.yaml`](https://github.com/uinaf/sanguine/blob/main/pnpm-workspace.yaml) includes the `ESNext.Disposable` types that it needs. Browsers with `Symbol.asyncDispose` need no polyfill for it.

`openCanvas` asks for the service `CanvasClient`. `/browser` has the one of a page, and nothing else loads it:

```ts
import { CanvasClient } from "@sanguine.build/effect/browser";

Effect.runFork(page.pipe(Effect.provide(CanvasClient.browser())));
```

- **`url` is a function,** because one page can open several canvases. It gets the name and the id of a canvas and gives its address, such as `(name, id) => "/canvas/" + id`. Without it, the page asks the server that it came from, as `startLocalServer` wants it.
- **`coreUrl` is where `core.wasm` stands,** when [the page does not find it by itself](https://github.com/uinaf/sanguine/blob/main/packages/client/README.md#in-a-browser).
- **`getPass` brings a signed pass** to a server that checks people, as in the [Promise SDK](../client/README.md#people-who-sign-in). Like `url`, it gets the name and the id of the canvas, because one page can open several canvases; a function without arguments fits too. The page calls it when a connection or a renewal needs a fresh pass, and keeps the pass out of its records and reports. An error from `getPass` goes to the log as it is, so put no pass into it.
- **`CanvasNotOpened` says why** a canvas did not open, for example in a private window. Its `cause` then has the name `DeviceUnavailable`.
- **`openCanvas` takes a time limit,** such as `Effect.timeout`. A new try waits until the one before it is gone, because a page can have a canvas open only once. So give the new try enough time.
- **What goes wrong later** goes to the log of Effect.

## Stopping and undoing the work of an agent

```ts
const undoNewest = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);

  yield* plan.loaded;

  const [runs = []] = yield* plan
    .watch((now) => now.runs())
    .pipe(Stream.take(1), Stream.runCollect);

  const newest = runs.find(({ canUndo }) => canUndo);

  if (newest !== undefined) {
    const answer = yield* plan.undo(newest.number);

    yield* Effect.log(answer.status === "saved" ? "Undone" : `${answer.message} ${answer.next}`);
  }
}).pipe(Effect.scoped);
```

- **`watch((now) => now.runs())` has every run of an agent, newest first,** and gives the list again when one of them changes. That is after each node that an agent changes. So before you replace a button, compare what you show, or it loses the focus and a click on it. Keep the row in place when Stop or Undo goes, and move focus to it before the click if the button may disappear. `now.you()` is who this page is.
- **`stop(number)` ends a run for good,** and `undo(number)` puts back what nobody changed later. `state.kept` of the run says what stayed. An undo is final, so tell people before they click.
- **`canStop` and `canUndo` say what works now.** That can change before the click. When it cannot be done any more, the answer is `refused` with a `message` and what to do `next`. When the same was already done, by anybody, the answer is `saved`.
- **`whyNoUndo` gives a `message` and what to do `next`.** Use `canUndo` to enable the button. `whyNoUndo` can also be `null` while a request waits, while the page checks closed tabs or when there is nothing to undo.
- **Running the same `undo` twice undoes once,** unlike `edit`. Interrupting it ends only the wait. After the scope closes, `stop` and `undo` are a defect, as `edit` is.

An agent of the local server begins with a request from its page. The answer is 202, or 409 while it still works:

```ts
const start = Effect.promise(() => fetch("/sanguine/agents/Planner", { method: "POST" }));
```

Let the person do that only while `now.saveState().waiting` is 0, which `watch` reads. Otherwise the agent does not see the newest edits of this page. Keep the start button in place while it starts: a `disabled` button loses focus, so use `aria-disabled` and ignore clicks while it cannot start.

## Saving

- **Running the same `edit` twice saves twice,** also when `Effect.retry` or `Effect.repeat` runs it. An edit does not need a retry: the client sends it again by itself until the server has answered.
- **A refused edit is an answer.** `mustSave` turns it into the failure `EditRefused` or `EditUndecided`. Do not retry `EditUndecided`: the first edit can be saved already.
- **Interrupting `edit` ends only the wait,** also with `Effect.timeout`. The edit is still sent, and `now.unsaved()` in a `watch` has it when it is refused.
- **`sendAgain` fails with `UnsavedMissing`** when the edit is not on the list any more, for example after a second click.
- **When the scope closes,** the canvas closes. What was not sent stays on the device. An `edit` after that is a defect.

## Reading

- **`list` and `get` say nothing before `loaded`.** `get` fails with `NodeMissing`.
- **`watch` starts with the present** and gives a slow reader only the newest value. It ends when the canvas closes. A `list` with a condition is a new value each time.

## Fields

A field is a Schema that only checks, or a `field` of ours. One that reads another form than it stores does not compile.

A page loads its definitions, and `defineNode` of this package brings `Schema` along, also when every field is a `field`. If your page uses `Schema` for nothing else, take `defineNode` and `field` from `@sanguine.build/core/define`. All our packages take both kinds of definition.

| One small definition, built with Vite 8 | Alone, gzip | With a page that runs Effect, gzip |
| --------------------------------------- | ----------- | ---------------------------------- |
| `core/define` with `field`              | 5 kB        | 24 kB                              |
| This package with `Schema`              | 30 kB       | 36 kB                              |
