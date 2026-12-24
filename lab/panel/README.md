# The panel

A page beside the sample app. It breaks the lab with a button, shows what is true, and replays a session that [the simulator](../sim/README.md) saved.

```sh
pnpm panel                    # starts the lab and the panel, and prints both addresses
pnpm panel kill               # does what the button does. pnpm panel --help lists all of them
pnpm panel replay <token>     # shows a saved session in the page
pnpm panel sight              # prints what is true right now
```

Open the lab in one tab for each person. The buttons and the commands run the same code, in [`src/commands.ts`](src/commands.ts).

## How it works

The browser talks to the panel. The panel passes everything on to the shipped lab server, which runs in its own process on a hidden port. So the panel can lose, slow and cut without a switch in the product.

| The page says        | It reads that from                                                             |
| -------------------- | ------------------------------------------------------------------------------ |
| Server               | An answer of the server process                                                |
| Told "saved"         | The messages that reached a browser                                            |
| Sent, no answer yet  | The edits that left a browser. An edit that the page never sent is not counted |
| In the database file | The file, also while no server runs                                            |

Each time a browser is told "saved", the panel notes the position and what it knows at that moment: the digest and the changes that the browser sent, or the bytes of the entry. The file must fit every note. If it does not, the page says which promise is broken. If the panel saw neither the edit nor its entry, for example because it started later, it compares only the client, the number and the position, and the page says for how many.

## Rules for a change here

- It listens on `127.0.0.1` only, and refuses other hosts and other sites. Add no setting for that.
- Nothing that ships may import it.
- A new command needs a scenario in [`test/commands.test.ts`](test/commands.test.ts), measured at the browser's socket, the server or the file. The test also runs it with a button that does nothing, and that must fail.

It keeps its files in `.sanguine/panel`, apart from those of `pnpm lab`. Both use the same port, so only one runs at a time.
