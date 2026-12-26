import { type Core, CoreTrapped, openCore, type Proposal } from "@sanguine.build/core";
import type { Answer, Batch, Claim, ClaimingJournal } from "@sanguine.build/journal";
import { type Clients, keepWithTimer, openRooms, type Rooms } from "@sanguine.build/room";

import { decodeCoreInput } from "../../../packages/core/gen/core.ts";
import { sayError } from "./errors.ts";
import type { Judge } from "./judge.ts";
import type { Address } from "./network.ts";
import { answerLater, clockOf, type Process, type Stage, whenAwake } from "./stage.ts";
import type { Disk } from "./storage.ts";
import { poison, type Step } from "./story.ts";

type Trouble = Extract<Step, { do: "journal" }>["how"];

type Kill = Extract<Step, { do: "kill" }>;

type Trap = Extract<Step, { do: "trap" }>["how"];

/** An error that a fault explains. */
export class Planted extends Error {
  override readonly name = "Planted";
}

export type Server = {
  readonly start: () => void;
  readonly kill: (kill: Kill) => void;
  readonly trouble: (how: Trouble, times: number) => void;
  readonly trap: (how: Trap) => void;
  /** The process stands still for so long, and then goes on where it was. */
  readonly freeze: (ms: number) => void;
  /** No question reaches the journal for so long. What is on its way still lands. */
  readonly cutOff: (ms: number) => void;
  readonly visit: (canvas: string) => void;
  readonly heal: () => void;
  /** A planned stop, and it never comes back. */
  readonly retire: () => void;
  readonly address: (canvas: string) => Address | undefined;
  /** After each event. Counts what its rooms do. */
  readonly look: () => void;
};

export type Setting = {
  readonly stage: Stage;
  readonly disk: Disk;
  /** By the name of the canvas. */
  readonly judges: ReadonlyMap<string, Judge>;
  readonly judgeOf: (canvas: string) => Judge;
  readonly module: WebAssembly.Module;
  readonly newId: () => string;
  readonly newMark: () => Uint8Array;
  readonly lost: (process: Process, quietly: boolean) => void;
};

const graceMs = 3000;

const outOfReachMs = 10_000;

const clocksDifferMs = 10_000;

const startOfTime = 1_700_000_000_000;

const isPoisoned = ({ edit }: Proposal): boolean =>
  edit.changes.some(({ kind }) => kind.case === "setField" && kind.value.field.name === poison);

const reach: Partial<Record<Trouble, "late" | "never">> = {
  "lands late": "late",
  "not stored, answer lost": "never",
  "not stored, answer unknown": "never",
  "not stored, call throws": "never",
};

const tagOf = (answer: Answer): string =>
  answer.tag === "failed" ? `failed ${answer.reason}` : answer.tag;

