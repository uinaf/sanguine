# @sanguine.build/server

Runs canvases on your own computer: one process, one file, and one port for each person. For trying things out and for the starter, and not for the internet.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

```ts
import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";
import { Plan } from "./plan.ts";

await startLocalServer({
  canvases: [Plan],
  page: (server) =>
    createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
});
```

- **`page` answers everything that does not begin with `/sanguine/`.** It gets a server that hands it only the WebSockets for the page. Without that, Vite opens a second port, on all addresses of your computer. Without `appType: "mpa"`, Vite answers a missing file with your page.
- **`core.wasm` goes to the page with brotli or gzip,** when the browser takes it so. This works with the dev server of Vite. A page that you have built brings its own files, so [compress them there](../core/README.md#send-it-compressed).
- **The canvas `plan` is at `/sanguine/canvas/plan`,** as a WebSocket. The name is written with `encodeURIComponent`.
- **`port` is 4000, and `file` is `.sanguine/canvas.db`,** when you name no other. Put `.sanguine/` in your `.gitignore`.
- **`storage` saves in another place than a file:** `storage: postgres(pool)`, with `postgres` from `@sanguine.build/journal/postgres`. [The journal](https://github.com/uinaf/sanguine/blob/main/packages/journal/README.md#postgres) says how to set the pool. When the pool says nothing of `connectionTimeoutMillis`, it gets 10 seconds, also for your own use of it. You end the pool after the server. Run only one server on a database: while it has a canvas, that canvas does not open on a second one ([#76](https://github.com/uinaf/sanguine/issues/76)). [A journal of your own](https://github.com/uinaf/sanguine/blob/main/packages/journal/README.md#a-journal-of-your-own) fits too.
- **Ctrl+C stops it.** Pages keep what is not saved yet and send it to the next server. A second Ctrl+C ends it at once, and what is saved stays too.
- **When the disk is almost full, saving stops and reading goes on.** The command says once when less than a tenth of the disk is left, but not above 1 GiB and not below 128 MiB. On a small disk that can be only minutes before saving stops: one person who writes with agents at full speed fills 96 MiB in about 25 minutes. Below 32 MiB edits wait on the pages, and the page says why. A large edit can wait until 40 MiB are free. So a disk of 32 MiB or less saves nothing. The canvas stays open, and new pages can read it. The command says that once, and once more when saving goes on. When another program takes the last 32 MiB too, the canvas closes after about half a minute, because the server has to write every second that the canvas is still its own. It opens again by itself when there is space, and nothing is lost.
- **Postgres does not tell how much space it has.** So there is no early word and no reserve. When its disk is full, edits wait, and the command and the pages say why. After about a minute the canvas also closed when we tried it, because Postgres could not store the claim any more. With space again, everything was saved within 2 seconds. When Postgres finds no space for its own log (`pg_wal`), it stops, and it does not start on the full disk. The pages then only say that the server is quiet, and later that there is no connection. Make space and start Postgres again: this server goes on by itself, and nothing is lost. Watch the disk of your database yourself.
- **`/inside` is for our own packages.** It has `openLocalServer`, which prints nothing and handles no signals; `Refusal` for what the person can put right, and the words that the command prints.
- **`/agents` is for a host of our own that is not this server.** It runs agents beside a room, with their tabs, and loads neither `ws` nor the HTTP server or SQLite of Node.

## Agents

Set `requireAgentApproval: true` on `startLocalServer` to refuse direct agent changes on all its canvases. The server sets the same option on its review book. If you open a separate book with `openReview`, set it there too.

An outside agent can POST `{ run, changes, why }` to `/sanguine/canvas/plan/tools/suggest`. Use the same changes and fresh references as for `edit`. The reply gives one ID for the whole proposal. Give that ID to a different person named in `people`. With only the default person, nobody can decide.

In the trusted host, call `await server.review("plan", "Ben", id)` to show Ben the proposal. Treat its text as untrusted data. On Ben's decision, pass `"approve"` or `"decline"` as the fourth argument. Keep this call out of agent tools. Approval records a decision and changes nothing on the canvas. A new write to a target makes the proposal outdated, even if the value comes back.

The room keeps up to 128 proposals of 64 KiB each, including decided ones. Closing the room or restarting the server discards them. `finish` reports saved changes separately from proposals waiting when the run began to close. A repeated call reports that same count, even after a decision.

For an agent that can leave work for a reviewer, use [`editOrSuggest`](src/suggest.ts) from `@sanguine.build/server/agents`. Give it the agent canvas, a `read` function that makes the changes from the latest nodes, the run's `stopped` signal, a `note` and the agent's [review](../room/README.md#review-a-change).

With `requireAgentApproval` on the review or a suggest-only pass, it proposes the changes immediately. Otherwise it waits for the longest reported hold and reads again. Without a list of holders it waits four seconds. After three held refusals it returns `suggested` with the suggestion and the last list of holders. It never retries an uncertain save.

```ts
const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (canvas, stopped) => {
    for (const { id } of canvas.list(Task)) {
      stopped.throwIfAborted();
      const task = canvas.get(Task, id);

      if (task !== undefined) {
        const answer = await canvas.edit(Task.update(task, { week: task.week + 1 }));
        if (answer.status !== "saved") console.log(`Skipped ${id}: ${answer.message}`);
      }
    }
  },
});

await startLocalServer({ canvases: [Plan], agents: [planner] });
```

- **An agent begins only when a page of this server asks for it:** `POST /sanguine/agents/Planner`. The answer is 202, or 409 while it still works. `GET /sanguine/agents` has `name`, `task`, `canvas`, `isWorking` and `run` of each agent, for your buttons and for a page that was loaded again. `run` is the number of the run that it works on, or `null`. A run that is open and that no agent has there was cut off, by a crash for example. It lists the agents of all canvases, so show only those of yours; `useAgents()` keeps only those of its canvas. After a crash, no agent goes on by itself.
- **Agent discovery assumes one origin.** The page fetches `/sanguine/agents` relative to its own origin. It must be served by this server; a page from another origin cannot discover or start its agents.
- **It works in this process, on the same canvas as the pages.** Its edits carry its name, and `you` as the person behind it. The command prints how it ended, what was refused and what it returned.
- **Let the person start it only when `saveState().waiting` is 0.** Otherwise the agent does not see the newest edits of that page.
- **An agent cannot overwrite what it has not seen.** If someone changes the week between `get` and `edit`, the edit can return `changed`. The sample skips that task and prints why. To retry, read the task again and calculate the new week from that value.
- **Ctrl+C ends `stopped`, and `edit` fails from then on.** An agent has two seconds to end. After that, the server ends without it. Only a loop without `await` can hold it up.
- **The canvas keeps each run:** when it began, with the `task` as its name, and how it ended. That is `finished`, `failed` after an error, or `stopped` after Ctrl+C or a stop on the page. An error that `run` throws because of the stop does not change that. After a crash, the end is missing. A `task` has at most 128 bytes.
- **On a full disk a run ends after a minute.** The command says why and how many edits were saved. What it sent before and its end are saved as soon as there is space, in this order. When the server stops first, the run stays open, and a person can stop or undo it later.
- **A person stops or undoes a run on the page,** and the server needs no call for it. `stopped` ends then too, and `edit` fails from then on. After two seconds the agent counts as ended, also when it does not listen, so the person can ask again.
- **A restore ends the run** even if its start is still on the canvas. When the agent learns of the restore, `stopped` ends with the reason `restored`. Calls to `get`, `list` and `leftOut` throw, so the old run cannot read the new canvas. Pass `stopped` to any service you call, so it can stop too.
- **On a canvas that can only be read, no agent works** ([R4](../../docs/rules.md)). One that starts there fails and says why. One that works gets `stopped` with the reason `read_only`. What it has sent waits until the operator has repaired the canvas, and then its run ends as `failed`. Until then it counts as working. When the server ends before the repair, the end of the run is missing, as after a crash.
- **An undo puts back everything that the run changed and nobody changed later,** including fields, places, points, created nodes and deleted nodes. It keeps what others wrote later and says why. A run is refused whole when its undo would go above 4,194,304 bytes or 20,400 items; an edit that would make a run full is refused with `run_full`, so every saved run can be undone.

## Agents of other programs

A program on this computer can work on a canvas too, with five calls. Each is a `POST` with JSON and answers with a text for a model.

```sh
curl http://localhost:4000/sanguine/canvas/plan/tools/start \
  -H 'content-type: application/json' \
  -d '{"agent":"Claude","task":"Move every task one week later"}'

curl http://localhost:4000/sanguine/canvas/plan/tools/read \
  -H 'content-type: application/json' \
  -d '{"run":"<run from start>","type":"task","where":{"title":"Paint"},"place":true}'

curl http://localhost:4000/sanguine/canvas/plan/tools/edit \
  -H 'content-type: application/json' \
  -d '{"run":"<run from start>","changes":[{"update":"<ref from read>","set":{"week":2}}]}'
```

Replace the words in `<...>` before sending.

| Call      | Gets                                                    | Answers                                                          |
| --------- | ------------------------------------------------------- | ---------------------------------------------------------------- |
| `start`   | `agent`, `task`                                         | The name of the run, the types of node and what each field takes |
| `read`    | `run`, `type`, and `where`, `nodes`, `after` or `place` | At most 200 nodes, with short ids such as `n12`                  |
| `edit`    | `run`, `changes`: each a `create`, `update` or `remove` | All of it is saved, or nothing and why                           |
| `suggest` | `run`, `changes`, `why` (up to 128 bytes)               | One proposal ID for a person to review                           |
| `finish`  | `run`                                                   | Saved changes, proposals and unknown outcomes                    |

- **A refusal has the status 409, and says what to do now.** A call with a wrong form has 400.
- **Each change has one form:** `{"create":"<type>","as":"<name>","set":{...}}`, `{"update":"<ref>","set":{...}}` or `{"remove":"<ref>"}`. Fields, `x`, `y`, `width`, `height` and `parent` go in `set`.
- **People see the run and can stop it.** An undo of the whole run works also when it made, moved or removed nodes; it keeps what people changed later.
- **After a person stops a run, `start` names that Stop.** Undoing an open run also stops it. Undoing a stopped run keeps the original Stop. Undoing a finished or failed run adds no Stop.
- **Ask the person before sending `after_stop` with that name.** The server remembers the last 1,000 acknowledgments. It can ask again after a restart or when it forgets an acknowledgment. The log still determines which Stop counts. Any local program can acknowledge it. Acknowledgment never replaces a pass check.
- **A Stop counts for one canvas, one person and one name of an agent.** An agent in your server with the same name and person shares it.
- **After a restore, every open run ends.** A restore gives the canvas a new history id, so the names of older runs and Stops fit nothing in it. A Stop that the restore took away is forgotten.
- **Copying an older file back by hand is no restore.** It keeps the history id. Names from before the copy can then fit something newer, so end every agent first.
- **If `start` times out, ask the person to check the runs.** A run can appear even if the agent never got its name.
- **If an edit says "Not known", report that its outcome is uncertain.** Do not send it again. A `read` can say `busy` while the edit waits for an answer. Even if a later read shows the requested values, another writer could have saved them.
- **Each new node has a name (`as`).** The same name in one run makes no second node.
- **Each HTTP row looks like this:** `["n1","task",{"title":"Paint","week":1},"n1.…"]`. The first value is for `read.nodes` and `read.after`. The second names the type. The third gives the fields, including position and size when you ask for `place: true`, and the parent of a node inside another.
- **Read with `place: true` before moving, resizing or removing a node, or giving it another parent.** Removing it deletes its position and size too. If you read only the fields afterward, the new reference lets you edit only those fields.
- **Use the last value (`ref`) for `update`, `remove` or `parent`.** Copy it in full. Each row replaces that node's previous reference, even when the values are identical. A stale reference refuses the whole call. Read again and decide again. After a save or an uncertain outcome, read each affected node before editing it again.
- **If a hold blocks an edit,** the tool waits up to 10 seconds without repeating it. Other runs can keep working. The refusal can name up to eight submitted nodes that were held. Others may have been held too. Read each target again with its type before deciding what to edit.
- **A `changed` refusal can show new rows.** Each row shows current values in the same columns as the last read and gives a fresh reference. A row that includes position and size also lets you move, resize or remove the node. Read the other nodes listed in the refusal separately, even if their values look unchanged. Then reconsider the edit.
- **The text of the canvas stands between marks,** and the answer says that it is data. This does not make a model safe from what a card says.
- **After 30 minutes without a call or at shutdown, the server asks to end the run as `failed`.** If `finish` cannot confirm the end within two seconds, it says so. While the server is running, it keeps the request for up to 30 seconds and tries at most three times. If the server shuts down, the canvas becomes read-only or the end never reaches the log, the run can stay **not finished**.

## Who can come in

**There is no login. Everybody who opens the page is one person, `you`.** To try things out as several people, name them:

```ts
await startLocalServer({ canvases: [Plan], people: [{ name: "Ada" }, { name: "Ben" }] });
```

- **Each person has a port:** Ada 4000, Ben 4001. Open both pages in one browser. If one port is taken, the server does not start.
- **The name is the author of what this person changes.** An agent works for the person whose page asked for it. While it works for Ada, Ben cannot start it.
- **The names protect nothing.** Everybody at this computer can open every page.
- **A canvas without signed passes cannot keep a removed person out.** The app must refuse them itself when they come back.
- **You can change the names and their order.** The browser keeps the unsaved edits of whoever had the port before. It does not show or send them, until that person has the port again.

The server listens only on `127.0.0.1` and `::1`. It answers only when the browser asks for `localhost` or one of these two addresses, and it takes a WebSocket only from a page of its own, for a canvas and for Vite. Do not put a proxy or a tunnel in front of it.

## The file

**Only one server can have a file open.** A second one is refused with a sentence. While the server runs, other programs such as `sqlite3` cannot read the file either.
