import { gunzipSync, gzipSync } from "node:zlib";

import { type Core, CoreTrapped, openCore, type Proposal, settledIn } from "@sanguine.build/core";
import { version } from "@sanguine.build/core/inside";
import { type AwayCore, checkSnapshot } from "@sanguine.build/checker";
import type { Answer, Batch, Claim, ClaimingJournal } from "@sanguine.build/journal";
import {
  type EndAccess,
  type EndResult,
  keepWithTimer,
  openRooms,
  type Packer,
  type Peer,
  type Rooms,
  type SnapshotHost,
} from "@sanguine.build/room";

import { decodeCoreInput } from "../../../packages/core/gen/core.ts";
import { sayError } from "./errors.ts";
import { hex } from "./books.ts";
import { watchGrants } from "./grants.ts";
import type { Judge } from "./judge.ts";
import type { Address } from "./network.ts";
import { answerLater, clockOf, type Process, type Stage, whenAwake } from "./stage.ts";
import type { Disk } from "./storage.ts";
import { claimTroubles, poison, type Step } from "./story.ts";
import { type Asked, type Waits, watchWaits } from "./waits.ts";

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
  /** No question reaches the journal for so long. What is on its way still lands. */
  readonly cutOff: (ms: number) => void;
  readonly visit: (canvas: string) => void;
  /** Everything that it does or hears waits until then. Its clocks go on. */
  readonly standStill: (ms: number) => void;
  readonly heal: () => void;
  /** A planned stop, and it never comes back. */
  readonly retire: () => void;
  readonly address: (canvas: string) => Address | undefined;
  readonly endAccess: (
    canvas: string,
    request: EndAccess,
    takeover?: "owner_unreachable",
  ) => Promise<EndResult>;
  readonly isOpen: (canvas: string) => boolean;
  readonly isAlive: () => boolean;
  /** After each event. Counts what its rooms do. */
  readonly look: () => void;
};

export type Setting = {
  readonly stage: Stage;
  readonly disk: Disk;
  /** By the name of the canvas. */
  readonly judges: ReadonlyMap<string, Judge>;
  readonly judgeOf: (canvas: string) => Judge;
  /** The app's own list of removed people, from the moment that it asked for the removal. */
  readonly removedByApp: (canvas: string, personId: string) => boolean;
  readonly module: WebAssembly.Module;
  readonly newId: () => string;
  readonly newMark: () => Uint8Array;
  readonly digest: (content: Uint8Array) => Uint8Array;
  readonly lost: (process: Process, quietly: boolean) => void;
  /** The canvases of which the story damaged a snapshot. */
  readonly damaged: ReadonlySet<string>;
  /** The digests of the edits that no core can load. */
  readonly unreadable: ReadonlySet<string>;
};

const graceMs = 3000;

const outOfReachMs = 10_000;

const lateListMs = 7000;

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

const isAboutDamage = (error: Error): boolean =>
  (error.message.startsWith("the snapshot ") && error.message.endsWith(" is damaged (P8)")) ||
  sayError(error).endsWith(" does not load a second time: damaged");

const lastReadable = ({ message }: Error): number | undefined => {
  const position = /^entry (?<position>\d+) of .* stops the core/u.exec(message)?.groups?.[
    "position"
  ];

  return position === undefined ? undefined : Number(position) - 1;
};

const simplePacker: Packer = {
  pack: async (part) => new Uint8Array(gzipSync(part)),
  unpack: async (packed) => {
    try {
      return { ok: true, bytes: new Uint8Array(gunzipSync(packed)) };
    } catch {
      return { ok: false, reason: "broken" };
    }
  },
};

function coreOf(module: WebAssembly.Module): AwayCore {
  const core = openCore(module);

  return {
    version,
    step: async (input) => (await core).step(input),
    [Symbol.asyncDispose]: async () => {},
  };
}

const keepsAll = 1_000_000;