export function newServer(number: number, setting: Setting): Server {
  const { stage, disk, judges, judgeOf, module, newId, newMark, lost } = setting;
  const troubles: Array<Trouble> = [];
  let process: Process = { name: `server ${number}`, isAlive: false };
  let rooms: Rooms | undefined;
  let planned: Kill | undefined;
  let trap: Trap | undefined;
  let life = 0;
  let cutOffUntil = 0;
  let standstills = 0;
  let isRetired = false;
  let wasOpen: ReadonlyArray<string> = [];

  const stateOf = (canvas: string) => rooms?.state(canvas) ?? "down";

  const openRoomsNow = (): ReadonlyArray<string> =>
    [...judges.keys()].filter((canvas) => !["closed", "down"].includes(stateOf(canvas)));

  function coreStops(proposals: ReadonlyArray<Proposal>): void {
    for (const judge of judges.values()) {
      judge.coreStops(
        process.name,
        proposals.map(({ edit }) => edit.digest),
      );
    }
  }

  function end(kill: Kill): boolean {
    if (!kill.gently || rooms === undefined) {
      die(kill);

      return true;
    }

    const closing = process;

    planned = undefined;
    stage.saw(`stopped ${kill.when}`);

    if (openRoomsNow().length > 1) {
      stage.saw("server closed with two rooms");
    }

    const stopped = rooms.stop();

    rooms = undefined;
    void stopped.then(() => {
      if (closing.isAlive) {
        for (const judge of judges.values()) {
          judge.stops(closing.name);
        }
      }
    });
    stage.after(graceMs, `${closing.name}: its time is over`, () => {
      if (process === closing) {
        die(kill);
      }
    });

    return false;
  }

  function die(kill: Kill): void {
    if (!process.isAlive) {
      return;
    }

    process.isAlive = false;
    rooms = undefined;
    planned = undefined;
    trap = undefined;
    stage.note(`${process.name} is dead`);
    stage.saw(kill.gently ? "server died after it closed" : `killed ${kill.when}`);
    stage.saw(kill.vanishes ? "server vanished" : "server refused after its death");
    lost(process, kill.vanishes);

    if (!isRetired) {
      stage.after(kill.down, `server ${number} comes back`, start);
    }
  }

  const dieIf = (when: Kill["when"]): boolean => {
    if (planned?.when !== when) {
      return false;
    }

    return end(planned);
  };

  const takeTrouble = (fits: (trouble: Trouble) => boolean): Trouble | undefined => {
    const at = troubles.findIndex(fits);

    return at === -1 ? undefined : troubles.splice(at, 1)[0];
  };

  const isCutOff = (): boolean => stage.now() < cutOffUntil;

  const isAboutQuestion = (trouble: Trouble): boolean => trouble.startsWith("question ");

  const isAboutCommit = (trouble: Trouble): boolean =>
    !trouble.endsWith(" fails") && !isAboutQuestion(trouble);

  function heardAs(trouble: Trouble | undefined, answer: Answer): Answer | "nothing" | "throws" {
    switch (trouble) {
      case "stored, answer lost":
      case "not stored, answer lost":
        return "nothing";
      case "stored, answer unknown":
      case "not stored, answer unknown":
        return { tag: "unknown" };
      case "stored, call throws":
      case "not stored, call throws":
        return "throws";
      default:
        return answer;
    }
  }

  function commit(journal: ClaimingJournal, me: Process, batch: Batch): Promise<Answer> {
    return new Promise((resolve, reject) => {
      if (!me.isAlive) {
        return;
      }

      const judge = judgeOf(batch.canvas);
      const attempt = judge.sends(me.name, batch);

      const isGroup = batch.entries.length > 1;

      const trouble = isCutOff()
        ? "not stored, answer lost"
        : takeTrouble((each) => isAboutCommit(each) && (each !== "group too large" || isGroup));

      if (trouble !== undefined) {
        stage.saw(`journal: ${trouble}`);
      }

      const settle = (answer: Answer, ms: number) => {
        const heard = heardAs(trouble, answer);

        if (heard === "nothing") {
          stage.saw(`answer lost: ${tagOf(answer)}`);

          return;
        }

        const hear = () => {
          if (!me.isAlive) {
            return;
          }

          if (heard === "throws") {
            stage.saw("answer: throws");
            attempt.hears({ tag: "unknown" });
            reject(new Planted("the connection to the journal broke"));

            return;
          }

          const isLate = attempt.isOld();

          stage.saw(`answer${isLate ? " late" : ""}: ${tagOf(heard)}`);
          attempt.hears(heard);
          resolve(heard);
        };

        stage.after(ms, `${me.name}: hears about ${batch.batchId}`, () => {
          whenAwake(me, hear);
        });
      };

      if (trouble === "unavailable" || trouble?.endsWith("too large") === true) {
        const reason = trouble === "unavailable" ? "unavailable" : "too_large";

        settle({ tag: "failed", reason }, stage.delay("commit"));

        return;
      }

      const isLost = dieIf("before the commit") || reach[trouble ?? "unavailable"] === "never";

      if (isLost) {
        settle({ tag: "unknown" }, stage.delay("commit"));

        return;
      }

      const isOrphan = dieIf("during the commit");

      const travel =
        reach[trouble ?? "unavailable"] === "late" || (isOrphan && stage.luck("orphan") < 0.5)
          ? 4000 + 14_000 * stage.luck("lands late")
          : stage.delay("commit");

      stage.after(travel, `${me.name}: ${batch.batchId} reaches the journal`, () => {
        const before = judge.stored();

        stage.wait(
          journal.commit(batch).then((answer) => {
            judge.reached(batch, before, answer);
            stage.note(`the journal says ${JSON.stringify(answer)}`);
            stage.saw(`journal said ${tagOf(answer)}`);

            if (isOrphan) {
              stage.saw(`batch of a dead server: ${tagOf(answer)}`);
            }

            if (answer.tag === "stored") {
              dieIf("after the commit");
            }

            const answerMs =
              trouble === "stored, answer late"
                ? 5000 + 10_000 * stage.luck("answers late")
                : stage.delay("answer");

            settle(answer, answerMs);
          }),
        );
      });
    });
  }

  function mustStop(input: Uint8Array): boolean {
    const decoded = decodeCoreInput(input);

    if (!decoded.ok || decoded.value.kind.case !== "decide") {
      return false;
    }

    const { proposals } = decoded.value.kind.value;

    if (proposals.some(isPoisoned)) {
      stage.saw("core stopped by an edit");
      coreStops(proposals);

      return true;
    }

    if (trap === "any" || (trap === "group" && proposals.length > 1)) {
      stage.saw(`core stopped by ${proposals.length > 1 ? "a group" : "chance"}`);
      trap = undefined;
      coreStops(proposals);

      return true;
    }

    return false;
  }

  function watchCore(core: Core): Core {
    let stopped: CoreTrapped | undefined;

    return {
      ...core,
      step: (input) => {
        if (stopped === undefined && mustStop(input)) {
          stopped = new CoreTrapped("planted");
        }

        if (stopped !== undefined) {
          throw stopped;
        }

        return core.step(input);
      },
    };
  }

  function start(): void {
    if (isRetired) {
      return;
    }

    const me: Process = { name: `server ${number}.${(life += 1)}`, isAlive: true };
    const { journal, clients } = disk.open();

    const toJournal = <T>(what: string, act: () => Promise<T>): Promise<T> => {
      if (isCutOff()) {
        stage.saw("journal out of reach");

        return answerLater(stage, me, outOfReachMs, `${what} gets no answer`, () =>
          Promise.reject(new Planted("the journal is out of reach")),
        );
      }

      return answerLater(stage, me, stage.delay(what), what, act);
    };

    const ask = <T>(what: string, trouble: Trouble, act: () => Promise<T>): Promise<T> =>
      toJournal(what, async () => {
        if (takeTrouble((each) => each === trouble) !== undefined) {
          stage.saw(`journal: ${trouble}`);
          throw new Planted(trouble);
        }

        return act();
      });

    const address = `server ${number}`;
    const claimed = new Map<string, Claim>();
    const isElsewhere = new Set<string>();
    const unheard = new Map<string, { readonly inOutage: boolean; readonly standstills: number }>();

    const guarded: ClaimingJournal = {
      claim: (wanted, ...question) => {
        dieIf("at the claim");

        const open = { inOutage: isCutOff(), standstills };

        unheard.set(wanted, open);

        const answered = ask("claim", "claim fails", async () => {
          const answer = await journal.claim(wanted, ...question);

          stage.saw(`claim: ${answer.tag}`);
          isElsewhere.delete(wanted);

          if (answer.tag === "held" && !["", address].includes(answer.address)) {
            isElsewhere.add(wanted);
          }

          if (answer.tag === "claimed" && claimed.get(wanted)?.fence !== answer.fence) {
            claimed.set(wanted, answer);
            judgeOf(wanted).claims(me.name, answer);
          }

          return answer;
        });

        return answered.then((answer) => {
          if (unheard.get(wanted) === open && open.standstills === standstills) {
            unheard.delete(wanted);
          }

          return answer;
        });
      },
      extend: (owners) =>
        toJournal("extend", async () => {
          const answers = await journal.extend(owners);

          for (const answer of answers) {
            stage.saw(`extend: ${answer}`);
          }

          return answers;
        }),
      giveBack: (owner) =>
        toJournal("give back", async () => {
          await journal.giveBack(owner);
          stage.saw("a canvas was given back");
          judgeOf(owner.canvas).givesBack(owner.fence);
        }),
      read: (from, after) => {
        const { canvas: wanted, history } = from;

        judgeOf(wanted).asksToRead(me.name, wanted, history, after);
        dieIf("at the read");

        return ask("read", "read fails", async () => {
          const reading = await journal.read(from, after);

          if (reading.tag === "entries") {
            judgeOf(wanted).hasRead(me.name, after + reading.entries.length);
          }

          return reading;
        });
      },
      commit: (batch) => commit(journal, me, batch),
      find: (from, ids) => toJournal("find", () => journal.find(from, ids)),
      renew: (owner) => {
        const hears = judgeOf(owner.canvas).asksIfOwner(me.name);
        const trouble = isCutOff() ? "question unanswered" : takeTrouble(isAboutQuestion);

        if (trouble !== undefined) {
          stage.saw(`journal: ${trouble}`);
        }

        if (trouble === "question unanswered") {
          return new Promise(() => {});
        }

        return answerLater(stage, me, stage.delay("renew"), "renew", async () => {
          if (trouble !== undefined) {
            throw new Planted(trouble);
          }

          const answer = await journal.renew(owner);

          stage.saw(`question: ${answer}`);
          hears(answer === "held");

          return answer;
        });
      },
    };

    const known: Clients = {
      knows: (wanted, client, sender) =>
        ask("client id", "client id fails", () => clients.knows(wanted, client, sender)),
      remember: (wanted, client, sender) => {
        judgeOf(wanted).remembers(me.name, client);
        dieIf("at a new client id");

        return ask("new client id", "client id fails", () =>
          clients.remember(wanted, client, sender),
        );
      },
    };

    const clockAt = startOfTime + clocksDifferMs * stage.luck("clock");

    const clock = clockOf(stage, me);

    const claims = keepWithTimer({
      ...{ journal: guarded, address, newId, steady: stage.now },
      clock: { ...clock, now: () => clockAt + stage.now() },
      mayLiveAt: (other) => other !== address,
    });

    process = me;
    rooms = openRooms({
      grantsHolds: true,
      ...{ claims, journal: guarded, clients: known, newId, newMark },
      nextTurn: () => clock.sleep(0, new AbortController().signal),
      clock: { ...clock, now: () => clockAt + stage.now() },
      openCore: () => {
        dieIf("at a new core");

        return answerLater(stage, me, stage.delay("core"), "opens a core", async () =>
          watchCore(await openCore(module)),
        );
      },
      report: ({ canvas, error }) => {
        const question = unheard.get(canvas);

        const isExplained =
          question !== undefined && (question.inOutage || question.standstills < standstills);

        if (isElsewhere.has(canvas) && sayError(error).includes("another server has the canvas")) {
          stage.saw("canvas not opened, another server has it");
        } else if (isExplained && sayError(error).includes("nobody answers who has the canvas")) {
          stage.saw("canvas not opened, the server heard no answer");
        } else if (me.isAlive) {
          judgeOf(canvas).reported(me.name, error);
        }
      },
    });
  }

  start();

  return {
    start,
    kill: (kill) => {
      if (kill.when === "now") {
        end(kill);
      } else {
        planned = kill;
      }
    },
    trouble: (how, times) => {
      troubles.push(...Array.from({ length: times }, () => how));
    },
    trap: (how) => {
      trap = how;
    },
    freeze: (ms) => {
      const frozen = process;

      if (!frozen.isAlive || frozen.held !== undefined) {
        return;
      }

      frozen.held = [];
      standstills += 1;
      stage.saw("server stood still");
      stage.after(ms, `${frozen.name} goes on`, () => {
        const { held = [] } = frozen;

        frozen.held = undefined;

        for (const act of held) {
          act();
        }
      });
    },
    cutOff: (ms) => {
      cutOffUntil = Math.max(cutOffUntil, stage.now() + ms);
    },
    visit: (canvas) => {
      const seat = rooms?.join(canvas, {
        sender: { id: "stranger" },
        send: () => {},
        close: () => {},
      });

      stage.saw("stranger");
      stage.after(1000, `the stranger leaves server ${number}`, () => {
        if (process.isAlive) {
          seat?.leave();
        }
      });
    },
    heal: () => {
      troubles.length = 0;
      cutOffUntil = 0;
      planned = undefined;
      trap = undefined;
    },
    retire: () => {
      isRetired = true;
      end({
        ...{ do: "kill", at: 0, server: number, when: "now", down: 0, vanishes: false },
        gently: true,
      });
    },
    address: (canvas) => {
      const now = rooms;

      return now && { process, join: (peer) => now.join(canvas, peer) };
    },
    look: () => {
      const open = openRoomsNow();

      for (const canvas of judges.keys()) {
        stage.saw(`room ${stateOf(canvas)}`);
      }

      if (open.length > 1) {
        stage.saw("two rooms open in one server");
      }

      if (open.length > 0 && wasOpen.some((canvas) => !open.includes(canvas))) {
        stage.saw("room ended beside another");
      }

      wasOpen = open;
    },
  };
}
