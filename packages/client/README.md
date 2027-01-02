# @sanguine.build/client

Keeps an open page in step with its server. The browser can keep pending edits and refused work across reloads.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry      | What it has                                                                                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`        | `openClient`, the client of one page. The app brings the network, the clock and the storage                                                                                                                                                                                                                     |
| `/page`    | `openPage`, the same with the work that closed pages left on this device                                                                                                                                                                                                                                        |
| `/browser` | `openCanvas`, a canvas in a page. `openTab`, all that `openPage` needs of a browser. Only for pages, no other entry loads it                                                                                                                                                                                    |
| `/canvas`  | The type `OpenCanvas`: `get`, `list`, `leftOut` and `edit`, in the words of a definition from `@sanguine.build/core/define`                                                                                                                                                                                     |
| `/agent`   | `defineAgent`, an agent with the canvas that it works on                                                                                                                                                                                                                                                        |
| `/editor`  | `surface`, a drawing in an SVG element: tools, selection, pan and zoom for mouse, touch and keyboard. The app keeps the marks                                                                                                                                                                                   |
| `/inside`  | `openOn`, the client of one canvas as an `OpenCanvas`, with `loaded`, `subscribe`, `saveState`, `unsaved`, `drop`, `sendAgain`, `you`, and `hold` for what a person has in the hand, and `runs`, `stop` and `undo` of the runs of agents. `startRun` is for whoever runs an agent. For our own hooks and server |

- **An empty list says nothing before `loaded`.** Wait for it before an agent starts, or the agent takes a full canvas for an empty one. When the network never comes, close the canvas: `loaded` then rejects.
- **After that, look at `leftOut()` too.** It counts the saved nodes that do not fit the definition. `list` and `get` do not show them.

## Share a drawing

`@sanguine.build/client/drawing` exports `Drawing` for the server. In the page, use `openDrawing` from `@sanguine.build/client/browser`.
The server hosts only the canvases you pass in `canvases`, so add `Drawing` there; `openDrawing` opens
`/sanguine/canvas/drawing` by default. Give each room its own `id`
so the browser can keep its pending work apart. The `id` does not change the server address.
With a `url`, the `id` is required and cannot be
empty: two rooms with one `id` would share their unsent strokes. Pass `getPass` when the server
requires a pass.

```ts
import { openDrawing } from "@sanguine.build/client/browser";
import { surface } from "@sanguine.build/client/editor";

let loaded = false;
const room = await openDrawing({ onChange: render });
const view = surface(svg, {
  save: (id, ink) => void room.save(id, ink).catch(reportError),
  saveAll: (changes) => void room.saveAll(changes).catch(reportError),
  addAll(inks) {
    const { ids, saved } = room.addAll(inks);
    saved.catch(reportError);
    return ids;
  },
  presence: room.showPresence,
  drag: room.showDrag,
  select() {},
  zoom() {},
});

function render() {
  view.render(room.marks());
  view.drags(room.drags());
  container.inert = !loaded || !room.state().canEdit;
}

