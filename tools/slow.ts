/** Where a slow test runs in a pull request. Every test not named here runs in the quick job. */
export type SlowPlace = "full" | "lost-edits";

export type SlowTest = {
  files: string;
  place: SlowPlace;
};

/** The slow tests and the pull-request job that runs each of them. */
export const slow: ReadonlyArray<SlowTest> = [
  { files: "**/*.disk.test.ts", place: "full" },
  { files: "apps/artists/test/fixture.test.ts", place: "full" },
  {
    files:
      "apps/www/test/{agents,device,marks,owner,peers,private-home,restricted,room,room-journal,shared-home,shared-home-renewal,speed,surface}.test.ts",
    place: "full",
  },
  { files: "examples/board/test/{agent,journey,mcp}.test.ts", place: "full" },
  {
    files:
      "examples/main-demo/test/{commits,demo,demo-cloudflare,demo-effect-postgres,demo-effect-sqlite,demo-other,demo-promise-postgres,device,failure,holds,initialize,kill,recovery,rejected,undo}.test.ts",
    place: "full",
  },
  { files: "lab/bench/test/{accept,clocks,lost,play,syncs,timed}.test.ts", place: "full" },
  { files: "lab/guard/test/{guard,sample}.test.ts", place: "full" },
  { files: "lab/panel/test/{commands,panel}.test.ts", place: "full" },
  {
    files: "lab/sim/test/{exits,exits.guard,exits.holds,holds,stories,waits}.test.ts",
    place: "full",
  },
  { files: "lab/states/test/{states,turns}.test.ts", place: "full" },
  {
    files:
      "lab/test/{after-stroke,artist,board,browser,device,door,goodbye,keyboard-resize,leave,older-undo,recovery,seats,server,silence,slow,slow-disk,strokes,versions,watch}.test.ts",
    place: "full",
  },
  { files: "lab/trials/trials.test.ts", place: "full" },
  {
    files:
      "model/protocol/test/{files,lease,logs,main,owner,recovery,removal,resend,room,sleep,snapshots}.test.ts",
    place: "full",
  },
  {
    files:
      "model/test/{check-parallel,check-parallel-start,grants,invariants,judge,main,two-undos}.test.ts",
    place: "full",
  },
  { files: "packages/artifacts/test/{folder,real}.test.ts", place: "full" },
  { files: "packages/checker/test/{check,thread}.test.ts", place: "full" },
  { files: "packages/client/test/client.test.ts", place: "lost-edits" },
  { files: "packages/client/test/drag-preview.test.ts", place: "lost-edits" },
  { files: "packages/client/test/drags.test.ts", place: "lost-edits" },
  { files: "packages/client/test/drawing.test.ts", place: "lost-edits" },
  { files: "packages/client/test/editor.test.ts", place: "lost-edits" },
  { files: "packages/client/test/edits.test.ts", place: "lost-edits" },
  { files: "packages/client/test/ledger.test.ts", place: "lost-edits" },
  { files: "packages/client/test/memory.test.ts", place: "lost-edits" },
  { files: "packages/client/test/page.test.ts", place: "lost-edits" },
  { files: "packages/client/test/resize.test.ts", place: "lost-edits" },
  { files: "packages/client/test/server.test.ts", place: "lost-edits" },
  { files: "packages/client/test/shared.test.ts", place: "lost-edits" },
  { files: "packages/client/test/viewport.test.ts", place: "lost-edits" },
  { files: "packages/client/test/waiters.test.ts", place: "lost-edits" },
  {
    files:
      "packages/cloudflare/test/{checks,full,holds,intents,inventory,network,quiet,removed,server}.test.ts",
    place: "full",
  },
  { files: "packages/core/test/{changes,copies,leftovers,limits,packed}.test.ts", place: "full" },
  {
    files:
      "packages/effect/test/{agent-refusals,browser,cloudflare,restored,runs,server,types}.test.ts",
    place: "full",
  },
  {
    files:
      "packages/journal/test/{object,postgres,postgres-failover,postgres-oldest,sqlite}.test.ts",
    place: "full",
  },
  {
    files: "packages/react/test/{editor-canvas,editor-group,remount-browser}.test.ts",
    place: "full",
  },
  { files: "packages/room/test/backlog.test.ts", place: "lost-edits" },
  { files: "packages/room/test/from-snapshot.test.ts", place: "lost-edits" },
  { files: "packages/room/test/group-memory.test.ts", place: "lost-edits" },
  { files: "packages/room/test/memory.test.ts", place: "lost-edits" },
  { files: "packages/room/test/snapshots.test.ts", place: "lost-edits" },
  { files: "packages/room/test/window.test.ts", place: "lost-edits" },
  { files: "packages/server/test/access.test.ts", place: "lost-edits" },
  { files: "packages/server/test/late.test.ts", place: "lost-edits" },
  {
    files:
      "packages/server/test/{agents,agents-interrupted,host,outside,outside-ends,postgres,server}.test.ts",
    place: "full",
  },
  { files: "packages/testing/test/app.test.ts", place: "full" },
  { files: "tools/blood-lint/test/{lint,main}.test.ts", place: "full" },
  {
    files: "tools/pack/test/{packed,starter,starter-app,starter-festival,testing}.test.ts",
    place: "full",
  },
  {
    files:
      "tools/schema/test/{blood,codec,items,limits,memory,open,protocol,refused,schemas,strict,trap,unknown}.test.ts",
    place: "full",
  },
  {
    files: "tools/test/{blood,browser,built,doctor,jobs,lab,run-folder,setup,source}.test.ts",
    place: "full",
  },
];

export const slowFiles: ReadonlyArray<string> = slow.map(({ files }) => files);

export const lostEdits: ReadonlyArray<string> = slow.flatMap(({ files, place }) =>
  place === "lost-edits" ? [files] : [],
);
