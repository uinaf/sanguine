import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";

import { nameOf } from "./check.ts";
import type { Found, Source } from "./check.ts";
import type { Totals } from "./coverage.ts";

export interface Job {
  readonly core: string;
  readonly wrong: string | undefined;
  readonly steps: number;
}

/** What a thread sends. It says when it starts, so nobody blames a sequence that never ran. */
export type Message = { readonly started: Source } | Reply;

export type Reply =
  | { readonly source: Source; readonly broken: string }
  | {
      readonly source: Source;
      readonly broken: null;
      readonly totals: Totals;
      readonly found: Found | null;
    };

const file = join(import.meta.dirname, "check-worker.ts");

/** A thread from its start to its end. It is good only when it answers everything and ends by itself. */
export class Thread {
  readonly #name: string;
  readonly #worker: Worker;
  readonly #ended = Promise.withResolvers<null>();
  #owes = "its first answer";
  #isBusy = false;
  #hasAnswered = false;
  #isStopped = false;
  #why: string | null = null;
  #take: (reply: Reply) => void = () => {};
  #start: (started: null) => void = () => {};

  constructor(name: string, job: Job) {
    this.#name = name;
    this.#worker = new Worker(file, { workerData: job });

    this.#worker.on("message", (message: Message) => {
      this.#isBusy = "started" in message;

      if ("started" in message) {
        this.#owes = nameOf(message.started);
        this.#start(null);
      } else {
        this.#owes = "a clean end";
        this.#hasAnswered = true;
        this.#take(message);
      }
    });

    this.#worker.on("error", (error) => {
      this.#fail(error instanceof Error ? error.message : String(error));
    });

    this.#worker.on("messageerror", (error) => {
      this.#fail(`its answer cannot be read: ${error.message}`);
      this.#ended.resolve(null);
    });

    this.#worker.on("exit", (code) => {
      this.#hasEnded(code);
    });
  }

  /**
   * The first thing that went wrong, and what the thread still owes. An error can overtake an answer
   * on the way, so this is certain only after the end.
   */
  get trouble(): string | null {
    return this.#why && `${this.#name} failed: ${this.#why}. It still owed: ${this.#owes}`;
  }

  /**
   * Gives null when the thread did not start this one: it ended, we stopped it, or it hangs after its last answer.
   * How long the core needs to open, and to answer, has no limit here.
   */
  async ask(source: Source, startWithinMs: number): Promise<Reply | null> {
    const started = Promise.withResolvers<null>();

    const answered = new Promise<Reply>((resolve) => {
      this.#take = resolve;
    });

    this.#start = started.resolve;
    this.#worker.postMessage(source);

    if (this.#hasAnswered && (await this.#isTooLate(started.promise, startWithinMs))) {
      this.#fail(`it did not start ${nameOf(source)} within ${startWithinMs} ms`);

      return null;
    }

    const reply = await Promise.race([answered, this.#ended.promise]);

    if (reply) {
      return reply;
    }

    if (this.#isStopped) {
      return null;
    }

    this.#fail("it ended too early");

    return this.#isBusy ? { source, broken: this.trouble ?? "" } : null;
  }

  /** Lets the thread end by itself. */
  async finish(withinMs: number): Promise<void> {
    if (this.#why !== null) {
      return;
    }

    this.#worker.postMessage(null);

    if (await this.#isTooLate(this.#ended.promise, withinMs)) {
      this.#fail(`it did not end within ${withinMs} ms`);
    }
  }

  /** Ends the thread from outside. The code of this end says nothing, but an error still counts. */
  async stop(): Promise<void> {
    this.#isStopped = true;
    await this.#worker.terminate();
  }

  async #isTooLate(event: Promise<null>, withinMs: number): Promise<boolean> {
    const waiting = new AbortController();
    const late = sleep(withinMs, true, { signal: waiting.signal }).catch(() => false);
    const first = await Promise.race([event, this.#ended.promise, late]);
    waiting.abort();

    return first === true;
  }

  #hasEnded(code: number): void {
    if (!this.#isStopped && (code !== 0 || this.#isBusy)) {
      this.#fail(`it ended with code ${code}`);
    }

    this.#ended.resolve(null);
  }

  #fail(why: string): void {
    this.#why ??= why;
  }
}
