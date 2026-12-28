import { openAccess } from "../src/access.ts";
import { openDoor } from "../src/door.ts";
import { openHost } from "../src/host.ts";
import { listen } from "../src/listen.ts";
import { say, tellTime } from "../src/words.ts";

const [wanted = "", file = "", secret = ""] = process.argv.slice(2);

const report = () => {
  throw new Error("the operator's report broke");
};

const access = openAccess({ secrets: [secret], now: Date.now, report });

const host = await openHost({
  ...{ file, report, note: tellTime },
  passes: { ...access.passes, reach: "this_computer" },
});

const door = openDoor(host, access);
const { close } = await listen(door, Number(wanted));

say("Ready.");

process.once("SIGTERM", () => {
  void (async () => {
    close();
    door.closeAllConnections();
    await host[Symbol.asyncDispose]();
    process.exit(0);
  })();
});
