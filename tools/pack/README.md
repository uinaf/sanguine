# Packing

Turns `proto`, `proto/effect` and every folder in `packages` into the file that npm would give a user. It publishes nothing.

```sh
node tools/pack/src/main.ts FOLDER          # one .tgz for each package
node tools/pack/src/main.ts FOLDER VERSION  # one shared version, plus SHA512SUMS and licenses.json
node tools/pack/src/main.ts --accept-sizes  # takes the new sizes, when a package had to grow or shrink
node tools/pack/src/main.ts --accept-names  # takes the new public names
```

- **A release folder is ready for a later signing job.** Every package and its dependency on another package of ours get `VERSION`. `SHA512SUMS` checks the tarballs with `sha512sum -c`, and `licenses.json` lists every third-party package users install with ours and its license. Packing with a version refuses a font or picture. The checkout does not change, nothing is signed or published, and two runs from one commit give the same bytes.
- **Inside the repository the packages stay TypeScript,** so nobody builds before a test. A user gets JavaScript with types, because Node loads no TypeScript from `node_modules`.
- **`files` in a `package.json` says what ships.** `exports` names the sources, and packing turns each `.ts` in it into its JavaScript and its types.
- **`core.wasm` in the package of the core is a link** to the built core. Packing takes the file only when it comes from the sources of this checkout.
- **The Node versions that [`packages/journal/package.json`](../../packages/journal/package.json) names in `engines`.** The journal needs `database.limits` of `node:sqlite`, which older ones do not have. [`toolchain.ts`](../toolchain.ts) installs the oldest one, and the test runs an app on it.
- **The Bun version pinned in [`toolchain.ts`](../toolchain.ts)** installs the packages and runs the same app. We have tried no other version of Bun.
- **[`sizes.json`](sizes.json)** has the unpacked bytes of each package without `core.wasm`. The test fails when the larger one of the old and the new size is more than 1.25 times the smaller one.
- **[`names.json`](names.json)** has every public name of every entry, and says whether it is a type or a value. The test fails when a name comes, goes or changes its kind, so each change of the public API stands in the diff, and a reviewer sees it there. It does not see that a type itself has changed.

The tests install from a small registry of their own on this computer, and never ask npm. One of them copies [the starter](../../examples/starter/README.md) into an empty folder, installs it with these packages and uses it in a real browser. Another one installs them in [a small project](test/outside) that tests its own agent and its own journal with `@sanguine.build/testing`. The registry has the Vite of our toolchain under the name `vite`, not the one from npm.
