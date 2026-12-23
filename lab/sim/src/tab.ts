import { type Client, type Kept, openClient } from "@sanguine.build/client";
import { type Core, CoreTrapped, openCore } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";

import type { Judge } from "./judge.ts";
import type { Address, Network } from "./network.ts";
import { Planted, poison } from "./server.ts";
import { answerLater, clockOf, type Process, type Stage } from "./stage.ts";
import { nameOf, type Step } from "./story.ts";

type Act = Extract<Step, { do: "edit" }>["act"];

export type Tab = {
  readonly name: string;
  readonly open: () => void;
  readonly close: (crashes: boolean) => void;
  readonly edit: (act: Act, card: number, id: number) => void;
  readonly fill: (times: number) => void;
  readonly slowDown: (ms: number, until: number) => void;
  readonly stopCore: () => void;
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

  const deviceMs = (): number =>
    slow.until > stage.now() ? slow.ms : stage.delay("device");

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

  function open(): void {
    if (process.isAlive) {
      return;
    }

    const me: Process = { name: `${name}.${(life += 1)}`, isAlive: true };

    process = me;
    judge.opens(number);

    const opening = openClient(
      {
        openCore: () =>
          answerLater(stage, me, stage.delay("core"), "opens a core", async () =>
            watchCore(await openCore(module)),
          ),
        device: {
          load: () => answerLater(stage, me, stage.delay("device"), "loads", async () => kept),
          keep: (next) =>
            answerLater(stage, me, deviceMs(), "keeps", async () => {
              if (isFull > 0) {
                isFull -= 1;
                stage.saw("device full");
                throw new Planted("the device is full");
              }

              kept = next;
            }),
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
        stage.fail("unexplained problem", `the page of ${name} does not open: ${String(error)}`);
      },
    );
  }

  return {
    name,
    open,
    close: (crashes) => {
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
    },
    edit: (act, card, id) => {
      const now = client;

      if (now === undefined) {
        stage.saw("edit without a page");

        return;
      }

      const me = process;
      const changes = changesOf(act, card, id);

      judge.asks(number, id, changes);
      now.change(changes).then(
        (given) => {
          if (me.isAlive) {
            judge.takes(id, given);
          }
        },
        (error: unknown) => {
          if (me.isAlive) {
            judge.doesNotTake(id, error);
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
    client: () => client,
    kept: () => kept,
  };
}
