# @sanguine.build/server

Runs canvases on your own computer: one process, one port and one file. For trying things out and for the starter, and not for the internet.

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
- **The canvas `plan` is at `/sanguine/canvas/plan`,** as a WebSocket. The name is written with `encodeURIComponent`.
- **`port` is 4000, and `file` is `.sanguine/canvas.db`,** when you name no other. Put `.sanguine/` in your `.gitignore`.
- **Ctrl+C stops it.** Pages keep what is not saved yet and send it to the next server. A second Ctrl+C ends it at once, and what is saved stays too.

## Who can come in

**There is no login. Everybody who opens the page is one person, `you`.** So it listens only on `127.0.0.1` and `::1`. It answers only when the browser asks for `localhost` or one of these two addresses, and it takes a WebSocket only from a page of its own, for a canvas and for Vite. Do not put a proxy or a tunnel in front of it.

## The file

**Only one server can have a file open.** A second one is refused with a sentence. While the server runs, other programs such as `sqlite3` cannot read the file either.
