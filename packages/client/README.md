# @sanguine.build/client

Keeps one open page in step with its server, and keeps each edit on the device until it is settled.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry      | What it has                                                                                                                                                                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`        | `openClient`, the client of one page. The app brings the network, the clock and the storage                                                                                                                                                                                                               |
| `/page`    | `openPage`, the same with the work that closed pages left on this device                                                                                                                                                                                                                                  |
| `/browser` | `openCanvas`, a canvas in a page. `openTab`, all that `openPage` needs of a browser. Only for pages, no other entry loads it                                                                                                                                                                              |
| `/canvas`  | The type `OpenCanvas`: `get`, `list`, `leftOut` and `edit`, in the words of a definition from `@sanguine.build/core/define`                                                                                                                                                                               |
| `/agent`   | `defineAgent`, an agent with the canvas that it works on                                                                                                                                                                                                                                                  |
| `/inside`  | `openOn`, the client of one canvas as an `OpenCanvas`, with `loaded`, `subscribe`, `saveState`, the list of unsaved work, `you`, and `hold` for what a person has in the hand, and `runs`, `stop` and `undo` of the runs of agents. `startRun` is for whoever runs an agent. For our own hooks and server |

- **An empty list says nothing before `loaded`.** Wait for it before an agent starts, or the agent takes a full canvas for an empty one. When the network never comes, close the canvas: `loaded` then rejects.
- **After that, look at `leftOut()` too.** It counts the saved nodes that do not fit the definition. `list` and `get` do not show them.

## A page without React

**Browser types:** Use TypeScript 5.7 or later. Setting `target` to `ES2020` alone leaves out `AsyncDisposable`. Include `ESNext.Disposable` in `lib` alongside `DOM` and `ES2020` or later, even with `ES2025`:

```json
{
  "compilerOptions": {
    "module": "preserve",
    "target": "ES2020",
    "lib": ["ES2020", "DOM", "ESNext.Disposable"],
    "types": [],
    "strict": true,
    "skipLibCheck": false,
    "allowImportingTsExtensions": true,
    "noEmit": true
  }
}
```

This tells TypeScript which types to use. Browsers with `Symbol.asyncDispose` need no polyfill for it.

```ts
import { openCanvas } from "@sanguine.build/client/browser";
import { Plan } from "./plan.ts";

const plan = await openCanvas(Plan);

let shown = "";

const draw = () => {
  const runs = plan.runs().map(({ number, agent, name, canUndo }) => ({
    ...{ number, canUndo },
    text: `Undo ${agent}: ${name}`,
  }));

  const next = JSON.stringify(runs);

  if (next === shown) {
    return;
  }

  shown = next;

  const buttons = runs.map(({ number, canUndo, text }) => {
    const button = document.createElement("button");

    button.textContent = text;
    button.disabled = !canUndo;
    button.addEventListener("click", async () => {
      const answer = await plan.undo(number);

      if (answer.status !== "saved") {
        alert(`${answer.message} ${answer.next}`);
      }
    });

    return button;
  });

  document.body.replaceChildren(...buttons);
};