render();
await room.loaded;
loaded = true;
render();
```

`room.saveAll` changes several marks in one edit, so the server saves all of them or none. Together
they must fit into one edit. When they are too large, the server refuses them all. While one of them
is a new stroke that the device does not have yet, at most 500 marks and 512 KiB can wait. More than
that rejects the whole call. So does a mark that is there twice, or one that is gone, at any time.

`room.addAll` adds several marks in one edit and keeps their order relative to each other. It gives
their `ids` at once, so they can be changed before the server answers. Empty ink erases a mark, so
`addAll` rejects the whole group if any ink is empty. If the server refuses the edit, all the new
marks disappear.

`room.drags()` maps mark ids to temporary movements in canvas pixels. The room carries them on the same
connection as edits, even without a cursor service. They leave `marks()` and the saved history alone.
If two people drag the same mark, the most recent movement shows until that person lets go. Passing
`room.showDrag` to `surface` shares pointer drags of up to 32 marks in one message. The first movement
goes out at once, then the newest one every 60 ms. An older room or page can show only single marks
moving live. When a mark joins a group, an older page ends that person's preview of the mark.
Other previews stay in place, even when the hands are still. If the room already knows of a drop,
it waits for the answer before ending the preview, even if the person picked up the mark again
and let go. The room can skip a whole group if the message is too large for one round or the marks
would take it past the host's limit. A drop that still waits for an answer counts too.
Others see larger selections, arrow key changes and resizes when the edit reaches them. A local
gesture takes precedence over someone else's temporary movement.

Keep the drawing disabled until it loads. Only `state().isSaved` means the drawing includes
the confirmed edits. A refused change stays in `unsaved()` for the person to review.
Call `sendAgain(id)` or `drop(id)` only when they choose. When leaving, call `view.dispose()`
and `room.close()`.

**Stacking.** `marks()` lists strokes from back to front. A new stroke goes above those the page
can see, including its own waiting strokes. This also applies to `edit` on the built-in `Drawing`.
Pages drawing at the same time or offline can choose the same order key. The stroke IDs break ties
in UTF-8 byte order, also when a custom writer has used the largest possible key. Erasing a stroke
clears its ink and leaves its place. If the device fails to store a stroke, `sendAgain` keeps the
place it had when you drew it. Strokes that arrived since can cover it.

**A new stroke needs the loaded drawing** so the page can place it above the others. Before then,
`save` rejects and `edit` answers `refused` with `unavailable`. If there is room in `unsaved()`, the
whole edit waits there, including changes to existing strokes. It stays in memory only. If the list
is full, the app must keep the ink. Wait for `loaded` before offering to `sendAgain`. Sending earlier
fails and leaves the edit on the list.

After a restore, wait for the new drawing too. `loaded` resolves only once, so wait for the page to
come online and finish loading. Once the page has loaded the current history it takes new strokes
offline and while catching up.

When upgrading from a page that sorted by ID alone, update every writer and reload open pages once
their work is safe on the device. Existing strokes keep their keys. An old page can still save, but
its new strokes can appear behind newer ones and the pages can disagree about which stroke is on top.

**After a reload,** `unsaved()` gets what a closed page left once the server has said who this is.
Show `message` and `next`, and offer `sendAgain` only while `canSendAgain` is true:

- `never_sent`: the page first asks the server about the old edit. While `isChecking` is true,
  keep the focused change and disable Send. Check `canSendAgain` again after the answer: the
  change can still need another one first.
- A refused stroke keeps its reason, and is not on the drawing.
- `unknown`: nobody can tell if it was saved. Sending it again can draw it twice.

None of these goes out by itself. A stroke that was already sent and has no answer yet is different:
the page repeats that same edit, and the server saves it once.

**Before a reload,** check that the device has everything: `state().keeping` is 0 and each entry of
`unsaved()` has `isOnDevice: true`. `keeping` counts the strokes of `waiting` that the device has not
stored yet. While `why` is `offline`, show "Saving to device…" when it is above 0, and "On device"
when it is 0 and `waiting` is not.

**When access ends,** `state().canEdit` is false for `no_access` and `view_only`, and `save` and
`sendAgain` reject. It stays true for `offline` and `no_pass`, because neither is a refusal. New
strokes then wait on the device, and the server decides about them later.

For live cursors, pass a `presence` WebSocket address and draw `room.peers()` over the marks.
The relay must identify each writer with the same ID as the room. Call `room.save` inside the
surface callback so the saved mark can take the place of the unfinished line.
When the relay sends `{ here }`, `room.here()` has each writer with an open page, moving or not.

**The relay must check access itself.** The page sends nothing while it may not edit. It closes the
presence connection for `no_access`, `no_pass` and whenever it loses the room connection. It waits
for the room to welcome it again before it opens a new cursor socket. While the room is full, a page
that could edit can still keep new strokes on the device. Check who connects, take the writer from
that check and never from a message, pass on samples only from people who may edit, and close the
connection when their access ends. `getPass` is not used for this connection.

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

const buttons = new Map<number, HTMLButtonElement>();

const draw = () => {
  const runs = plan.runs();
  const current = new Set(runs.map(({ number }) => number));
  for (const [number, button] of buttons) {
    if (!current.has(number)) {
      button.remove();
      buttons.delete(number);
    }
  }
  for (const { number, agent, name, canUndo } of [...runs].reverse()) {
    let button = buttons.get(number);
    if (!button) {
      button = document.createElement("button");
      button.addEventListener("click", async () => {
        if (buttons.get(number)?.ariaDisabled !== "false") return;
        const answer = await plan.undo(number);
        if (answer.status !== "saved") alert(`${answer.message} ${answer.next}`);
      });
      buttons.set(number, button);
      document.body.prepend(button);
    }
    const label = `Undo ${agent}: ${name} (run ${number})`;
    if (button.textContent !== label) button.textContent = label;
    if (button.ariaDisabled !== String(!canUndo)) button.ariaDisabled = String(!canUndo);
  }
};

await plan.loaded;
plan.subscribe(draw);
draw();
```

