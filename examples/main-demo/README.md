# The main demo

An agent changes 40 cards and a person changes five of them. The server is killed and comes back. One click undoes the work of the agent, keeps the five and lists them.

```sh
pnpm install
cd examples/main-demo
npm start
```

Open <http://localhost:4000>. It uses only the public packages, on SQLite.

The same demo with the Effect SDK starts with `npm run effect`. Its canvas, agent and server are in [`effect/`](effect), and the page is the same.

With a Postgres of your own, start it with `DATABASE_URL=postgres://... npm run postgres`, or with `npm run effect:postgres`. Both use `/inside`, which is not public. A public way comes before the first release ([#49](https://github.com/uinaf/sanguine/issues/49)).

[`test/steps.ts`](test/steps.ts) plays all nine steps in two real tabs, and [`test/kill.test.ts`](test/kill.test.ts) kills the server in the middle of the agent's work. [`test/commits.test.ts`](test/commits.test.ts) kills it before, during and after every single commit, without a browser. Each day, [`test/seeds.ts`](test/seeds.ts) does that in 200 random stories, with both SDKs, on SQLite and on Postgres.