await plan.loaded;
plan.subscribe(draw);
draw();
```

- **Without options, it opens the canvas of `startLocalServer`** on the server that the page came from. Otherwise give `url`, `id`, `coreUrl` and `report`.
- **`runs()` has every run of an agent, newest first.** `stop(number)` ends one for good, and `undo(number)` puts back what nobody changed later. `state.kept` says what stayed. An undo is final, so tell people before they click.
- **Draw only when what you show has changed.** `subscribe` calls you after every edit of everybody, many times a second while an agent works. A new button in place of the old one loses the focus, and a click on it. `runs()` stays the same value while no run changes, but a run changes with each node that its agent changes.
- **`canStop` and `canUndo` say what works now.** That can change before the click. When it cannot be done any more, the answer is `refused` with a `message` and what to do `next`, so show both. When the same was already done, by anybody, the answer is `saved`.
- **`whyNoUndo` of a run says why its undo has to wait,** with a `message` and what to do `next`. Show it in place of the button. It is `null` when the run can be undone, and when there is nothing to undo.
- **`you()` is who this page is,** or `null` before the server has said it. Compare its `id` with `person` and `by.id` of a run.
- **`hold([id])` keeps agents away from a node** while a person drags it or types in it. Call `letGo()` after the last edit. Never wait for `isGranted()`: a person can always edit, and it only says that the server has granted the hold. After `letGo()`, agents still wait until the last edit is decided.
- **On a slow connection,** `isGranted()` can turn false for a moment while agents are still refused. That begins when a round trip needs more than 2 seconds. Above 4 seconds, an agent can get in between two holds.
- **A tab that nobody sees lets go by itself,** behind its last edit, as `letGo()` does. Until that edit has left, it keeps the hold. It holds the node again when it is back in sight. A tab that is killed or frozen loses its hold after 4 seconds.
- **Show `unsaved()` too.** It has what was refused, and what a closed tab could not send.
- **Dispose the canvas** when the person leaves it: `await plan[Symbol.asyncDispose]()`.

An agent of `startLocalServer` begins with a request. The answer is 202, or 409 while it still works:

```ts
await fetch("/sanguine/agents/Planner", { method: "POST" });
```

Let the person do that only while `plan.saveState().waiting` is 0. Otherwise the agent does not see the newest edits of this page.

## People who sign in

A server that checks people takes a page only with a signed pass. Your backend signs it, and the page asks for it with `getPass`:

```ts
const plan = await openCanvas(Plan, {
  getPass: async () => {
    const answer = await fetch("/canvas-pass", { method: "POST" });

    if (answer.status === 403) {
      return null;
    }

    if (!answer.ok) {
      throw new Error(`no pass: ${answer.status}`);
    }

    return answer.text();
  },
});
```

- **Give `null` only when this person has no access.** The page closes its connection at once and asks no more until it loads again. `saveState().why` is `no_access`. The canvas stays on the screen, so hide it if they must not see it any longer.
- **Throw when your backend cannot answer.** The page asks again after 1 second, then after longer and longer pauses of up to a minute. All tabs of the site share these pauses. While the old pass counts, nothing changes. Then `why` is `no_pass`, and the edits wait on the device.
- **Sign a new pass on each call.** The page counts half of its life from the moment it gets it, so an old one costs an extra connection.
- **A call has 30 seconds.** After that it counts as failed, but its pass is still taken when it comes.
- **No edit is refused because a pass ended.** It goes out again under the next one.
- **`why` is `view_only`** when this person may only look. An edit is then refused with `not_allowed`, and they can send it again when they may edit.
- **The page never stores or reports a pass.** An error that `getPass` throws goes to `report` as it is, so put no pass into it.
- **No server of ours asks for a pass yet** ([#47](https://github.com/uinaf/sanguine/issues/47)).

## The parts for a browser

```ts
import { openTab } from "@sanguine.build/client/browser";
import { openPage } from "@sanguine.build/client/page";

const tab = await openTab({ url: "/canvas", id: "main", report: reportError });
const page = await openPage(tab, () => draw());
```

- **`id` keeps the unsent work of two canvases apart.** Give each canvas its own.
- **Unsent work belongs to the person who made it.** When somebody else signs in on the same computer, it stays on the device, and it is back on the list when its person is back. So what closed tabs left comes onto the list only after the server has said who `you` are.
- **Without a network, a tab that loads again still shows the unsent work of the person before,** because it cannot know who is there: if your app knows, give each signed-in person their own `id`, such as `main ann`.
- **`core.wasm` is found without a setting** in Vite 8 and on a page without a bundler. The dev server of Vite 7 does not find it. Then give its address: `import coreUrl from "@sanguine.build/core/core.wasm?url"`. The server must send it as `application/wasm`.
- **Close the page when a person leaves the canvas.** `page.close()` waits until the device has every change, and then gives the record back. If the same page opens the canvas again, it waits for that and goes on with the same unsent work. A part that opens a canvas that is still open gets an error.
- **An error with the name `DeviceUnavailable`** says that this browser keeps nothing for the page, for example in a private window.
- **Work that this version cannot read** stays on the device as it is, and the page opens without it. `report` hears of it when this tab had made it. `picture().isClosedTabUnreadable` is true then, but only for the person who made the change.

## Saving a change

```ts
const answer = await plan.edit(Task.update(task, { week: 4 }));

