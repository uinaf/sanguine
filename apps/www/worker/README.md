# The restricted host

Serves the website and one shared drawing to approved testers ([#75](https://github.com/uinaf/sanguine/issues/75)). **Keep access restricted.** The [first deployment](https://github.com/uinaf/sanguine/issues/16#issuecomment-8194705249) verified signed-out redirects. [`restricted.test.ts`](../test/restricted.test.ts) runs the Worker in local `workerd` behind HTTPS.

Cloudflare Access must stand in front of the one address. The Worker checks its assertion again before it gives out anything, files too. It answers 503 to everybody while a setting is missing or wrong, and says that the canvas is closed.

Build from the repository root with `SANGUINE_CANVAS_MODE=restricted pnpm --dir apps/www build`.
The default build opens a private drawing on the device. Use a separate origin for the preview.
The build setting selects the client; only the Worker decides who gets in.

`pnpm exec vp test apps/www/test/shared-home` builds the Astro homepage and opens it in
independent browser profiles against the Worker. A local HTTPS proxy stands in for Cloudflare
Access. The room, pass service and cursor relay run in `workerd`.

| Setting           | What it is                                                                       |
| ----------------- | -------------------------------------------------------------------------------- |
| `ORIGIN`          | The only address, such as `https://canvas.example.com`                           |
| `ACCESS_ISSUER`   | `https://TEAM.cloudflareaccess.com`                                              |
| `ACCESS_AUDIENCE` | The audience tag of the Access application                                       |
| `PASS_SECRET`     | At least 32 random bytes that sign the passes                                    |
| `TESTERS`         | Email addresses with commas between them. Keep it out of this repository         |
| `ARTIST_KEY`      | Optional. The key of the model for agents. Without it, "Add agent" says no       |
| `OWNER`           | Optional. The one of `TESTERS` who can remove people and hide marks, on `/owner` |

Set them all as Worker secrets in Cloudflare or with `wrangler secret put NAME --config apps/www/worker/wrangler.jsonc`. Ordinary dashboard variables can disappear on a deploy. Nobody needs to see or keep `PASS_SECRET`: `openssl rand -base64 32 | wrangler secret put PASS_SECRET --config apps/www/worker/wrangler.jsonc` makes it and hands it over, and a new one can replace it at any time. Check the Access policy and the secret names before attaching the hostname.

[`wrangler.jsonc`](wrangler.jsonc) has the bindings `CANVAS`, `CHECKER`, `ENTRANCE` and `ASSETS`. Keep `run_worker_first`: without it, Cloudflare gives the files to anybody. It has no route, so nothing is reachable before an operator adds one.

An account can have 64 active browser profiles. Use an existing browser if a new one gets 429. Profiles expire after 30 days without a visit. A 403 after changing accounts means the browser may still have the previous profile. Sign back into the original account to recover unsent work. Removing just the `__Host-sanguine-profile` cookie starts a new identity that cannot claim the previous one's edits. Clearing site data deletes local work.

| Path                           | For a tester with a profile                                                     |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `GET /`                        | The page, and a profile cookie on the first visit                               |
| `POST /profile/pass`           | A signed pass as plain text. 401: sign in again. 403: no access. 503: ask again |
| `GET /sanguine/canvas/drawing` | The WebSocket of the drawing. It needs that pass, and a new one in time         |
| `GET /presence`                | The WebSocket for cursors and unfinished strokes                                |
| `POST /agents/add`             | Adds an agent near what this person sees. 409: four are here already            |
| `POST /agents/stop`            | Stops the agent with this name as a writer                                      |
| `POST /agents/pause`           | Holds it still for 9 s. 404: not added by this person                           |
| `POST /agents/resume`          | Lets it go on                                                                   |
| `POST /agents/code`            | A code as plain text for an agent of this person. It works once, for 5 minutes  |
| `POST /mcp`                    | Only for MCP clients of a tester, without a profile. It refuses browsers        |
| `GET /owner`                   | Only for the owner: everybody who came, and who is removed. Others get 404      |
| `GET /owner/marks`             | Only for the owner: every mark, and which ones are hidden. Others get 404       |

- **A lost connection keeps its place for 10 seconds.** The entrance holds up to 16 places, 8 per profile. A page that says goodbye frees its place immediately. Another page of the same profile can use a waiting place if the drawing is full. The entrance forgets all places on restart. A returning page still needs a good pass.
- **That time includes getting the pass and opening the socket.** Tabs of one browser take turns asking for passes. After a long outage, some can miss the deadline even if the network comes back in time. They keep their work on the device and try again.
- **A page gives its cursor a random name.** It sends `?stream=UUID` on each connection until the page reloads. A new socket with that name replaces the old socket in the same profile. Another profile may use the same name. It gives no access. Older pages may omit the name.
- **A quiet tab keeps its cursor.** If all eight cursor connections of a profile are taken, a new tab can still draw once it has a place. Its cursor may have to wait for a dead connection to close or expire, up to 10 minutes.
- **An agent is one more writer.** The entrance gives it its own name, pass and connection to the room, and shows its unfinished line to all open pages, like the one of a person. It draws three pictures in free space and leaves. Its first picture is asked for before somebody adds it, so that it can begin at once: one picture waits while people are here. Four can be here at one time. When the model says no, the agent leaves and the page that added it says so. When nobody is here any more, agents leave after five seconds.
- **A model decides what an agent draws,** and its answer can only become pen strokes. It gets no tools, no names and nothing from the drawing. Its address and the limits are in [`limits.ts`](limits.ts). Only the entrance has the key.
- **A person can bring an own agent** over MCP, such as OpenCode. Their page gets a code, and they give it to the agent. `join` takes the code and gives back the name of one run, and `draw` needs that name. There is no session, because one client can share its session between conversations. The code works only for the account whose page made it, and after five wrong codes none works for that account for 5 minutes.
- **On the canvas an own agent is like the others:** the same four places, three minutes, three pictures, Stop, pause and Undo, and it ends when its person is removed. It leaves a minute after its last call. Its name is made of the name of its person.
- **Nothing of the drawing reaches that agent.** It has tools on the computer of its person, so the answers are only fixed texts with numbers, and the name of its own run. What it sends can only become pen strokes, and no message is longer than 32 KB.
- **“Undo” of an agent erases its strokes with one edit** of the person who presses it. A stroke that somebody has moved since is theirs, so it stays. The list has every agent with strokes on the drawing, also after a reload. Agents end when the entrance restarts, and what they saved stays.
- **The entrance and the room both check the passes,** each for itself and with `PASS_SECRET`. With a new secret, open pages get a new pass by themselves and keep their unsent strokes.
- **The owner removes a person on `/owner`,** after a second question. It counts for the whole Access account, with all its browsers and also new ones. First the entrance lets nobody of that account in, then the room stores the removal and hangs up. What they already saw can stay on their screen until they reload, and their strokes stay in the drawing. Unsent strokes stay on their device. If the owner lets them back in, they have their old name, and those strokes are sent.
- **If the room cannot store it, or does not answer in 10 seconds,** the page says so and has a button to try again. Until then the entrance keeps that account out, and its connections are closed. Nothing tries again by itself.
- **The owner hides a mark on `/owner/marks`,** after a second question. The room stores it first and hangs up on everybody, so that nobody gets the ink any more, also not from older entries. Then the entrance saves an edit that empties the mark, and it goes from open pages too. Each of them loads the whole drawing again for it.
- **If that edit is not saved in 10 seconds,** the page says that open pages can still show the mark, and has a button to try again. Trying again is safe. If the drawing does not answer at all, the page says only that, because then it cannot show the list.
- **Hiding deletes nothing.** The entrance keeps the ink to show the mark again. The journal of the room and the backups of Cloudflare have it too. Nobody can delete it for good yet ([#48](https://github.com/uinaf/sanguine/issues/48)). Who made the mark, its place in the log and the time still go to every page.
- **Only a call for a pass answers 401,** and only when nothing but the end of the assertion is wrong: the page is on `ORIGIN`, Access signed the assertion for a tester, and the profile is theirs and has not ended. The answer has no pass and renews nothing. The page keeps its unsent strokes and asks again, so a new sign-in in another tab saves them. This also covers a sign-in that ends while the Worker checks it or signs the pass.
- **Every other refusal is 403, and the page asks no more.** An assertion that has ended still gets 403 for the page, its files and both sockets. The page also stops if a new pass belongs to a different writer. It says “Reload to sign in” and leaves any stored strokes with their original writer.
- **To end the access of a tester without that page,** take them out of `TESTERS` and out of the Access policy. No new request of theirs gets in, and an open connection ends within 10 minutes.
- **The entrance and the page share the [10-second wait](../src/drawing/limits.ts).** The [Worker limits](limits.ts) apply to approved testers. None comes from a load test.

## Keep a copy of the drawing

Do this before a deployment that cannot open the drawing of the version before it.

```sh
ACCESS_TOKEN=$(cloudflared access token -app=https://canvas.example.com) \
  node apps/www/export/main.ts take --from https://canvas.example.com --to ~/private/drawing.json --protocol 6
node apps/www/export/main.ts read ~/private/drawing.json
```

`take` reads the log as a page does, changes nothing in it, and uses one browser profile. `--protocol` is the number in [`protocol.ts`](../../../proto/ts/protocol.ts) of the version that is deployed. It reads the file back before it says that it is done.

The file has every saved entry: the strokes, also erased ones, who drew them as `Visitor-…`, and when. It has no email address. **It belongs to the testers.** Keep it in private storage. `take` refuses a place inside a Git checkout.
