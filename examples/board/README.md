# Sanguine board

A planning board of cards and ink that people and a scripted agent change together. You need no
account, no key and no Docker.

```sh
git clone https://github.com/uinaf/sanguine
cd sanguine
pnpm board
```

Open the address on the `Canvas "board"` line (normally <http://localhost:4000>) in two separate
browser profiles. Press **Add card** to place a card. Press Tab to focus a card, edit its title with
Enter, move it with the mouse or the arrow keys, and press Delete to remove it. Choose **Pen** to draw.

Press **Organize the cards into groups**. The script sorts the cards by title and puts them in
columns of five, one edit for each card. While you type in a title or drag a card, the agent waits for
that card. **Stop** ends the agent and keeps what it already moved. **Undo** asks to put the agent's
moves back, keep the cards that you moved after it, and list them. That waits for
[#46](https://github.com/uinaf/sanguine/issues/46); today the board says that the run moved cards and
keeps them.

The board saves in `.sanguine/canvas.db` in the folder where the server runs. Stop it with Ctrl+C or
kill it with `kill -9`; the saved board stays. Open the address in a fresh browser profile to check
that the server has it.

## Where each part lives

| Part                              | File                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- |
| The card, stroke and canvas       | [`board.ts`](board.ts)                                                       |
| The server and the agent          | [`server.ts`](server.ts)                                                     |
| The page, its card, runs and save | [`page.tsx`](page.tsx)                                                       |
| The look                          | [`style.css`](style.css)                                                     |
| The browser journey and its log   | [`test/journey.test.ts`](test/journey.test.ts), [`test/log.ts`](test/log.ts) |

## What proves it

[`test/journey.test.ts`](test/journey.test.ts) drives the board through what a person sees, in two
separate browser profiles and a fresh third one. Ann and Ben add, edit and delete cards and draw.
The agent organizes the cards while Ann holds one. Ann moves three cards, one back to where it was
before the agent. Ben goes offline, moves a card and comes back. The server is killed with `SIGKILL`
and starts again on the same file. The fresh profile and both other profiles are compared with the
log on disk, read by the model alone. The undo step expects today's refusal and holds the final
assertions for when [#46](https://github.com/uinaf/sanguine/issues/46) lands.

Each run leaves a screenshot of each profile and the time of each step in `.sanguine/evidence/board/`.
The server, the agent over a real room and the log reader also run without a browser in
[`test/agent.test.ts`](test/agent.test.ts).
