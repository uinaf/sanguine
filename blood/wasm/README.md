# The core as WebAssembly

`pnpm exec vp run @sanguine.build/blood#build` writes `blood/dist/core.wasm`. The module imports nothing. What each input does is in [`model/SPEC.md`](../../model/SPEC.md), and the messages are in [the internal schema](../../proto/internal/core.proto).

From TypeScript, use [`@sanguine.build/core`](../../packages/core/src/core.ts). It does everything on this page.

## The calls

One instance holds one canvas. Call `__wasm_call_ctors()` once, then `sanguine_open()` once.

| Call                                  | Takes                                               | Gives                                                                  |
| ------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `sanguine_open()`                     | Nothing                                             | The canvas, a 64-bit number (`bigint`). Pass it to the other two calls |
| `sanguine_step(canvas, at, length)`   | One encoded `CoreInput`                             | The length of the encoded `CoreOutput`                                 |
| `sanguine_output(canvas, at, length)` | A buffer with exactly the length that the step gave | Nothing. The output is in the buffer                                   |

Bytes that are not a `CoreInput` give the fault `unreadable`. They never stop the core.

Read the output once, before the next step. The next step throws an output away that nobody read. A second read of the same output traps, and the canvas is lost.

## Memory

- The host owns every buffer. `blood_alloc(length, 16)` gives its address, or 0 when there is no room. Free it with `blood_free(at, length)` and the same length. Ask for 1 byte when the length is 0.
- The core uses a buffer only during the call. Free the input as soon as `sanguine_step` returns.
- Addresses and lengths are unsigned. JavaScript gets them signed, so write `x >>> 0`.
- Any call can grow the memory. Make a new view of `memory.buffer` after each call.
- Memory grows and never shrinks. A change in a `decide` or a `preview` needs about 290 bytes while the core works on it, so split large groups. A `load` reads one entry at a time.
- Keep each group under the caps of your host, in a `preview` too. Nothing limits the size of a whole canvas yet ([#128](https://github.com/uinaf/sanguine/issues/128)).

## Free a core

There is no call to close a core. Drop every reference to the instance, its memory and its exports. The garbage collector then frees all of it. To get memory back after a large group, do the same and load the stored entries into a new instance.

## After a trap

A trap means that the instance is lost, also when it only ran out of memory. Call nothing on it again, not even `sanguine_output` or `blood_free`. Other instances are not affected.

Open a new instance and load the stored entries. If a batch may still be stored, claim the canvas again and read the log first. Never go on from what the lost instance said.
