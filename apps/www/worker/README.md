# The restricted host

Serves the regular build of the website and one shared drawing to approved testers ([#664](https://github.com/uinaf/sanguine/issues/664)). **It is not for the public, and nobody has run it on a real account.** [`restricted.test.ts`](../test/restricted.test.ts) runs it in local `workerd` behind HTTPS.

Cloudflare Access must stand in front of the one address. The Worker checks its assertion again before it gives out anything, files too. It answers 503 to everybody while a setting is missing or wrong.

| Setting           | What it is                                                               |
| ----------------- | ------------------------------------------------------------------------ |
| `ORIGIN`          | The only address, such as `https://canvas.example.com`                   |
| `ACCESS_ISSUER`   | `https://TEAM.cloudflareaccess.com`                                      |
| `ACCESS_AUDIENCE` | The audience tag of the Access application                               |
| `TESTERS`         | Email addresses with commas between them. Keep it out of this repository |

[`wrangler.jsonc`](wrangler.jsonc) has the bindings `CANVAS`, `CHECKER`, `ENTRANCE` and `ASSETS`. Keep `run_worker_first`: without it, Cloudflare gives the files to anybody. It has no route, so nothing is reachable before an operator adds one.

| Path                           | For a tester with a profile                                             |
| ------------------------------ | ----------------------------------------------------------------------- |
| `GET /`                        | The page, and a profile cookie on the first visit                       |
| `POST /profile/pass`           | A signed pass as plain text. 403: no access. 503: ask again             |
| `GET /sanguine/canvas/drawing` | The WebSocket of the drawing. It needs that pass, and a new one in time |
| `GET /presence`                | The WebSocket for cursors and unfinished strokes                        |

- **The entrance checks the passes, and the room does not.** `@sanguine.build/cloudflare` takes no passes, and a room refuses them for the network until [#48](https://github.com/uinaf/sanguine/issues/48). So nobody can be removed for good yet.
- **To end the access of a tester,** take them out of `TESTERS` and out of the Access policy. No new request of theirs gets in, and an open connection ends within 10 minutes.
- **Every limit is in [`limits.ts`](limits.ts).** None comes from a load test.
