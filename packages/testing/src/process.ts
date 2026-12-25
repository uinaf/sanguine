import { spawn } from "node:child_process";

export type Ended = { readonly code: number | null; readonly signal: string | null };

type Options = {
  readonly cwd: string;
  readonly args?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
};

const endWithUs = `data:text/javascript,${encodeURIComponent(
  'process.once("disconnect", () => process.kill(process.pid, "SIGKILL")); process.channel?.unref();',
)}`;

/**
 * A program of a local server, in a process of its own. It never outlives this one: when this one ends
 * in any way, also by a kill, the channel between both closes, and the program ends itself.
 */
export function startProcess(program: string, { cwd, args = [], env = {} }: Options) {
  const child = spawn(process.execPath, [`--import=${endWithUs}`, program, ...args], {
    ...{ cwd, env: { ...process.env, ...env } },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });

  const texts = { output: "", problems: "" };
  const ended = Promise.withResolvers<Ended>();
  const ready = Promise.withResolvers<void>();

  child.stdout?.setEncoding("utf8").on("data", (text: string) => {
    texts.output += text;

    if (texts.output.includes("Ctrl+C stops the server.")) {
      ready.resolve();
    }
  });
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    texts.problems += text;
  });
  child.once("error", ready.reject);
  child.once("close", (code, signal) => {
    ended.resolve({ code, signal });
    ready.reject(new Error(`the server ended: ${texts.problems}${texts.output}`));
  });
  ready.promise.catch(() => {});

  return {
    ...{ texts, ended: ended.promise, ready: ready.promise },
    isOver: (): boolean => child.exitCode !== null || child.signalCode !== null,
    kill: (signal: NodeJS.Signals): void => {
      child.kill(signal);
    },
  };
}

export type Running = ReturnType<typeof startProcess>;
