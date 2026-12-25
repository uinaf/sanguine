# @sanguine.build/access

Signs and reads passes, and says what a pass allows. **We store no users.** The backend of your app knows who somebody is, and signs a pass for one canvas and a short time.

**Not on npm yet, no server asks for a pass yet, and no name here is frozen** ([#47](https://github.com/uinaf/sanguine/issues/47)).

```ts
import { signAgentPass, signPass } from "@sanguine.build/access";

const pass = await signPass({
  secrets: [secret],
  canvas: "plan",
  history,
  version,
  person: { id: "ada", name: "Ada" },
  can: ["view", "edit"],
});

const forPlanner = await signAgentPass({
  secrets: [secret],
  from: pass,
  agent: { id: "planner", name: "Planner" },
});
```

- **`history` and `version` come from the server of the canvas.** `version` is the position of the canvas at the moment when you sign, so ask for it again for each pass. A restore starts a new history. A removal ends the passes of that person with a lower position. The call that asks for both is not built yet.
- **Sign for an agent from a new pass of its person.** The pass of the agent copies the position, so whatever ends the one ends the other.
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
