# @sanguine.build/room

Holds the open canvases of one server. It decides edits in groups, stores them, and only then says "saved".

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

`openRooms` starts the rooms. The host brings the journal, the clock, the connections and `nextTurn`. That lets it read its other connections before the room goes on with a busy one. It also brings `newMark`, eight random bytes from a secure source. The room gives them to a page and gets them back, so it knows what arrived ([W5](../../docs/rules.md)). At most 32 KiB are on their way to a page that has not confirmed them, and 1 MiB while it opens the canvas. Answers to its edits come on top, at most 64. 16 pages have the larger one at once. A host with less memory gives smaller numbers in `windows` and `memory`. `smallHost` has both for one canvas in 128 MB, and `coreBytes` for `openCore`. A page that is silent for 10 seconds has to connect again. It needs the Node versions that [`packages/journal/package.json`](../journal/package.json) names in `engines`.

## End access

Only the trusted backend calls `rooms.endAccess(canvas, { personId, endsRuns, by, requestId })`. Stop signing for the person before removal (`endsRuns: true`). For fewer permissions use `false` and sign the replacement at the returned history and position. Use 16 random bytes for each request and keep them for every retry.

In a cluster, the host routes the call to the current owner first. A healthy owner settles work in its room. Only if delivery fails may the host call `rooms.endAccess(canvas, request, "owner_unreachable")` on a fallback server to take the claim. A reply of `not_yet` or `out_here_only` means the owner was reachable. The fallback serves visitors after the removal commits while the caller waits for the old claim to expire (S3).

Only `stored` confirms the change. Retry `not_yet` and `out_here_only` with the same request after recovery. `out_here_only` means that this server has shut the person out of a read-only canvas. A restart can forget that local decision. Reuse of an id with a different person, actor or operation rejects that call. Once the log drops the entry, repeating the request ends access again ([S16 and S17](../../docs/rules.md)).

The room indexes request ids while replaying and storing entries. A snapshot keeps the pass boundary alone. The first lookup fills any missing prefix from the retained log, outside the save deadline. A read-only room admits visitors without waiting for the index. A new removal shuts the person out locally before looking through older entries. If the lookup fails, the room stays readable and the next call resumes the lookup. Only the matching request in the current history clears that shut-out early.

Retrying an old removal on a read-only canvas can temporarily shut out a person who has since regained access. If the lookup fails, the shut-out lasts until a matching retry succeeds or the local decision expires.

Artifact sends carry no identity. While a removal waits, every artifact door pauses. After a new entry, obtain a new door and check the caller's pass again.

## Review a change

Set `requireAgentApproval: true` on `openRooms` to refuse direct agent changes. Set it on `openReview` too so `canEdit()` reports that policy to agents.

For a private canvas with one node, import `openReviewSubject` and `openReview` from `@sanguine.build/room/review`. The [incident example](../../examples/review/incident.ts) saves a create and then an update. Only the trusted host writes the subject. Each save returns the confirmed node and revision. Closing the process or page discards this canvas.

Use [`openReview`](src/review.ts) once per canvas history. Read each target's type and last confirmed write position from the same copy that supplied the change. Include moves and undo. Return `undefined` for a deleted node. Use a position that increases even when someone puts a field back the way it was.

Call `forPass` with the current verified pass for each request. Never take a pass object from a page. `moment` gives the current time in milliseconds and the position of the last removal for that person. Discard the review when the room closes or the history changes. Suggestions and decisions live in memory.

`suggest` takes the same changes as `edit`. For a delayed submission, `prepare` captures the versions now and returns a function that submits once. Only a different person with `approve` can call `approve(id)` or `decline(id)`. Agents cannot decide. Approval records a decision. It grants no write permission and applies no edit. Call `read(id)` for the current status. A change to any target makes an open or accepted suggestion `outdated`, even if another target stayed the same.

**While its claim is not sure, a room is quiet** ([O3, O7](../../docs/rules.md)). `Kept.mayShow` of the host decides that, and the room asks it right before each message. A quiet room keeps its connections, goes on saving and tells a page after 2 seconds why its edits wait. After 30 seconds it sends its pages away, and it speaks again as soon as the claim is extended.

**For the server's drag relay, turn `dragBytes` in [`src/budget.ts`](src/budget.ts).** The shared drawing editor sends up to 32 marks in one drag message (W9 in [the rules](../../docs/rules.md#11-what-is-on-its-way-to-a-reader)). `dragBytes` is what all drags of one round (60 ms) may send to one reader. 8 KiB are 32 small messages, so 100 separate small drags on a Node server take four rounds, or about 240 ms. With 16 KiB it takes two. The window has to grow with it, because an edit must still fit behind a full round: `windows.bytes` then needs 38,144 or more, and the room refuses a smaller one when it starts. Above 112 connections `dragRoomBytes` is the smaller limit, 896 KiB for all readers together. A higher one costs the server time in each round. The host cannot set these two yet.

**When a saved entry stops the core, the canvas can only be read** ([R4](../../docs/rules.md)), and `report` names the entry. After the repair, open it again. The pages connect again by themselves:

```ts
process.on("SIGHUP", () => void rooms.reopen("Plan"));
```

With `snapshots`, the room also takes snapshots of a canvas ([P1, P2, P7](../../docs/rules.md)). The host brings their journal and a check that runs in another core, such as [`@sanguine.build/checker`](../checker/README.md). One canvas of a server takes or checks at a time. Below the log limit, stored edits trigger this work. After a failure the default pause doubles from one minute up to an hour. The host can supply its own pause. `report` hears of each kind of failure once. After two wrong verdicts the room takes no more snapshots until the operator calls `allowSnapshots` of the journal. It opens a canvas from the newest usable snapshot ([P8](../../docs/rules.md)).

When the entries or bytes since the newest checked snapshot reach `longestLog`, new edits wait until a checked snapshot brings the log below both thresholds ([P11](../../docs/rules.md)). Stop and undo can take the log past either threshold. The first waiting edit requests a snapshot. While edits wait, the room caps the pause after a failure at one minute. It can still wait for another canvas to release the shared place or for storage. `note` hears when saving resumes.
