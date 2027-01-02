# The website and its canvas

Serves [the page, the docs](../src/pages) and one shared drawing to everybody. There is no sign-in: a browser gets a profile cookie with its first visit, and that is who somebody is. [`host.test.ts`](../test/host.test.ts) runs the Worker in local `workerd` behind HTTPS, and [`home.test.ts`](../test/home.test.ts) opens the built page on it.

Build from the repository root with `pnpm --dir apps/www build`.

| Setting           | What it is                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `ORIGIN`          | The only address, such as `https://canvas.example.com`                                   |
| `PASS_SECRET`     | At least 32 random bytes that sign the passes                                            |
| `ARTIST_KEY`      | Optional. The key of the model for agents. Without it, "Add agent" says no               |
| `OWNER`           | Optional. The email address of the one who can remove people and hide marks, on `/owner` |
| `ACCESS_ISSUER`   | `https://TEAM.cloudflareaccess.com`. Without it or the next one, nobody can use `/owner` |
| `ACCESS_AUDIENCE` | The audience tag of the Access application                                               |

Without the first two, or with a wrong setting, it answers 503 to everybody and says that the canvas is closed.

Set them all as Worker secrets in Cloudflare or with `wrangler secret put NAME --config apps/www/worker/wrangler.jsonc`. Ordinary dashboard variables can disappear on a deploy. Nobody needs to see or keep `PASS_SECRET`: `openssl rand -base64 32 | wrangler secret put PASS_SECRET --config apps/www/worker/wrangler.jsonc` makes it and hands it over, and a new one can replace it at any time.

[`wrangler.jsonc`](wrangler.jsonc) has the bindings `CANVAS`, `CHECKER`, `ENTRANCE` and `ASSETS`. It has no route, so nothing is reachable before an operator adds one. The Worker is called `sanguine-restricted` because the live drawing is stored under that name.

**Cloudflare Access stands only in front of `/owner` and everything below it.** The Worker checks its assertion again there. All others get 404.

A profile ends 30 days after the last visit. Removing the `__Host-sanguine-profile` cookie makes a new person, who cannot claim the edits of the one before. Clearing site data also deletes strokes that were not sent yet.

| Path                           | For a browser with a profile                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                        | The page. A removed visitor gets 403                                                                                       |
| `POST /profile/pass`           | A signed pass. The first request sends `Sanguine-Visit: 1` to get or renew the profile cookie. 403: reload. 503: ask again |
| `GET /sanguine/canvas/drawing` | The WebSocket of the drawing. It needs that pass, and a new one in time                                                    |
| `GET /presence`                | The WebSocket for cursors and unfinished strokes                                                                           |
| `POST /agents/add`             | Adds an agent near what this person sees. 409: four are here already. 429: too many just now                               |
| `POST /agents/stop`            | Stops the agent with this name as a writer                                                                                 |
| `POST /agents/pause`           | Holds it still for 9 s. 404: not added by this person                                                                      |
| `POST /agents/resume`          | Lets it go on                                                                                                              |
| `POST /agents/setup`           | Prepare a terminal command for this visitor. This gives no drawing rights                                                  |
| `POST /agents/connect`         | Invite a client that has listed the tools. The invitation works once, for 5 minutes                                        |
| `POST /mcp`                    | For MCP clients, without a profile. It refuses browsers                                                                    |
| `GET /owner`                   | Only for the owner: everybody who is here and the latest 200                                                               |
| `GET /owner/marks`             | Only for the owner: every mark, and which ones are hidden                                                                  |

