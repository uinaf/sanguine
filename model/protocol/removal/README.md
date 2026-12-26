# Overlapping calls

[The call model](calls.ts) checks [the seven removal cases](https://github.com/uinaf/sanguine/issues/48#issuecomment-8089655205) and [the decision about fewer permissions](https://github.com/uinaf/sanguine/issues/48#issuecomment-8092027989). Run `pnpm exec vp test model/protocol/test/removal.test.ts`.

`A`, `B` and `C` in [these cases](call-cases.ts) name requests. A retry of A has its own deadline. It keeps the first proven position of A. A failed read gives no position. For example, A sees 5 and B fails. A removal C at 9 settles A. B still keeps the person out.

| Stored entry on the same canvas, for the same person and history | Removal pending          | Fewer permissions pending |
| ---------------------------------------------------------------- | ------------------------ | ------------------------- |
| Same request and kind                                            | Any position             | Any position              |
| Same request and different kind                                  | Never                    | Never                     |
| Another removal                                                  | Strictly above the bound | Strictly above the bound  |
| Another reduction                                                | Never                    | Strictly above the bound  |

Without a bound only the first row counts. A restore changes history. A proof establishes revocation only. The model issues no passes.

Each track lists events in order. The search interleaves tracks and checks the stated observation at their end. A single track is a fixed example. Each deliberate error has a story that must fail with the error and pass without it.

The call model has one server, up to two attempts, one submitted batch and one observed entry at a time. A stored event means the server sees that entry then. A clock advances in whole seconds. The older server falling quiet is a separate event. The question and batch each have five seconds. A retry renews the local shut-out for 61 minutes. Reopening keeps that state on the server.

[The separate two-server model](model.ts) checks passes, runs, a restart and a takeover with one removal. Neither search runs a real journal or a sleeping socket.
