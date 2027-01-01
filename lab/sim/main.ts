import { parseArgs, type ParseArgsConfig } from "node:util";
import { Worker } from "node:worker_threads";

import { parse } from "valibot";

import { CouldNotRun, runMain } from "../../tools/exit.ts";
import useRunFolder from "../../tools/run-folder.ts";
import { commandFor, usualPatience } from "./src/again.ts";
import { Message, type Story, toToken } from "./src/story.ts";
import { exitCodes, tellTrouble, type Trouble } from "./src/verdict.ts";

const usage = `node lab/sim/main.ts [options]

  --stories <n>     stories to play, one seed each. 1000 when not given
  --from <n>        first seed. 1 when not given
  --servers <n>     servers in each story, 1 or 2. 1 when not given
  --undo-every <n>  make each story whose seed divides by n undo a run that did much
  --real            real SQLite, a real socket and the device of a browser in place of the fakes
  --minutes <n>     stop after this time, at the end of a story. --stories is the most then
  --least <n>       with --minutes: fewer stories than this are no verdict
  --all             go on after a trouble, and shrink one story of each kind
  --quick           do not shrink
  --lenient         go on after a forbidden call or a reported problem
  --partial         do not fail when a case never occurred
  --counts          print how often each case occurred
  --counts-to <f>   write that into a file, also when a story fails
  --no-fixed        do not play the fixed stories before the seeds
  --json            one line of JSON for each trouble, and one for the run
  --patience <s>    how long one story may take in real time. 60 when not given

  --replay <token>  play one story again. --trace prints every event
  --known           play the stories that fail until their issue is built

  --break <patch>   plant this patch first. Works with everything above
  --promise <id>    write the result file of lab/guard, for this promise
  --core <file>     another build of the core

Exit codes:
  0  every promise was kept
  2  it could not run
  3  the product or the simulator crashed
  4  a story timed out
  5  a loop called the journal or a socket in a way that the rules do not allow
  6  no verdict: a case never occurred, --minutes played too few stories, --lenient went on after something that ends a story, or
     --known found failures that its list does not have or more than it allows
 20  the judge says that a promise is broken`;

const options = {
  stories: { type: "string", default: "1000" },
  from: { type: "string", default: "1" },
  servers: { type: "string", default: "1" },
  minutes: { type: "string" },
  least: { type: "string", default: "1" },
  "undo-every": { type: "string" },
  real: { type: "boolean", default: false },
  all: { type: "boolean", default: false },
  quick: { type: "boolean", default: false },
  lenient: { type: "boolean", default: false },
  partial: { type: "boolean", default: false },
  counts: { type: "boolean", default: false },
  "counts-to": { type: "string" },
  "no-fixed": { type: "boolean", default: false },
  json: { type: "boolean", default: false },
  patience: { type: "string", default: usualPatience },
  replay: { type: "string" },
  trace: { type: "boolean", default: false },
  known: { type: "boolean", default: false },
  break: { type: "string", multiple: true },
  promise: { type: "string" },
  core: { type: "string" },
  help: { type: "boolean", default: false },
} satisfies ParseArgsConfig["options"];

function readOptions() {
  try {
    return parseArgs({ options }).values;
  } catch (cause) {
    throw new CouldNotRun(Error.isError(cause) ? cause.message : String(cause), { cause });
  }
}

function watch(values: ReturnType<typeof readOptions>, patienceMs: number): Promise<number> {
  const worker = new Worker(new URL("src/worker.ts", import.meta.url), { workerData: values });

  return new Promise((resolve) => {
    let story: Story | undefined;
    let heardAt = performance.now();

    let isOver = false;

    const end = (code: number) => {
      isOver = true;
      clearInterval(timer);
      resolve(code);
    };

    const giveUp = (seen: string) => {
      if (isOver) {
        return;
      }

      const trouble: Trouble = { tag: "timed out", seen };
      const token = story === undefined ? "" : toToken(story);

      console.log(
        values.json
          ? JSON.stringify({ token, trouble })
          : `${tellTrouble(trouble)}\nReplay: ${commandFor(values, token)}`,
      );
      void worker.terminate();
      end(exitCodes["timed out"]);
    };

    const timer = setInterval(() => {
      if (story !== undefined && performance.now() - heardAt > patienceMs) {
        giveUp(`one story ran longer than ${patienceMs / 1000} s`);
      }
    }, 100);

    worker.on("message", (message) => {
      const { code, story: next } = parse(Message, message);

      story = next;
      heardAt = performance.now();

      if (code !== undefined) {
        end(code);
      }
    });
    worker.on("error", (error) => {
      console.error("crashed:", error);
      end(exitCodes.crashed);
    });
    worker.on("exit", () => {
      giveUp("the story waits for something that never comes");
    });
  });
}

await runMain(async () => {
  useRunFolder();

  const values = readOptions();

  if (values.help) {
    console.log(usage);

    return exitCodes.kept;
  }

  const patience = Number(values.patience);

  if (!(patience > 0)) {
    throw new CouldNotRun("--patience needs a number of seconds");
  }

  return watch(values, patience * 1000);
});
