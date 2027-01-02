/** Slow tests of what could lose an edit. They run on every pull request, on a machine of their own. */
export const lostEdits = [
  "client/test/{client,drawing,edits,ledger,page,server,shared,waiters}",
  "room/test/{backlog,from-snapshot,snapshots,window}",
  "server/test/{access,agents,agents-interrupted,late,outside,outside-ends}",
].flatMap((files) => {
  const [folder = "", names = ""] = files.split(/[{}]/u);

  return names.split(",").map((name) => `packages/${folder}${name}.test.ts`);
});

/** Only the full checks run these. */
export const full = [
  "**/*.disk.test.ts",
  "apps/artists/test/fixture.test.ts",
  "apps/www/test/{agents,device,marks,owner,peers,private-home,restricted,room,room-journal,shared-home,shared-home-renewal,speed,surface}.test.ts",
  "examples/board/test/{agent,journey,mcp}.test.ts",
  "examples/main-demo/test/{commits,demo,demo-cloudflare,demo-effect-postgres,demo-effect-sqlite,demo-other,demo-promise-postgres,device,failure,holds,initialize,kill,recovery,rejected,undo}.test.ts",
  "lab/bench/test/{accept,clocks,lost,play,syncs,timed}.test.ts",
  "lab/guard/test/{guard,sample}.test.ts",
  "lab/panel/test/{commands,panel}.test.ts",
  "lab/sim/test/{exits,exits.guard,exits.holds,holds,stories,waits}.test.ts",
  "lab/states/test/{states,turns}.test.ts",
  "lab/test/{after-stroke,artist,board,browser,device,door,goodbye,keyboard-resize,leave,older-undo,recovery,seats,server,silence,slow,slow-disk,strokes,versions,watch}.test.ts",
  "lab/trials/trials.test.ts",
  "model/protocol/test/{files,lease,logs,main,owner,recovery,removal,resend,room,sleep,snapshots}.test.ts",
  "model/test/{check-parallel,check-parallel-start,grants,invariants,judge,main,two-undos}.test.ts",
  "packages/artifacts/test/{folder,real}.test.ts",
  "packages/checker/test/{check,thread}.test.ts",
  "packages/client/test/{drag-preview,drags,editor,memory,resize,viewport}.test.ts",
  "packages/cloudflare/test/{checks,full,holds,intents,inventory,network,quiet,removed,server}.test.ts",
  "packages/core/test/{changes,copies,leftovers,limits,packed}.test.ts",
  "packages/effect/test/{agent-refusals,browser,cloudflare,restored,runs,server,types}.test.ts",
  "packages/journal/test/{object,postgres,postgres-failover,postgres-oldest,sqlite}.test.ts",
  "packages/react/test/{editor-canvas,editor-group,remount-browser}.test.ts",
  "packages/room/test/{group-memory,memory}.test.ts",
  "packages/server/test/{host,postgres,server}.test.ts",
  "packages/testing/test/app.test.ts",
  "tools/blood-lint/test/{lint,main}.test.ts",
  "tools/pack/test/{packed,starter,starter-app,starter-festival,testing}.test.ts",
  "tools/schema/test/{blood,codec,items,limits,memory,open,protocol,refused,schemas,strict,trap,unknown}.test.ts",
  "tools/test/{blood,browser,built,doctor,jobs,lab,run-folder,setup,source}.test.ts",
];

/** What the quick checks leave out. A test that is not named here runs in them. */
export const slow = [...lostEdits, ...full];