- **Without options, it opens the canvas of `startLocalServer`** on the server that the page came from. Otherwise give `url`, `id`, `coreUrl` and `report`.
- **To give everyone the same first nodes,** wait for `loaded`, then call `plan.initialize(creates)` on an empty canvas. Give every page the same creates in the same order. Two pages can do this offline and the server saves one set. A different set gets a refusal. After a restore, an old setup stays on the unsaved list until you dismiss it or the server confirms it. If the restored canvas is empty, call `initialize` again. Use `edit` for later changes, even if you removed every node.
- **`runs()` has every run of an agent, newest first.** `stop(number)` ends one for good, and `undo(number)` puts back what nobody changed later. `state.kept` says what stayed. An undo is final, so tell people before they click.
- **Keep one button per run.** `subscribe` calls you after each edit, sometimes many times a second. Replacing a button can lose focus or a click. `aria-disabled` keeps it focusable. Check it in the click handler too.
- **`canStop` and `canUndo` say what works now.** That can change before the click. When it cannot be done any more, the answer is `refused` with a `message` and what to do `next`, so show both. When the same was already done, by anybody, the answer is `saved`.
- **`whyNoUndo` gives a `message` and what to do `next`.** Show both beside the button. Use `canUndo` to enable it. `whyNoUndo` can also be `null` while a request waits, while the page checks closed tabs or when there is nothing to undo.
- **`you()` is who this page is,** or `null` before the server has said it. Compare its `id` with `person` and `by.id` of a run.
- **`hold([id])` keeps agents away from a node** while a person drags it or types in it. Call `letGo()` after the last edit. Never wait for `isGranted()`: a person can always edit, and it only says that the server has granted the hold. After `letGo()`, agents still wait until the last edit is decided. Taking a hold does not share the movement with other people. A connection holds at most `holdObjects` (100) objects, also with those that it released and that still wait for its edits.
- **On a slow connection,** `isGranted()` can turn false for a moment while agents are still refused. That begins when a round trip needs more than 2 seconds. Above 4 seconds, an agent can get in between two holds.
- **A tab that nobody sees lets go by itself,** behind its last edit, as `letGo()` does. Until that edit has left, it keeps the hold. It holds the node again when it is back in sight. A tab that is killed or frozen loses its hold after 4 seconds.
- **Show `unsaved()` too.** It has what was refused, and what a closed tab could not send.
- **Dispose the canvas** when the person leaves it: `await plan[Symbol.asyncDispose]()`.

An agent of `startLocalServer` begins with a request. The answer is 202, or 409 while it still works:

```ts
await fetch("/sanguine/agents/Planner", { method: "POST" });
```

Let the person do that only while `plan.saveState().waiting` is 0. Otherwise the agent does not see the newest edits of this page. The request uses a path on the page's own origin: agent discovery and start assume the page and server share an origin.

## A drawing

`surface` takes over an `<svg>`, and replaces what is in it. It stores nothing: `save` gives you each finished change, and `render` shows the marks that you have.

```ts
import { surface, type Mark } from "@sanguine.build/client/editor";

const marks = new Map<string, Mark>();

const drawing = surface(svg, {
  save(id, ink) {
    const key = id ?? crypto.randomUUID();
    marks.set(key, { id: key, ink, writer: "You" });
    drawing.render([...marks.values()]);
  },
  select() {},
  zoom() {},
  presence(presence) {
    console.log(presence?.at, presence?.drawing);
  },
});

drawing.tool("pen");
```

