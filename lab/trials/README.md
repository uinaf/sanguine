# Outside-agent trials

After `pnpm run setup` and `pnpm exec vp run @sanguine.build/blood#build`, run:

```sh
node lab/trials/main.ts
node lab/trials/main.ts .sanguine/trials/*.jsonl
```

The first command runs eight scripts against the local HTTP tools. Each gets its own SQLite file.
The second command compares saved attempts without running them again. Compare the same scenario,
fixture version and driver. The revision is Git HEAD; use a clean checkout for comparisons.
Elapsed time includes setup, restart and inspection.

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

In both lost-reply trials a second client checks week 20 and zero agent changes before the script
reads again. The script uses the short ID for lookup and the new observation reference for the
deliberate move to week 21. After restart, undo must restore week 20.
An old reference must get `stale_observation` after a new row. The recorder checks the withheld
`changed` reply without passing it to the script. Neither refusal permits a write.

Each attempt starts a new JSON Lines file. It keeps the task name, description, prompt,
tool calls, exact answers seen, human actions, pictures, runs and verdict.
A missing or torn last record means incomplete. Exit 1 means a check failed.
Exit 2 means at least one attempt was incomplete or the command could not run.
An unknown edit result stops the script without a retry.

These scripts measure HTTP behavior. They skip MCP discovery and tool descriptions, model behavior,
and token counts. The review trials use the trusted host for Ben's decisions.
Keep the traces private. Only use the synthetic data in [tasks.ts](tasks.ts).
