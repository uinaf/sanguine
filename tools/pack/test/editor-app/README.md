# An app with the editor

A planning board of somebody else: the editor of `@sanguine.build/react/editor`, with a card, a theme and a button of its own. It uses only what an installed package gives.

```sh
npm install
npm start
```

- `http://localhost:4000/` draws without a room. `npx vite build` makes static files that do the same with no server.
- `/?room=drawing` opens the room of `server.ts`. Open it in two browser profiles.
- `&other=second` adds buttons that change the room and the pass while the page is open.
- `&presence=ADDRESS` also shows cursors and unfinished strokes. `server.ts` has no such address.
- The card stays in its page, also in a room.

[`test/journey.ts`](test/journey.ts) uses the app in a browser: `drawAlone`, `drawTogether` and `watchDrawing`.