- **A new stroke has the id `null`.** An erased one has an empty `ink`.
- **A person can select several marks,** with Shift and a click, with Shift and Enter, or with a frame around whole marks. A drag, the arrow keys and Delete then change all of them. `select` gives the one selected mark, and `null` for none or several.
- **`saveAll` gets the change of several marks at once.** Save all of it or nothing, as one step to undo. It is optional: without it, `save` gets each mark on its own, and then some can be saved while others fail. For one mark it is always `save`.
- **`addAll` gets copies of the selection** when a person presses Ctrl+D or Command+D. Add them as one step to undo and return their ids at once. The drawing selects them as soon as `render` has them, unless the person has done something else by then. Without `addAll`, these keys do nothing here and stay with the browser.
- **Held arrow keys move the selection at once, and save it once:** when the last arrow goes up, when the focus leaves the drawing, or before the next command, such as `tool`, a press or another key. Escape and `dispose()` give the move up.
- **One selected box or ellipse has a handle on each corner.** The opposite corner stays, and so does the width of the stroke. Alt with an arrow key moves the lower right corner. Only the exact paths that `stroke` writes for these two tools have handles. A shape needs at least 40 pixels on each side, including its selection frame, to show the handles.
- **`strokePreview(true)` tells the app when a stroke or shape starts.** `strokePreview(false)` ends the preview, just before `save` or when the person cancels. Use this to let someone finish a stroke before disabling the drawing. Leaving the window can hide a cursor without ending a stroke.
- **`presence` is optional.** It says where the person is, in the coordinates of the drawing, with the tool, the color and if a stroke is under way. It is `null` when they have left, and while two fingers move the view. `zoom` and `fit` move the drawing under a resting pointer, so they send the new place. A change in the size of the element does not: the next move does.
- **Limit how often you send it.** It comes with every move of the pointer.
- **`presence.drawing` turns false after `save`,** so an id that you gave the stroke when it began still fits in `save`. A stroke that is given up turns it false without a `save`.
- **`drag(ids, by)` is optional.** It gives the displacement since the press, in canvas pixels. It calls `drag(ids, null)` after `save` or `saveAll` on a drop, or by itself on cancellation.
- **Call `dispose()`** when the page takes the drawing away. `save` can call it too.

What `surface(svg, callbacks, initial, colors)` gives you:

| Name            | What it does                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `render(marks)` | Shows these marks, in this order. It leaves out a mark whose ink it cannot read                                             |
| `commitMove()`  | Saves a drag, resize or held arrow move at its visible position. Leaves a new stroke or shape under way                     |
| `drags(places)` | Shows other people's movements over the current marks. An empty map clears them                                             |
| `tool`, `color` | Choose what the next press does. `tool` gives up a stroke that is under way                                                 |
| `zoom(factor)`  | Zooms around the middle, between 20% and 800%                                                                               |
| `fit()`         | Goes back to (0, 0) in the middle of the view at 100%, showing 1000 x 600 units, or 860 x 700 when narrower than 700 pixels |
| `moved()`       | If the view is away from where it opened, or from the last `fit()`                                                          |

