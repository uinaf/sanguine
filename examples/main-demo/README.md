# The main demo

An agent changes 40 cards and a person changes five of them. The server is killed and comes back. One click undoes the work of the agent, keeps the five and lists them.

```sh
pnpm install
cd examples/main-demo
npm start
```

Open <http://localhost:4000>. It uses only the public packages, on SQLite.

[`test/steps.ts`](test/steps.ts) plays all nine steps in two real tabs, and [`test/kill.test.ts`](test/kill.test.ts) kills the server in the middle of the agent's work.