if (answer.status !== "saved") {
  console.log(answer.message, answer.next);
}
```

- **Look at `saveState().hasUnreadable` too, not only at `state`.** The state can be `saved` while a closed tab still has work that this version cannot read. Show: "A closed tab has changes that this page cannot read. They stay on this device."
- **A change written by hand must name the type that its node has.** With another type, the whole edit is refused with `invalid`, and nothing of it is sent. For a node that the page does not have, the server decides, and it does not compare the type yet ([#31](https://github.com/uinaf/sanguine/issues/31)).
- **Do not wait for the answer in a click.** The change shows at once. Without a network, the answer can take hours.
- **Nothing that was refused goes away by itself.** `unsaved()` has it until the person calls `drop(id)` or `sendAgain(id)`, also after the page was closed. Only with `isOnDevice: false` is it lost with the page.
- **`edit` rejects when the next person is just signing in on this tab.** The change is then kept nowhere, not even for the person who made it. This is a short time, but handle the error.
- **Show `next` before `sendAgain`.** An edit with the status `undecided` was never sent, or it may already be saved, and then sending it again saves it twice.
- **A full device does not stop a page.** It stays connected and shows the work of others. A new edit is refused, one that the device has not marked goes out later, and `saveState().why` says `device_full`.
- **A tab that stands still in the middle of a write or a read keeps the others off the device,** for example in a debugger or on a phone. After 5 seconds, the others go on as with a full device: they show the work of others and refuse new edits, and `saveState().why` says `device_blocked`. A page that opens meanwhile does the same. What it had on the device before a reload comes back as the work of a closed tab. It ends within 2 seconds after the other tab goes on or closes.
- **A page takes new edits until 500 are unsaved, or 512 KiB of them.** Only one edit alone can be larger. After that, `edit` refuses with `too_many_unsaved`, and `saveState().why` says so, or `offline` without a network. Such an edit is not on the list, so keep what you asked for. `drop` and `sendAgain` still work. What a closed tab left waits on the device until it fits. [`src/budget.ts`](src/budget.ts) has the reason for the numbers.

## One list for all work

`add(work)` takes what a person or an agent asks for. It shows at once, and `add` gives its key when the device has it, too. From then on, `picture().list` has an item with that key, and its `state` says how far the work is. The item stays until your app calls `seen(key)`, also when the work is saved. A reload can take saved work off the list. While the device still writes, the item has another key.

```ts
const key = await client.add({ kind: "changes", changes });
const item = client.picture().list.find((each) => each.key === key);
```

- **Look at `work.kind`.** It is `changes`, `start`, `end` or `undo`.
- **An agent starts a run first.** It adds `{ kind: "start", name, plannedObjects }` and waits until that is `saved`. Its `position` is the number of the run, and the agent names it as `run` in each later work. It ends the run with `{ kind: "end", target, reason, run }`. After a restore the run is over, and another one can get its number. So keep `history()` of the moment when the start was saved, and give it to `add` as the third argument with each later work. `add` then throws instead of writing into the wrong run, and the server takes nothing in a run without it.
- **An agent says what it has seen.** When it reads an object, keep `confirmed()` of that moment. Each change of it needs that `position` as `seenUpTo`, and the work needs that `historyId` as `countsIn`. Without them, a write over the value of somebody else is refused with `changed`. `startLocalServer` does all of this for your agents.
- **`add` rejects** before the first welcome, when a change is not allowed, and when the device did not keep the work. The list then has the work as `refused` with the reason `not kept`. It also rejects while the next person signs in, and then the work is on no list.
- **`isFromBefore`** says that the canvas was restored after the click. It is `false` when the page did not know the history at the click.
- **`picture().tooOld` is `page`** when the server has a newer protocol. The page stops trying and never reloads by itself, so ask the person to reload it. Its open work stays on the device and goes out after that. Do not offer the reload while an item is at the step `keeping` or `refused` as `not kept`, because only the page has it. With `openOn` this is `saveState().why`, which is `page_too_old`.
- **It is `server`** when the server has the older protocol. The page goes on trying.
- **`picture().isFull`** says that the canvas has as many people as the server takes. The page goes on trying, and a free place lets it in. With `openOn` this is `saveState().why`, which is `too_many_people`.
- **At most 64 edits are on their way at once.** The others are at the step `kept`, and a stop goes before them ([W4](../../docs/rules.md)).
- **`picture().whyLate`** says why the server has edits of this page and does not save them yet. Nothing is lost, and the page need not do anything. With `openOn` this is `saveState().why`.
- **`server_quiet`**: the server does not know if the canvas is still its own ([O3](../../docs/rules.md)). It saves the edits later, or another server does. **`read_only`**: people can read the canvas, and nobody can save until the operator has repaired it ([R4](../../docs/rules.md)). `openOn` says this also when nothing waits, and `saveState().isOlder` is true while newer changes are saved but missing on this page. Without `openOn`, compare `picture().unreadUpTo` with `confirmed().position`. **`storage_full`**: the server has no space left. The edits stay on this device, and the server saves them by itself when there is space.
- **`too_fast`**: the author saves more than everybody can follow. One person can save 32 KiB a second, after 256 KiB at once. All their agents together get the same again: that is about six busy agents that save 5 KiB a second each. So a large paste takes its time: 1 MiB needs about 24 seconds.

### Stop and undo a run

An undo keeps the meaning it had when the person clicked. If the mark is missing or differs from
[this version](src/meaning.ts), the page asks the server what happened. It never sends that undo,
even with “send again”. Keep the note visible until the person drops it or the page has proof.

While the answer is uncertain, starts and undos wait. Changes and Stop can still go out.
“Not in the log” and a new `unknown` leave the wait in place. Even after “saved”, the current
log and snapshot lack a record that names the original edit (`madeIn`, `madeAt`, `random`) and
its digest together. The position, digest and run cannot prove which click was saved. The wait
ends when the person drops the note or the server answers that the edit id belongs to different
content. A server refusal or an `unknown` already on the device stays final.
If a closed tab does not fit, its work stays there. The person can still drop the older undo.

The server repeats only the random bytes and edit number in an answer to a question. If two
different edits share both, the page cannot tell which one the answer names. It keeps both and
accepts no such answer. The person can drop each one separately. After a
reconnect the page can ask again if only one remains.

This covers readable records of the same person and canvas. An unreadable record or a tab still
open in an older version cannot hold up this page. Downgrades are unsupported: an older writer can
lose the mark and record `unknown` as final. After the next upgrade the page still never sends the
unmarked undo, but later starts and undos can go ahead of it.

`picture().runs` has every run in the log, newest first: who made it, how much it changed, and if it is open, ended or undone.

```ts
await page.add({ kind: "end", target: run.number, reason: "stopped" });
await page.add({ kind: "undo", target: run.number });
```

- **Somebody else can do it for you.** An undo is `saved` when the log has an undo of that run, and an end when the run is not open any more.
- **Until then, the canvas and the run stay as they are.** Only the list shows that an undo waits.
- **`kept` says what an undo left alone,** with the value that it had at that moment. `gone` has the last state of an object that is deleted.
- **Ask `picture().mayUndo` first.** `add` rejects an undo until the server has answered what a closed tab sent. An undo that a closed tab never sent waits for the person, as an edit does. Its stop goes out by itself. A tab can close just before the click: then `add` rejects too, and the undo is on the list as `not kept`. While another tab holds up the device, `mayUndo` is `no device`, because nobody can see what closed tabs left.
- **After a restore, an old request cannot be sent again,** because the number can mean another run. Choose the run in the new list.
- **`picture().you`** is who this page is for the server. It is absent before the first welcome.
