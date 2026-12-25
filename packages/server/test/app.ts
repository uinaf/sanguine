import { startLocalServer } from "../src/start.ts";
import { Plan } from "./plan.ts";

const [port, file, page] = process.argv.slice(2);

await startLocalServer({
  canvases: [Plan],
  port: Number(port),
  ...(file === undefined ? null : { file }),
  ...(page === undefined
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
