# Review a checkout incident

From a [configured Sanguine checkout](https://github.com/uinaf/sanguine/blob/main/AGENTS.md#run),
run `pnpm exec vp run @sanguine.build/blood#build` at the root, then
`pnpm --dir examples/review start`. With the three Sanguine dependencies installed from
matching package tarballs and Valibot installed, the copied folder also runs with `npm start`.
The packages aren’t on npm yet.

Open [localhost:4000](http://localhost:4000) in two browser profiles. Comment
in one and refresh the other. Approve the monitor’s suggestion. The incident
still says “Investigating”. Show the next on-call edit. The approval now
refers to an old revision. Restart the server to try “Request changes”.

The [server](server.ts) gives each browser a local reviewer identity. Keep it
on loopback. Restarting clears the canvas, comments and
[review](incident.ts). Old forms can’t approve the new suggestion. Refresh
each tab after a restart. The revision is the confirmed log position because
every edit writes the one incident. The scripted monitor can only view and
suggest. Its sponsor is separate from the reviewers.