- **`initial` is the view that it opens with.** Give a `DOMMatrix` from the drawing to the window, or an `<svg>` whose view it takes over and follows until the person moves. Without it, the drawing opens as after `fit()`.
- **There are two inks, `white` and `red`.** These names are what a mark stores, and any other makes its ink unreadable. `colors` says how your theme paints them: `{ white: "var(--ink)" }`. The frame of the selection and the cross of the keyboard take the color of `white`. Without it they are `#f8f8f8` and `#dc1f3a`.
- **`stroke(tool, start)` gives a function** from the end of a drag to the path of that shape. For the pen, call it with each point on the way. It needs no browser.
- **`decode(ink)` reads the ink of a mark,** and gives `undefined` for ink that is empty or not valid. It works only in a page, because the browser checks the path. In Node and in a worker it throws. The entry itself loads anywhere.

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
- **Throw when your backend cannot answer.** The page asks again after 1 second, then after longer and longer pauses of up to a minute. All tabs of the site share these pauses. The page keeps using its old pass until it expires or the page gives it up. If a request fails while the page is disconnected, `why` changes from `offline` to `no_pass`. Edits wait on the device.
- **If the server keeps a place for a disconnected page**, set `placeKeptMs` to that time in milliseconds. After losing a live connection, the page gives up that connection's pass and asks for a new one before trying the socket again. Failed socket attempts can make a browser delay later attempts. The page can shorten one pause for a pass before the place runs out. A slow answer or a late disconnect notice can still cost the page its place.
- **Sign a new pass on each call.** The page counts half of its life from the moment it gets it, so an old one costs an extra connection.
- **A call has 30 seconds.** After that it counts as failed, but its pass is still taken when it comes.
- **No edit is refused because a pass ended.** It goes out again under the next one.
- **`why` is `view_only`** when the pass lacks `edit`, even if it allows suggestions. A new direct edit gets `not_allowed`. After gaining permission, use `sendAgain` to try a new number with the same edit id. A retry of an already saved edit still gets its saved answer.
- **The page never stores or reports a pass.** An error that `getPass` throws goes to `report` as it is, so put no pass into it.
- **The local server signs its own passes.** A server that takes passes over a network still waits for [#47](https://github.com/uinaf/sanguine/issues/47).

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
- **Only what the device kept survives a reload.** The page asks IndexedDB for strict durability on each write, and calls a change kept only after that write succeeds. While the device still writes, the item is at the step `keeping`, and closing or reloading the page can lose it. The page asks for no persistent storage: clearing site data or browser eviction removes what it kept. Work with `isOnDevice: false` is never on the device, and is lost with the page.
- **Close the page when a person leaves the canvas.** `page.close()` waits until the device has every change it can keep, and then gives the record back. It reports any change the device could not keep, because that one is lost. If the same page opens the canvas again, it waits for that and goes on with the same unsent work. A part that opens a canvas that is still open gets an error.
- **An error with the name `DeviceUnavailable`** says that this browser keeps nothing for the page, for example in a private window.
- **Work that this version cannot read** stays on the device as it is, and the page opens without it. `report` hears of it when this tab had made it. `picture().isClosedTabUnreadable` is true then, but only for the person who made the change.

## Saving a change

```ts
const answer = await plan.edit(Task.update(task, { week: 4 }));

if (answer.status !== "saved") {
  console.log(answer.message, answer.next);
}
```

- **One `edit` takes one change or several,** all saved or none: `await plan.edit([Task.update(task, { week: 4 }), Task.update(other, { week: 5 })]);`.
- **Look at `saveState().hasUnreadable` too, not only at `state`.** The state can be `saved` while a closed tab still has work that this version cannot read. Show: "A closed tab has changes that this page cannot read. They stay on this device."
- **A change written by hand must name the type that its node has.** With another type, the whole edit is refused with `invalid`, and nothing of it is sent. For a node that the page does not have, the server decides, and it does not compare the type yet ([#31](https://github.com/uinaf/sanguine/issues/31)).
- **Do not wait for the answer in a click.** The change shows at once. Without a network, the answer can take hours.
- **A refused or undecided change stays until its entry comes, or the person calls `drop(id)` or `sendAgain(id)`.** Another page or a `sendAgain` can store it later; its entry then takes it off the list. It is there after the page was closed only with `isOnDevice: true`; with `isOnDevice: false` it is lost with the page. When `edit` returns `id: null` because the list is full, it is not on the list: keep what the person asked for.
- **`edit` rejects when the next person is just signing in on this tab.** The change is then kept nowhere, not even for the person who made it. This is a short time, but handle the error.
- **Show `next` before `sendAgain` and check `canSendAgain`.** For `never_sent`, the device has no record of sending the edit. An older copy can say that even after a successful retry. For `unknown`, it may already be saved. Sending it again can store it twice.
- **Save the node before a change that needs it.** If an unsaved edit adds a missing node or parent, `unsaved()` lists it before the change. The change cannot go out until the node appears or the person drops the edit that adds it. A change refused for a missing node or parent can be sent again once both are there. A refusal for a deleted node stays final.
- **A closed tab can be ahead of this page.** Its change can still be waiting for room on this device, waiting for a reply or already saved. If this page learns that either tab saved the node, it waits until it reads that entry in the same history. A later deletion or a restore can leave the node missing again.
- **Before the canvas has loaded, a missing node can still be on it.** `next` then says to wait or drop the change. It says the same while the page checks closed tabs or cannot read one. An unreadable tab does not hold back Undo. The page says only to drop the change once nothing can add the node.
- **`sendAgain` assigns a new number.** For refused or never-sent work, it keeps the edit id when the content is unchanged. The server can then find an earlier save. For `unknown`, nobody knows whether the old edit was saved. `sendAgain` assigns a new id too and can store the change twice.
- **Calling `edit` again by hand is a manual resubmission.** It always makes a new edit with a new id, also when the earlier change was refused, and it can store the change twice. Use `sendAgain` for refused or never-sent work.
- **A closed tab’s `never_sent` edit waits for a lookup.** Until the server confirms that the original edit is absent, `canSendAgain` is false and `sendAgain` sends nothing. The page checks again on reconnect and when the device cannot keep a retry. A saved answer removes the edit. If the server cannot tell, the person must decide about `unknown`.
- **A full device does not stop a page.** It stays connected and shows the work of others. A new edit is refused, one that the device has not marked goes out later, and `saveState().why` says `device_full`.
- **A tab that stands still in the middle of a write or a read keeps the others off the device,** for example in a debugger or on a phone. After 5 seconds, the others go on as with a full device: they show the work of others and refuse new edits, and `saveState().why` says `device_blocked`. A page that opens meanwhile does the same. What it had on the device before a reload comes back as the work of a closed tab. It ends within 2 seconds after the other tab goes on or closes.
- **A page takes up to 500 unsaved edits or 512 KiB.** One edit alone can be larger. An edit that does not fit can get `too_many_unsaved` before the list is full. Check the answer to each edit: `saveState().why` describes the page, and can say `offline` instead. Keep the input if `id` is `null`. `drop` and `sendAgain` still work. What a closed tab left waits on the device until it fits. See [the limits](src/budget.ts).

## Nodes that move together

A node can sit inside another node, such as a guest at a table. `x` and `y` are always pixels on the
canvas. `parent` is the id of the node that holds it, or `null` at the top. With only `parent`, the
node keeps its place on the screen.

```ts
import { openCanvas } from "@sanguine.build/client/browser";
import { Guest, Plan, Table } from "./plan.ts";

const plan = await openCanvas(Plan);

await plan.edit(Table.create({ name: "T1" }, { x: 100, y: 80 }));
const table = plan.list(Table)[0];

if (table) {
  await plan.edit(Guest.create({ name: "Ada" }, { parent: table.id, x: 124, y: 96 }));
  const guest = plan.list(Guest)[0];

  await plan.edit(Table.move(table, { x: 200, y: 120 })); // Ada goes with it
  if (guest) await plan.edit(Guest.move(guest, { parent: null })); // Ada leaves, and stays where she is
}
```

- **A table moves its guests.** When the table moves, every node inside it moves on the screen too.
- **Taking a guest out keeps its place.** With only `parent: null`, it stays where it is on the canvas.
- **Removing a table with guests is refused.** Move or remove its guests first. One edit can do both:

  ```ts
  const guests = plan.list(Guest, (each) => each.parent === table.id);

  await plan.edit([
    ...guests.map((each) => Guest.move(each, { parent: null })),
    Table.remove(table),
  ]);
  ```

- **The editor moves and deletes them together.** Dragging a table or moving it with the arrow keys
  moves every node inside it. Deleting a table moves its unselected direct guests to the table's
  parent and removes selected guests too.

## One list for all work

`add(work)` takes what a person or an agent asks for. It shows at once, and `add` gives its key when the device has it, too. From then on, `picture().list` has an item with that key, and its `state` says how far the work is. The item stays until your app calls `seen(key)`, also when the work is saved. A reload can take saved work off the list. While the device still writes, the item has another key.

```ts
const key = await client.add({ kind: "changes", changes });
const item = client.picture().list.find((each) => each.key === key);
```

- **Look at `work.kind`.** It is `changes`, `start`, `end` or `undo`.
- **An agent starts a run first.** Keep the object that `announced()` returns before calling `add` with `{ kind: "start", name, plannedObjects }`. Pass that same object as the third argument of `add` for the start and every later call in the run. Wait until the start is `saved`. Its `position` is the number of the run. Name it as `run` in each later edit and end the run with `{ kind: "end", target, reason, run }`.
- **A restore ends the run.** Its start can still be there and its answer can come later. Another run can get the number. `announced()` changes as soon as a server names a different history, even if the client cannot open it. `history()` gives the id of the last history it opened. After a restore, `add` rejects the old object with `RunIsOver`, even if an earlier server welcomes the page again. If the restored canvas fails to open, `add` rejects the new object too. Wait for it to open before starting a new run. A reconnect to the same history keeps the object. It belongs to this client alone. Older callers can still pass a string, which checks only the latest id.
- **An agent says what it has seen.** When it reads an object, keep `confirmed()` of that moment. Each change of it needs that `position` as `seenUpTo`, and the work needs that `historyId` as `countsIn`. Without them, a write over the value of somebody else is refused with `changed`. `startLocalServer` does all of this for your agents.
- **`add` rejects** before the first welcome, when a change is not allowed, and when the device did not keep the work. The list then has the work as `refused` with the reason `not kept`. If a replacement for a refused, unknown or closed-tab edit fails to encode, the original stays on the list and the replacement gets no row. If the device cannot store a changed retry, closing the page reports its loss even when the original was saved. If the original is saved before or while a changed retry waits for its turn, `add` rejects and the retry gets a row with its own key. `add` also rejects while the next person signs in, and then the work is on no list.
- **`isFromBefore`** says that the canvas was restored after the click. It is `false` when the page did not know the history at the click.
- **`picture().tooOld` is `page`** when the server has a newer protocol. The page stops trying and never reloads by itself, so ask the person to reload it. Open work that the device kept stays and goes out after that. Do not offer the reload while an item is at the step `keeping` or `refused` as `not kept`, or for an edit whose answer had `id: null` or work with `isOnDevice: false`, because only the page has it. With `openOn` this is `saveState().why`, which is `page_too_old`.
- **It is `server`** when the server has the older protocol. The page goes on trying.
- **`picture().isFull`** says that the canvas has as many people as the server takes. The page goes on trying, and a free place lets it in. With `openOn` this is `saveState().why`, which is `too_many_people`.
- **At most 64 edits are on their way at once.** The others are at the step `kept`. Stop and undo requests share 4 more places. A stop goes before the edits that wait ([W4](../../docs/rules.md)).
- **`picture().whyLate`** says why the server has edits of this page and does not save them yet. Nothing is lost, and the page need not do anything. With `openOn` this is `saveState().why`.
- **`server_quiet`**: the server does not know if the canvas is still its own ([O3](../../docs/rules.md)). It saves the edits later, or another server does. **`read_only`**: people can read the canvas, and nobody can save until the operator has repaired it ([R4](../../docs/rules.md)). `openOn` says this also when nothing waits, and `saveState().isOlder` is true while newer changes are saved but missing on this page. Without `openOn`, compare `picture().unreadUpTo` with `confirmed().position`. **`storage_full`**: the server has no space left. The edits stay on this device, and the server saves them by itself when there is space. **`needs_snapshot`**: the log has grown too long since the newest checked snapshot, so the server makes a new one first. Then it saves the edits by itself. A Stop can pass earlier edits of the same client. An undo goes through once those edits have answers.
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
- **`kept` lists only parts of what the run had changed that the undo left alone,** with their values then; a later change to a node the run never touched stays too, without being listed. `gone` has the last state of an object that is deleted.
- **An undo puts back everything the run changed, and keeps what somebody else changed later.** It brings back nodes that the run deleted, moves nodes home, and removes nodes that the run made only when nobody else changed them, holds them or put anything inside. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items, and an edit that would make a run full is refused with `run_full`, so every saved run can be undone.
- **Ask `picture().mayUndo` first.** `add` rejects an undo until the server has answered what a closed tab sent. An undo that a closed tab never sent waits for the person, as an edit does. Its stop goes out by itself. A tab can close just before the click: then `add` rejects too, and the undo is on the list as `not kept`. While another tab holds up the device, `mayUndo` is `no device`, because nobody can see what closed tabs left.
- **After a restore, an old request cannot be sent again,** because the number can mean another run. Choose the run in the new list.
- **`picture().you`** is who this page is for the server. It is absent before the first welcome.
