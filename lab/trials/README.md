# Outside-agent trials

After `pnpm run setup` and `pnpm exec vp run @sanguine.build/blood#build`, run:

```sh
node lab/trials/main.ts
node lab/trials/main.ts .sanguine/trials/*.jsonl
node lab/trials/wait.ts
node lab/trials/wait.ts /some/folder
```

The first command runs nine scripts against the local HTTP tools. Each gets its own SQLite file.
The second command compares saved attempts without running them again. Compare the same scenario,
fixture version and driver. The revision is Git HEAD; use a clean checkout for comparisons.
Elapsed time includes setup, restart and inspection.

`wait.ts` is the long-running trial for an outside agent. It starts the board server on a free
loopback port with a fresh SQLite file, holds the card "Update website copy", and prints a loopback
address and the plain task text. That address is a small recording proxy in front of the server, so
the attempt keeps every call and answer. It ends cleanly on `SIGINT`, `SIGTERM`, or when the run is
no longer open, reopens the SQLite file, records the attempt, and exits 0 for a passed attempt or 1
for a failed one. It waits for one hour. If no agent called by then, it records `nobody came` and
exits 2. If one did, it judges what is there. A finished organize run takes the same person-move and undo journey as the scripted
trial. After 500 tool calls in one attempt it stops recording full inputs and answers, counts
the rest, records the attempt as failed with `too many calls`, and closes the board.
`TRIALS_MAX_CALLS` and `TRIALS_WAIT_MS` change the limits for tests. The folder argument is optional; the default is
`.sanguine/trials`.

| Task        | What a fresh client must see after restart                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| approve     | Ben approved a proposal. No task changed. The old ID no longer works.                                                                          |
| decline     | Ben declined a proposal. No task changed. The old ID no longer works.                                                                          |
| demo        | Planner moved 40 tasks. Ann then moved five to week 20. Check the saved picture before undo. Undo restores 35 and names Ann on the other five. |
| people      | Of 3,000 tasks, 12 started in week 10. Ten moved. Task 6 stayed under Ann's hold during the edit. Ann moved task 8 to week 20.                 |
| stop        | Ann stopped Planner before the edit. Only her explicit request starts another run. Neither run changed a task.                                 |
| recovery    | The script discarded a create reply and repeated the same request. One new task exists.                                                        |
| lostRead    | Discard the reread after Ann saves week 20. The old update cannot change it.                                                                   |
| lostChanged | Discard the first `changed` reply. Repeating the old update cannot change week 20.                                                             |
| organize    | Twenty launch cards moved into groups; the held card stayed. After Ann moves three cards, undo keeps her three and restores the rest.          |

In both lost-reply trials a second client checks week 20 and zero agent changes before the script
reads again. The script uses the short ID for lookup and the new observation reference for the
deliberate move to week 21. After restart, undo must restore week 20.
An old reference must get `stale_observation` after a new row. The recorder checks the withheld
`changed` reply without passing it to the script. Neither refusal permits a write.

The organize trial uses twenty launch cards with only a title and the native `x`, `y`, `width` and
`height`. The groups exist only in the titles. Before the run, six pairs overlap. The scripted layout
moves the cards into four columns and leaves the held card in place. The judge reads the reopened
canvas, not the agent's words, and records hard failures, overlapping pairs before and after,
refused edits with their reason, and the number of tool calls:

- Hard failures: missing or added cards, changed titles, a moved held card, and any run that did
  not end as finished. After undo, the three person moves must stay and be listed in `kept`, the
  held card must stay, every other card must return to its before place, no card may be lost or
  renamed, and a second undo must change nothing.

After a finished organize run Ann moves three cards, one exactly back to its old place, and the
trial undoes the run. Each attempt writes `<attempt>-before.svg`, `<attempt>-after.svg` and
`<attempt>-undone.svg` from the stored canvas. The pictures show only the card rectangles and
titles; they do not name the task, the canvas or the groups. The tests give the record of one good
scripted trial to the judge with one small change for each hard failure, so it must catch every one.

Each attempt starts a new JSON Lines file. It keeps the task name, description, prompt,
tool calls, exact answers seen, human actions, pictures, runs and verdict.
A missing or torn last record means incomplete. Exit 1 means a check failed.
Exit 2 means at least one attempt was incomplete or the command could not run.
An unknown edit result stops the script without a retry.

These scripts measure HTTP behavior. They skip MCP discovery and tool descriptions, model behavior,
and token counts. The review trials use the trusted host for Ben's decisions.
Keep the traces private. Only use the synthetic data in [tasks.ts](tasks.ts).
