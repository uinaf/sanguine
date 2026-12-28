# Design a festival page together

From the repository root, install the tools, build the core and start the editor:

```sh
pnpm run setup
pnpm exec vp run @sanguine.build/blood#build
pnpm --dir examples/page start
```

Open [Ada’s editor](http://localhost:4200) and [Bo’s editor](http://localhost:4201).
These local ports give each editor a name. Anyone on this machine can use either name.

1. As Ada, choose **Create festival page**. Select the banner and edit the festival name.
2. As Bo, select **Dune Choir** and choose **Outline**. Change the ink to **Iris**. Both editors see the new color on the banner and both sets.
3. As Ada, select **Glass Lake** and **Swap sets**. Choose **Feature the opening set**. The Stylist script fills the first set and makes the second plain.
4. As Bo, give the second set an outline. As Ada, choose **Undo** on the Stylist run. Bo’s later change stays.

Use Tab or Shift+Tab to reach a component or control. Press Enter to select it or save a name. Escape cancels typing. Leaving a name saves it.
Stop the server with Ctrl+C. Start it from the same folder to reopen the saved page.

[The app](design.ts) defines two component types. The banner owns the page’s ink and typeface tokens.
Each set owns its variant. The [Stylist](stylist.ts) reads the order on the canvas and submits the variant changes together. It needs no model or key.

The SDK packages are still unpublished. The pack test copies this folder into an empty directory and runs `npm install`, `npm run check` and `npm start` against a local registry of the packed packages.
