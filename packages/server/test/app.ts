import { startLocalServer } from "../src/start.ts";
import { Plan } from "./plan.ts";

const [port, file, more] = process.argv.slice(2);

await startLocalServer({
  canvases: [Plan],
  port: Number(port),
  ...(file === undefined ? null : { file }),
  ...(more === "with three people"
    ? { people: [{ name: "ann" }, { name: "bob" }, { name: "cem" }] }
    : null),
  ...(more !== "with a page"
    ? null
    : {
        page: async () => ({
          middlewares: (_, response) => {
            response.end("the page");
          },
          close: () =>
            new Promise(() => {
              setInterval(() => {}, 1000);
            }),
        }),
      }),
});
