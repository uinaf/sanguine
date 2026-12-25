# The main demo

An agent changes 40 cards and a person changes five of them. The server is killed and comes back. One click undoes the work of the agent, keeps the five and lists them.

```sh
pnpm install
cd examples/main-demo
npm start
```

Open <http://localhost:4000>. It uses only the public packages, on SQLite.

With a Postgres of your own, start it with `DATABASE_URL=postgres://... npm run postgres`. That start uses `/inside`, which is not public. A public way comes before the first release ([#49](https://github.com/uinaf/sanguine/issues/49)).

**The undo and its list are not built yet** ([#46](https://github.com/uinaf/sanguine/issues/46)). [`test/steps.ts`](test/steps.ts) has all nine steps. [`test/demo.test.ts`](test/demo.test.ts) says how far the demo gets today, and fails when it gets less far or further.