export function newServer(number: number, setting: Setting): Server {
  const { stage, disk, judges, judgeOf, removedByApp, module, newId, newMark, digest, lost } =
    setting;

  const { damaged, unreadable } = setting;
  const troubles: Array<Trouble> = [];
  let process: Process = { name: `server ${number}`, isAlive: false };
  let rooms: Rooms | undefined;
  let planned: Kill | undefined;
  let trap: Trap | undefined;
  let life = 0;
  let cutOffUntil = 0;
  let standstills = 0;
  let waiting: Waits | undefined;
  let isRetired = false;
  let wasOpen: ReadonlyArray<string> = [];
  const saving = new Map<string, Process>();
  const endCalls = new Set<() => void>();

  const stateOf = (canvas: string) => rooms?.state(canvas) ?? "down";

  function vouched(canvas: string, peer: Peer): Peer {
    if (stage.story.servers === 1) {
      return peer;
    }

    let isWelcome = false;

    return {
      ...peer,
      send: (bytes) => {
        isWelcome ||= !judgeOf(canvas).isRemoved(peer.sender.agent?.personId ?? peer.sender.id);

        if (isWelcome) {
          peer.send(bytes);
        } else {
          peer.close();
        }
      },
    };
  }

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

    if ([...saving.values()].includes(closing)) {
      stage.saw("a planned stop with a save on its way");
    }

    if (openRoomsNow().length > 1) {
      stage.saw("server closed with two rooms");
    }

    for (const cancel of [...endCalls]) {
      cancel();
    }

    endCalls.clear();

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

    for (const cancel of [...endCalls]) {
      cancel();
    }

    endCalls.clear();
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

  const isAboutSnapshot = (trouble: Trouble): boolean => trouble.startsWith("snapshot ");

  const isAboutClaim = (trouble: Trouble): boolean =>
    claimTroubles.some((each) => each === trouble);

  const isAboutCommit = (trouble: Trouble): boolean =>
    !isAboutSnapshot(trouble) &&
    !trouble.endsWith(" fails") &&
    !isAboutQuestion(trouble) &&
    !isAboutClaim(trouble);

  const takeClaimTrouble = (call: "claim" | "extend" | "give back"): Trouble | undefined => {
    const trouble = takeTrouble((each) => isAboutClaim(each) && each.startsWith(call));

    if (trouble !== undefined) {
      stage.saw(`journal: ${trouble}`);
    }

    return trouble;
  };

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

      saving.set(batch.batchId, me);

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
          saving.delete(batch.batchId);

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
          whenAwake(stage, me, "news", hear);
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

  const stoppedBy = new Set<string>();

  const grants = new WeakMap<Core, ReturnType<typeof watchGrants>>();

  function mustStop(core: Core, input: Uint8Array): boolean {
    const decoded = decodeCoreInput(input);

    if (decoded.ok && decoded.value.kind.case === "snapshot" && trap === "snapshot") {
      stage.saw("core stopped at a snapshot");
      trap = undefined;

      return true;
    }

    if (decoded.ok && decoded.value.kind.case === "load") {
      return decoded.value.kind.value.entries.some((entry) => {
        const saved = settledIn(entry);

        const stops = saved !== undefined && unreadable.has(hex(saved.digest));

        if (stops) {
          stoppedBy.add(hex(saved.digest));
        }

        return stops;
      });
    }

    if (!decoded.ok || decoded.value.kind.case !== "decide") {
      return false;
    }

    const { proposals, heldIds } = decoded.value.kind.value;
    grants.get(core)?.check(heldIds);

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

    const watched: Core = {
      ...core,
      step: (input) => {
        if (stopped === undefined && mustStop(watched, input)) {
          stopped = new CoreTrapped("planted");
        }

        if (stopped !== undefined) {
          throw stopped;
        }

        return core.step(input);
      },
    };

    return watched;
  }

  function start(): void {
    if (isRetired) {
      return;
    }

    const me: Process = { name: `server ${number}.${(life += 1)}`, isAlive: true };
    const { journal, clients } = disk.open();
    const keptLogBytes = [0, 2000, keepsAll][Math.floor(3 * stage.luck("kept log"))] ?? keepsAll;

    const waits = watchWaits({
      ...{ now: stage.now, saw: stage.saw, stillUntil: () => me.still?.until ?? -Infinity },
      object: (canvas, error) => {
        judgeOf(canvas).reported(me.name, error);
      },
    });

    waiting = waits;

    const toJournal = <T>(
      what: string,
      act: () => Promise<T>,
      ms = stage.delay(what),
    ): Promise<T> => {
      if (isCutOff()) {
        stage.saw("journal out of reach");

        return answerLater(stage, me, outOfReachMs, `${what} gets no answer`, () =>
          Promise.reject(new Planted("the journal is out of reach")),
        );
      }

      return answerLater(stage, me, ms, what, act);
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
    const unheard = new Map<string, { isLost: boolean; readonly standstills: number }>();

    const guarded: ClaimingJournal = {
      claim: (wanted, ...question) => {
        dieIf("at the claim");

        const asked = { isLost: isCutOff(), standstills };

        unheard.set(wanted, asked);

        const answered = ask("claim", "claim fails", async () => {
          const answer = await journal.claim(wanted, ...question);

          stage.saw(`claim: ${answer.tag}`);
          isElsewhere.delete(wanted);

          if (answer.tag === "held" && answer.address !== "") {
            isElsewhere.add(wanted);
          }

          if (answer.tag === "claimed" && claimed.get(wanted)?.fence !== answer.fence) {
            claimed.set(wanted, answer);
            judgeOf(wanted).claims(me.name, answer);
          }

          asked.isLost = answer.tag === "claimed" && takeClaimTrouble("claim") !== undefined;

          return answer;
        });

        return new Promise((resolve, reject) => {
          answered.then((answer) => {
            if (asked.isLost) {
              return;
            }

            if (unheard.get(wanted) === asked && asked.standstills === standstills) {
              unheard.delete(wanted);
            }

            if (answer.tag === "claimed") {
              judgeOf(wanted).hearsClaim(me.name, answer);
            }

            resolve(answer);
          }, reject);
        });
      },
      extend: (owners) => {
        const trouble = takeClaimTrouble("extend");

        if (trouble === "extend unanswered") {
          return new Promise(() => {});
        }

        const ms =
          trouble === "extend slow" ? 1000 + 5000 * stage.luck("slow") : stage.delay("extend");

        return toJournal(
          "extend",
          async () => {
            if (trouble === "extend fails") {
              throw new Planted(trouble);
            }

            const answers =
              trouble === "extend busy"
                ? owners.map(() => "busy" as const)
                : await journal.extend(owners);

            for (const answer of answers) {
              stage.saw(`extend: ${answer}`);

              if (
                answer === "lost" &&
                me.still !== undefined &&
                me.still.until > stage.now() - 2000
              ) {
                stage.saw("a server that stood still lost its canvas");
              }
            }

            return answers;
          },
          ms,
        );
      },
      giveBack: (owner, isFree) =>
        takeClaimTrouble("give back") === undefined
          ? toJournal("give back", async () => {
              await journal.giveBack(owner, isFree);

              if (me === process && rooms !== undefined) {
                stage.saw("a canvas that nobody used left the memory");
              }

              stage.saw(
                isFree ? "a canvas was given back" : "a canvas was given back, and agents wait",
              );
              judgeOf(owner.canvas).givesBack(owner.fence);
            })
          : new Promise(() => {}),
      read: (from, after) => {
        const { canvas: wanted, history } = from;

        const isOpening = judgeOf(wanted).asksToRead(me.name, wanted, history, after, {
          forgets: keptLogBytes < keepsAll,
          unreadable,
        });

        dieIf("at the read");

        const answer = ask("read", "read fails", async () => {
          const reading = await journal.read(from, after);

          if (isOpening && reading.tag === "entries") {
            judgeOf(wanted).hasRead(me.name, after + reading.entries.length);
          }

          return reading;
        });

        void answer.then(
          ({ tag }) => {
            if (!isOpening && tag === "entries") {
              judgeOf(wanted).hasReadOlder(me.name, after);
            }
          },
          () => {},
        );

        return answer;
      },
      commit: (batch) => commit(journal, me, batch),
      find: async (from, ids) => {
        const hears = judgeOf(from.canvas).looks(me.name, ids);

        const finding = await toJournal("find", () => journal.find(from, ids), stage.delay("read"));

        hears();

        return finding;
      },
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

    const step = <T extends { readonly tag: string }>(
      what: string,
      act: () => Promise<T>,
      readWhileOpening?: string,
    ): Promise<T> => {
      if (dieIf("before a snapshot step")) {
        return new Promise(() => {});
      }

      const trouble = takeTrouble(isAboutSnapshot);

      if (trouble !== undefined) {
        stage.saw(`journal: ${trouble}`);
      }

      const answer = toJournal(
        what,
        async () => {
          if (trouble === "snapshot step fails") {
            throw new Planted(trouble);
          }

          const said = await act();

          stage.saw(`${what}: ${said.tag}`);
          dieIf("after a snapshot step");

          return said;
        },
        stage.delay("snapshot"),
      );

      if (trouble === "snapshot answer lost") {
        if (readWhileOpening !== undefined) {
          waits.loses(readWhileOpening);
        }

        answer.catch(() => {});

        return new Promise(() => {});
      }

      return answer;
    };

    const snapshots: SnapshotHost = {
      growth: { leastBytes: 250, partBytes: 250 },
      packer: simplePacker,
      journal: {
        beginSnapshot: (...asked) => step("snapshot begun", () => journal.beginSnapshot(...asked)),
        writePart: (part) => step("snapshot part written", () => journal.writePart(part)),
        publishSnapshot: (...asked) =>
          step("snapshot published", () => journal.publishSnapshot(...asked)),
        storeVerdict: (owner, name, isGood) =>
          step(isGood ? "snapshot checked" : "snapshot found wrong", () =>
            journal.storeVerdict(owner, name, isGood),
          ),
        removeSnapshot: (owner, name, why) =>
          step(`snapshot removed, ${why}`, () => journal.removeSnapshot(owner, name, why)),
        allowSnapshots: journal.allowSnapshots,
        deleteLeftover: (canvas) => step("old part deleted", () => journal.deleteLeftover(canvas)),
        listSnapshots: (from) => {
          waits.opens(from.canvas);

          return step(
            "snapshots listed",
            async () => {
              const list = await journal.listSnapshots(from);

              if (list.tag === "snapshots") {
                judgeOf(from.canvas).hasListed(
                  me.name,
                  list.snapshots.flatMap(({ state, position }) =>
                    state === "checked" ? [position] : [],
                  ),
                );
              }

              return list;
            },
            from.canvas,
          );
        },
        readPart: (place, ...part) =>
          step("snapshot part read", () => journal.readPart(place, ...part), place.canvas),
      },
      check: (place, name, stopped) =>
        answerLater(stage, me, stage.delay("check"), "checks a snapshot", () =>
          checkSnapshot({
            ...{ journal, place, name, stopped, sleep: async () => {} },
            openCore: () => coreOf(module),
          }),
        ),
    };

    const askList = <T>(what: string, act: () => Promise<T>): Asked<T> => {
      const isCut = isCutOff();

      const isLate =
        !isCut && takeTrouble((each) => each === "client id answers late") !== undefined;

      const answer = ask(what, "client id fails", act);

      const late = async (): Promise<T> => {
        const given = await answer;

        return answerLater(stage, me, lateListMs, `${what} is answered late`, async () => {
          stage.saw("journal: client id answers late");

          return given;
        });
      };

      return { isHindered: isCut || isLate, answer: isLate ? late() : answer };
    };

    const known = waits.clients({
      knows: (wanted, client, sender) =>
        askList("client id", () => clients.knows(wanted, client, sender)),
      remember: (wanted, client, sender) => {
        judgeOf(wanted).remembers(me.name, client);
        dieIf("at a new client id");

        return askList("new client id", () => clients.remember(wanted, client, sender));
      },
    });

    const clockAt = startOfTime + clocksDifferMs * stage.luck("clock");

    const clock = clockOf(stage, me);

    const claims = keepWithTimer({
      ...{ journal: guarded, address, newId, steady: stage.now },
      clock: { ...clock, now: () => clockAt + stage.now() },
      mayLiveAt: (other) => other !== address,
    });

    process = me;
    stoppedBy.clear();
    rooms = openRooms({
      grantsHolds: true,
      observeHolds: (core, canvas) => {
        const ledger = watchGrants(stage, (group, ids) => {
          judgeOf(canvas).openedGroup(
            me.name,
            group.map(({ edit }) => edit),
            ids,
          );
        });

        grants.set(core, ledger);

        return {
          ...ledger,
          settledRefusal: (edit) => judgeOf(canvas).settledRefusal(me.name, edit),
        };
      },
      memory: { keptLogBytes },
      ...{ claims, journal: guarded, clients: known, newId, newMark, digest, snapshots },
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
          question !== undefined && (question.isLost || question.standstills < standstills);

        if (isElsewhere.has(canvas) && sayError(error).includes("another server has the canvas")) {
          stage.saw("canvas not opened, another server has it");
        } else if (me.isAlive && damaged.has(canvas) && isAboutDamage(error)) {
          stage.saw("damaged snapshot reported");
        } else if (
          me.isAlive &&
          damaged.has(canvas) &&
          error.message ===
            `"${canvas}" lost its opening snapshot to damage. New edits wait for a checked snapshot because the server cannot count the older bytes (P8)`
        ) {
          stage.saw("edits wait after snapshot damage");
        } else if (me.isAlive && lastReadable(error) !== undefined) {
          stage.saw("a canvas can only be read");
          judgeOf(canvas).canOnlyRead(me.name, lastReadable(error) ?? 0, stoppedBy);
        } else if (
          me.isAlive &&
          sayError(error).includes("the journal gave no answer in") &&
          waits.explainsOpening(canvas)
        ) {
          stage.saw("canvas not opened, the journal gave no answer");
        } else if (isExplained && sayError(error).includes("nobody answers who has the canvas")) {
          stage.saw("canvas not opened, no answer to the claim");
        } else if (
          question !== undefined &&
          question.standstills < standstills &&
          sayError(error).includes("another server has the canvas")
        ) {
          stage.saw("canvas not opened, the server stood still too long");
        } else if (
          me.isAlive &&
          sayError(error).includes("the list of client ids gave no answer")
        ) {
          waits.pageGivenUp({ canvas, error });
        } else if (rooms === undefined && sayError(error).includes("the server is closed")) {
          stage.saw("server closed before end of access");
        } else if (
          sayError(error).includes("could not end access, because This operation was aborted") &&
          ["closed", "down"].includes(stateOf(canvas))
        ) {
          stage.saw("room stopped during end of access");
        } else if (
          stage.story.servers > 1 &&
          sayError(error).includes("the access lookup lost its claim: other_fence")
        ) {
          stage.saw("canvas taken during end of access");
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
      if (kill.when === "now" && kill.gently) {
        whenAwake(stage, process, "news", () => {
          end(kill);
        });
      } else if (kill.when === "now") {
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
    cutOff: (ms) => {
      cutOffUntil = Math.max(cutOffUntil, stage.now() + ms);
    },
    visit: (canvas) => {
      whenAwake(stage, process, "news", () => {
        const now = rooms;
        const stranger = { sender: { id: "stranger" }, send: () => {}, close: () => {} };

        const seat = now && waiting?.enter(canvas, stranger, (inner) => now.join(canvas, inner));

        stage.saw("stranger");
        stage.after(1000, `the stranger leaves server ${number}`, () => {
          whenAwake(stage, process, "news", () => {
            if (process.isAlive) {
              seat?.leave();
            }
          });
        });
      });
    },
    standStill: (ms) => {
      if (process.isAlive) {
        process.still = {
          until: Math.max(process.still?.until ?? 0, stage.now() + ms),
          timersFirst: stage.luck("timers first") < 0.5,
        };
        standstills += 1;
        stage.saw("a server stood still");
      }
    },
    heal: () => {
      troubles.length = 0;
      cutOffUntil = 0;
      planned = undefined;
      trap = undefined;
    },
    retire: () => {
      isRetired = true;
      whenAwake(stage, process, "news", () => {
        end({
          ...{ do: "kill", at: 0, server: number, when: "now", down: 0, vanishes: false },
          gently: true,
        });
      });
    },
    address: (canvas) => {
      const now = rooms;

      const waits = waiting;

      return (
        now &&
        waits && {
          process,
          accepts: (sender) =>
            !removedByApp(canvas, sender.agent?.personId ?? sender.id) &&
            !judgeOf(canvas).isRemoved(sender.agent?.personId ?? sender.id),
          join: (peer) =>
            waits.enter(canvas, peer, (inner) => now.join(canvas, vouched(canvas, inner))),
        }
      );
    },
    endAccess: (canvas, request, takeover) =>
      new Promise<EndResult>((resolve) => {
        let isSettled = false;
        const dead = Promise.withResolvers<EndResult>();

        const settle = (answer: EndResult) => {
          if (isSettled) {
            return;
          }

          isSettled = true;
          endCalls.delete(cancel);
          resolve(answer);
        };

        const cancel = () => {
          dead.resolve({ tag: "not_yet" });
          settle({ tag: "not_yet" });
        };

        endCalls.add(cancel);

        if (!process.isAlive) {
          settle({ tag: "not_yet" });

          return;
        }

        whenAwake(stage, process, "news", () => {
          const now = rooms;

          if (now === undefined || !process.isAlive) {
            settle({ tag: "not_yet" });

            return;
          }

          void Promise.race([now.endAccess(canvas, request, takeover), dead.promise]).then(
            (answer) => {
              if (isSettled) {
                return;
              }

              if (answer.tag === "stored") {
                judgeOf(canvas).look();
              }

              settle(answer);
            },
            (error: unknown) => {
              if (isSettled) {
                return;
              }

              stage.stop(
                "crashed",
                `${process.name} could not end access: ${error instanceof Error ? sayError(error) : String(error)}`,
              );
              settle({ tag: "not_yet" });
            },
          );
        });
      }),
    isOpen: (canvas) =>
      process.isAlive && rooms !== undefined && !["closed", "down"].includes(stateOf(canvas)),
    isAlive: () => process.isAlive,
    look: () => {
      if (process.isAlive) {
        waiting?.look();
      }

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