- **A lost connection keeps its place for 10 seconds.** The entrance holds up to 16 places, 8 per profile. A page that says goodbye frees its place immediately. Another page of the same profile can use a waiting place if the drawing is full. The entrance forgets all places on restart. A returning page still needs a good pass.
- **Who comes to a full canvas watches.** The pass for that page has no right to edit. It sees strokes and cursors, and says “Full · Watching”. Up to 50 can watch. When a place becomes free, the one who has watched for longest gets it without a reload.
- **That time includes getting the pass and opening the socket.** Tabs of one browser take turns asking for passes. After a long outage, some can miss the deadline even if the network comes back in time. They keep their work on the device and try again.
- **A page gives its cursor a random name.** It sends `?stream=UUID` on each connection until the page reloads. A new socket with that name replaces the old socket in the same profile. Another profile may use the same name. It gives no access. Older pages may omit the name.
- **A quiet tab keeps its cursor.** If all eight cursor connections of a profile are taken, a new tab can still draw once it has a place. Its cursor may have to wait for a dead connection to close or expire, up to 10 minutes.
- **An agent is one more writer.** The entrance gives it its own name, pass and connection to the room, and shows its unfinished line to all open pages, like the one of a person. It draws three pictures in free space and leaves. Its first picture is asked for before somebody adds it, so that it can begin at once: one picture waits while people are here. Four can be here at one time. When the model says no, the agent leaves and the page that added it says so. When nobody is here any more, agents leave after five seconds.
- **A model decides what an agent draws,** and its answer can only become pen strokes. It gets no tools, no names and nothing from the drawing. Its address and the limits are in [`limits.ts`](limits.ts). Only the entrance has the key.
- **To bring your own agent**, run the setup command in a terminal. Keep it out of chat. OpenCode sends a private header when it lists the tools. The page can then invite that client. `join` takes no arguments and returns a run name. `draw` needs both the name and the same client header.
- **On the canvas an own agent is like the others:** the same four places, three minutes, three pictures, Stop, pause and Undo, and it ends when its person is removed. It leaves a minute after its last call. Its name is made of the name of its person.
- **Nothing of the drawing reaches that agent.** It has tools on the computer of its person, so the answers are only fixed texts with numbers, and the name of its own run. What it sends can only become pen strokes, and no message is longer than 32 KB.
- **“Undo” of an agent erases its strokes with one edit** of the person who presses it. A stroke that somebody has moved since is theirs, so it stays. The list has every agent with strokes on the drawing, also after a reload. Agents end when the entrance restarts, and what they saved stays.
- **The entrance and the room both check the passes,** each for itself and with `PASS_SECRET`. With a new secret, open pages get a new pass by themselves and keep their unsent strokes.
- **The owner removes a person on `/owner`,** after a second question. It counts for one browser: who clears its cookies is somebody new. First the entrance lets that browser in no more, then the room stores the removal and hangs up. What they already saw can stay on their screen until they reload, and their strokes stay in the drawing. Unsent strokes stay on their device. If the owner lets them back in, they have their old name, and those strokes are sent.
- **If the room cannot store it, or does not answer in 10 seconds,** the page says so and has a button to try again. Until then the entrance keeps that browser out, and its connections are closed. Nothing tries again by itself.
- **The owner hides a mark on `/owner/marks`,** after a second question. The room stores it first and hangs up on everybody, so that nobody gets the ink any more, also not from older entries. Then the entrance saves an edit that empties the mark, and it goes from open pages too. Each of them loads the whole drawing again for it.
- **If that edit is not saved in 10 seconds,** the page says that open pages can still show the mark, and has a button to try again. Trying again is safe. If the drawing does not answer at all, the page says only that, because then it cannot show the list.
- **Hiding deletes nothing.** The entrance keeps the ink to show the mark again. The journal of the room and the backups of Cloudflare have it too. Nobody can delete it for good yet ([#48](https://github.com/uinaf/sanguine/issues/48)). Who made the mark, its place in the log and the time still go to every page.
- **After a 403 the page asks for no more passes.** It says “Reload to go on”. It does the same when a new pass belongs to somebody else, because another tab has a new cookie, and leaves its unsent strokes with the writer who drew them.
- **The entrance and the page share the [10-second wait](../src/drawing/limits.ts).** The [Worker limits](limits.ts) apply to everybody.

## Keep a copy of the drawing

Do this before a deployment that cannot open the drawing of the version before it.

```sh
node apps/www/export/main.ts take --from https://canvas.example.com --to ~/private/drawing.json --protocol 7
node apps/www/export/main.ts read ~/private/drawing.json
```

`take` reads the log as a page does, changes nothing in it, and uses one browser profile. `--protocol` is the number in [`protocol.ts`](../../../proto/ts/protocol.ts) of the version that is deployed. It reads the file back before it says that it is done.

The file has every saved entry: the strokes, also erased ones, who drew them as `Visitor-…`, and when. It has no email address. **It belongs to the people who drew it.** Keep it in private storage. `take` refuses a place inside a Git checkout.
