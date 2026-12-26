# @sanguine.build/core

Decides edits on the server and previews them in the page. It knows no clock, network or disk.

**Not on npm yet, and no name here is frozen.** Any of them can still change ([#49](https://github.com/uinaf/sanguine/issues/49)).

| Entry        | What it has                                                                |
| ------------ | -------------------------------------------------------------------------- |
| `.`          | `openCore` takes the compiled module and gives one canvas                  |
| `/core.wasm` | The module, not compressed. [Send it compressed](#send-it-compressed)      |
| `/define`    | The nodes of a canvas and their fields. The page and the server share them |
| `/url`       | Where `core.wasm` is, for a page and for a server                          |

```ts
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) },
  defaults: { week: 1 },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });

Task.create({ title: "Paint the door" }, { x: 40, y: 40 }); // a value, it saves nothing yet
Task.move(task, { x: 80 }); // `task` is a node that you read. Also y, width and height
```

- **A place and a size are in pixels.** A canvas keeps them in steps of 1/64 pixel.
- **`x` and `y` are one value.** A move with only one of them keeps the other as it is in the node that you gave. When two people move the same card at the same moment, the later one wins as a whole. `width` and `height` are separate values, and a move changes only the ones that it names.
- **An undo refuses a run that moved a node by `x` or `y`,** until [#46](https://github.com/uinaf/sanguine/issues/46) is built. Fields and sizes go back today.
- **A number is whole.** A list or an object cannot be stored.
- **A field can come from another library** with [Standard Schema](https://standardschema.dev), such as Valibot. It must check at once and must not change the value. If it throws an error for a saved value, that node does not fit.
- **A default is also what an older saved node shows** for a field that it does not have. Without a default, such a node does not fit and is left out.
- **A node that is left out stays saved as it is.** Nobody changes or deletes it, and it comes back when the definition fits again.
- **`readNode`, `writeChanges` and `readChange` are internal.** Our own packages turn saved objects and changes into yours with them. Do not call them.
- **`/inside` is for our own packages,** for example for a core in another thread.

## Send it compressed

Every page downloads `core.wasm`. Plain it has about 580 KB, with gzip 180 KB and with brotli 150 KB or less. Our local server compresses it for the page. On a host of your own, that is your part.

```sh
curl -s -o /dev/null -D - -H "accept-encoding: br" https://your-site.example/assets/core.wasm
```

- **The answer must say `content-encoding: br` or `gzip`,** and `content-type: application/wasm`. Take the address from the network list of your browser, because a bundler gives the file another name.
- **If it does not,** add `application/wasm` to the types that your server or your CDN compresses. Many lists have only text.
- **Compress it once, when you build.** The best quality of brotli needs seconds, which is too slow for a request.

What each input does is in [the specification](https://github.com/uinaf/sanguine/blob/main/model/SPEC.md).
