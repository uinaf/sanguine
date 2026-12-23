import { type Client, type Kept, openClient } from "@sanguine.build/client";
import { type Core, CoreTrapped, openCore } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";

import type { Judge } from "./judge.ts";
import type { Address, Network } from "./network.ts";
import { Planted, poison } from "./server.ts";
import { answerLater, clockOf, type Process, type Stage } from "./stage.ts";
import { nameOf, type Step } from "./story.ts";

type Act = Extract<Step, { do: "edit" }>["act"];

type Moment = Extract<Step, { do: "moment" }>;

export type Tab = {
  readonly name: string;
  readonly open: () => void;
  readonly close: (crashes: boolean) => void;
  readonly edit: (act: Act, card: number, id: number) => void;
  readonly fill: (times: number) => void;
  readonly slowDown: (ms: number, until: number) => void;
  readonly stopCore: () => void;
  /** Something happens in the next moment of a kind. */
  readonly arm: (moment: Moment) => void;
  /** No more faults. */
  readonly calmDown: () => void;
  readonly look: () => void;
  readonly client: () => Client | undefined;
  readonly kept: () => Kept | undefined;
};

export type Room = {
  readonly stage: Stage;
  readonly network: Network;
  readonly judge: Judge;
  readonly module: WebAssembly.Module;
  readonly digest: (content: Uint8Array) => Uint8Array;
  readonly addressFor: (tab: number) => Address | undefined;
};

const field = (name: string, value: string) => ({
  name,
  value: { kind: { case: "text", value } } as const,
});

const set = (objectId: string, name: string, value: string): Change => ({
  kind: { case: "setField", value: { objectId, field: field(name, value) } },
});

/** Every change carries the id of its edit, so that the judge can find it without the product. */
export function changesOf(act: Act, card: number, id: number): ReadonlyArray<Change> {
  const objectId = `card ${card}`;
  const mark = `edit ${id}`;

  const create: Change = {
    kind: {
      case: "create",
      value: { objectId, type: "card", fields: [field("place", mark), field("mark", mark)] },
    },
  };

  const remove: Change = { kind: { case: "delete", value: { objectId } } };

  switch (act) {
    case "create":
      return [create];
    case "move":
      return [set(objectId, "place", mark), set(objectId, "mark", mark)];
    case "delete":
      return [set(objectId, "mark", mark), remove];
    case "create and delete":
      return [create, remove];
    case "set a field twice":
      return [
        {
          kind: {
            case: "create",
            value: { objectId, type: "card", fields: [field("mark", mark), field("mark", mark)] },
          },
        },
      ];
    case "trap":
      return [set(objectId, "mark", mark), set(objectId, poison, mark)];
    case "nothing":
      return [];
  }
}

