# @sanguine.build/access

Signs and reads passes, and says what a pass allows. **We store no users.** The backend of your app knows who somebody is, and signs a pass for one canvas and a short time.

**Not on npm yet.** Rooms check signed passes on this computer, and on [Cloudflare without agents](../cloudflare/README.md#passes). Other network access still waits for [#47](https://github.com/uinaf/sanguine/issues/47). No name here is frozen.

```ts
import { signAgentPass, signPass } from "@sanguine.build/access";

const pass = await signPass({
  secrets: [secret],
  url: "https://canvas.example.com",
  canvas: "plan",
  person: { id: "ada", name: "Ada" },
  can: ["view", "edit"],
});

const forPlanner = await signAgentPass({
  secrets: [secret],
  from: pass,
  agent: { id: "planner", name: "Planner" },
});
```

- **`url` is the server of the canvas.** `signPass` asks it for the history and the position of the canvas, each time, and waits 10 seconds at most. When it does not answer, there is no pass, and `signPass` throws `CannotSign`. A canvas with the name `.` or `..` has no address, so this does not work for it. The local server does not expose this endpoint.
- **A pass has the position at which it was signed.** A restore starts a new history. A removal ends every older pass of the person. A backend that asks the server by itself gives `history` and `position` instead of `url`.
- **Sign for an agent from a new pass of its person.** The pass of the agent copies the position, so whatever ends the one ends the other. After a Stop, sign for this agent only when a person asks.
- **A pass lasts 10 minutes,** or up to an hour with `lastsSeconds`. When you take a permission away and tell nobody, the old pass keeps it until then. The clock of your backend may be a minute ahead, so by the clock of the server a pass can live up to 61 minutes.
- **An agent may do something only when its own set and the set of its person each allow it.** With `can`, you give it fewer permissions than its person has. An agent with `edit` for a person with `suggest` leaves suggestions and changes nothing. The pass carries one set for both. So when the two reach a run or a published page through different permissions, the agent may not start or stop the run, or take back the page.
- **The pass of an agent ends with the pass that it was made from,** at the latest.
- **When a pass ends, the answers to edits that were sent come with the next pass.** The edits stay open until then. Somebody who was removed gets no next pass, so the server must tell them before it closes their connection (S5, [#48](https://github.com/uinaf/sanguine/issues/48)).
- **The secret** has at least 32 bytes and stays on your servers. `openssl rand -base64 32` makes one. To change it, put the new one first and keep the old one behind it for an hour.
- **A pass is not encrypted.** Whoever has it can read the names in it, and can use it until it ends.

## Permissions

| Permission | For                                                                                  |
| ---------- | ------------------------------------------------------------------------------------ |
| `view`     | Every pass has it. It reads everything on the canvas                                 |
| `comment`  | Comments                                                                             |
| `suggest`  | Suggestions. Whoever has `edit` can leave them too                                   |
| `edit`     | Changes, own drags, holds, artifacts, and the undo of a run. An agent takes no holds |
| `approve`  | To accept or decline what others suggest                                             |
| `export`   | To take the canvas or an artifact out                                                |
| `admin`    | People, settings, and deleting a version                                             |

Apart from `view`, and from `edit` for suggestions, **no permission contains another one.** `admin` alone cannot edit. Any permission above `view` can start a run. Everybody can stop their own runs, and those of others with `edit` or `admin`.

A pass is a JWT, signed with HMAC SHA-256 by [`jose`](https://github.com/panva/jose). Every limit is in [`src/limits.ts`](src/limits.ts).

`/inside` is for our own servers. It holds the pass of one connection, asks the page for a new one a minute before the end, and reads the question that `signPass` sends.