export function newTab(number: number, room: Room): Tab {
  const { stage, network, judge, module, digest, addressFor } = room;
  const name = nameOf(number);
  let kept: Kept | undefined;
  let process: Process = { name, isAlive: false };
  let client: Client | undefined;
  let life = 0;
  let isFull = 0;
  let slow = { ms: 0, until: 0 };

  const deviceMs = (): number => (slow.until > stage.now() ? slow.ms : stage.delay("device"));

  let mustStop = false;

  function watchCore(core: Core): Core {
    let stopped: CoreTrapped | undefined;

    return {
      step: (input) => {
        if (mustStop) {
          mustStop = false;
          stopped = new CoreTrapped("planted");
          stage.saw("core of a page stopped");
        }

        if (stopped !== undefined) {
          throw stopped;
        }

        return core.step(input);
      },
    };
  }

  let armed: Array<{ moment: Moment; skip: number }> = [];
  let isStartingOver = false;

  function strike({ how, when, lasts }: Moment, me: Process): void {
    if (!me.isAlive) {
      return;
    }

    stage.note(`${me.name}: ${how} ${when}`);
    stage.saw(`page: ${how} ${when}`);

    switch (how) {
      case "crash":
        close(true);
        stage.after(lasts, `${name} opens the page again`, open);
        break;
      case "cut":
        network.sever(number);
        break;
      case "core stops":
        mustStop = true;
        break;
      case "device full":
        isFull += 1;
        break;
      case "no core":
        throw new Planted("the core does not open");
    }
  }

  function momentAt(when: Moment["when"]): Moment | undefined {
    const found = armed.find(({ moment }) => moment.when === when);

    if (found === undefined) {
      return undefined;
    }

    if (found.skip > 0) {
      found.skip -= 1;

      return undefined;
    }

    armed = armed.filter((each) => each !== found);

    return found.moment;
  }

  function keep(me: Process, next: Kept): Promise<void> {
    const ms = deviceMs();

    const during = momentAt(
      isStartingOver ? "during a write while it starts over" : "during a write",
    );

    if (during !== undefined) {
      stage.after(ms / 2, `${me.name}: in the middle of a write`, () => {
        strike(during, me);
      });
    }

    return answerLater(stage, me, ms, "keeps", async () => {
      if (isFull > 0) {
        isFull -= 1;
        stage.saw("device full");
        throw new Planted("the device is full");
      }

      kept = next;

      const after = momentAt(
        isStartingOver ? "after a write while it starts over" : "after a write",
      );

      if (after !== undefined) {
        strike(after, me);
      }
    });
  }

  async function newCore(me: Process, isFirst: boolean): Promise<Core> {
    const core = watchCore(await openCore(module));

    if (!isFirst) {
      isStartingOver = true;
      stage.saw("page starts over");

      const moment = momentAt("at a new core");

      if (moment !== undefined) {
        strike(moment, me);
      }
    }

    return core;
  }

  function open(): void {
    if (process.isAlive) {
      return;
    }

    const me: Process = { name: `${name}.${(life += 1)}`, isAlive: true };

    let cores = 0;

    process = me;
    isStartingOver = false;
    judge.opens(number);

    const opening = openClient(
      {
        openCore: () => {
          const isFirst = (cores += 1) === 1;

          return answerLater(stage, me, stage.delay("core"), "opens a core", () =>
            newCore(me, isFirst),
          );
        },
        device: {
          load: () => answerLater(stage, me, stage.delay("device"), "loads", async () => kept),
          keep: (next) => keep(me, next),
        },
        clock: clockOf(stage, me),
        connect: (listener) =>
          network.dial({ tab: number, author: name, process: me }, addressFor(number), listener),
        digest: async (content) => digest(content),
        random: () => stage.luck(`${name} waits`),
        report: (problem) => {
          if (me.isAlive) {
            judge.reported(me.name, problem, number);
          }
        },
      },
      () => {},
    );

    opening.then(
      (next) => {
        if (me.isAlive) {
          client = next;
        }
      },
      (error: unknown) => {
        stage.stop("crashed", `the page of ${name} does not open: ${String(error)}`);
      },
    );
  }

  function close(crashes: boolean): void {
    if (!process.isAlive) {
      return;
    }

    stage.saw(crashes ? "page crashed" : "page closed");

    if (!crashes) {
      client?.close();
    }

    process.isAlive = false;
    client = undefined;
    network.loseTab(number, crashes && stage.luck("page vanishes") < 0.5);
    judge.closes(number, kept);
  }

  return {
    name,
    open,
    close,
    edit: (act, card, id) => {
      const now = client;

      if (now === undefined) {
        stage.saw("edit without a page");

        return;
      }

      const me = process;
      const changes = changesOf(act, card, id);

      stage.saw(`asked to ${act}`);
      judge.asks(number, id, changes);
      now.change(changes).then(
        (given) => {
          if (me.isAlive) {
            judge.takes(id, given);
          }
        },
        (error: unknown) => {
          if (me.isAlive) {
            judge.doesNotTake(id, new Error("the page does not take it", { cause: error }));
          }
        },
      );
    },
    fill: (times) => {
      isFull = times;
    },
    slowDown: (ms, until) => {
      stage.saw("device slow");
      slow = { ms, until };
    },
    stopCore: () => {
      mustStop = client !== undefined;
    },
    arm: (moment) => {
      armed.push({ moment, skip: moment.skip });
    },
    calmDown: () => {
      isFull = 0;
      slow = { ms: 0, until: 0 };
      armed = [];
      mustStop = false;
    },
    look: () => {
      isStartingOver &&= client?.picture().connection !== "live";
    },
    client: () => client,
    kept: () => kept,
  };
}
