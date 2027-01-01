import { expect, test } from "vite-plus/test";
import {
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreOutput,
  GrantSource,
  type Grant,
} from "../../packages/core/gen/core.ts";
import { create, decide, edit, newCore, preview, stored } from "../../packages/core/test/words.ts";
import { checkGroup, emptyAccess, followAccess } from "../protocol/removal/access.ts";
import { encodeInput, send, type Core } from "../src/core.ts";
import { generate } from "../src/generate.ts";
import { Fault, type CoreInputKind } from "../src/messages.ts";
import { openModel } from "../src/model.ts";

const can = {
  canView: true,
  canEdit: true,
  canSuggest: false,
  canComment: false,
  canAdmin: false,
  canApprove: false,
  canExport: false,
};

const signed = { source: GrantSource.signed, passPosition: 0, can };
const trusted = { source: GrantSource.trusted, passPosition: 0 };
const first = edit("A1/x", "ann", [create("card")]);
const second = edit("B1/y", "ben", [create("other")]);

test("generated decisions include signed passes at zero and later alongside trusted senders", () => {
  const decisions = [1000, 1001, 1002].flatMap((seed) =>
    generate(seed, 60).flatMap((op) => (op.tag === "decide" ? [op.proposals] : [])),
  );

  const positions = decisions.flat().map(({ passPosition }) => passPosition);
  expect(positions).toContain(0);
  expect(positions.some((position) => position !== undefined && position > 0)).toBe(true);
  expect(
    decisions.some(
      (group) =>
        group.some((p) => p.passPosition === undefined) &&
        group.some((p) => p.passPosition !== undefined && p.can !== undefined),
    ),
  ).toBe(true);
});

test("generated sequences remove people, end runs, and carry stale and fresh passes", () => {
  const seeds = Array.from({ length: 30 }, (_, at) => 3500 + at);
  const ops = seeds.flatMap((seed) => generate(seed, 60));
  const ends = ops.flatMap((op) => (op.tag === "endAccess" ? [op] : []));

  expect(ends.some(({ endsRuns }) => endsRuns)).toBe(true);
  expect(ends.some(({ endsRuns }) => !endsRuns)).toBe(true);

  const removalGroups = ops
    .flatMap((op) =>
      op.tag === "decide" ? [op.proposals.filter(({ edit }) => edit.clientId === "removal")] : [],
    )
    .filter((group) => group.length > 0);

  const removalDecides = removalGroups.flat();

  const positions = removalDecides.flatMap(({ passPosition }) =>
    passPosition === undefined ? [] : [passPosition],
  );

  expect(removalDecides.some(({ sender }) => sender.agent !== undefined)).toBe(true);
  expect(
    removalDecides.some(
      ({ sender, passPosition }) => sender.agent === undefined && passPosition === undefined,
    ),
  ).toBe(true);
  expect(positions).toContain(0);
  expect(positions.some((position) => position > 0)).toBe(true);

  const signedOf = (group: (typeof removalGroups)[number]) =>
    group.flatMap(({ passPosition }) => (passPosition === undefined ? [] : [passPosition]));

  const isPair = removalGroups.some((stale, index) => {
    const fresh = removalGroups[index + 1];

    return (
      fresh !== undefined &&
      stale.some(({ passPosition }) => passPosition === undefined) &&
      Math.min(...signedOf(stale)) < Math.max(...signedOf(fresh))
    );
  });

  expect(isPair).toBe(true);
});

const group = (...grants: ReadonlyArray<Grant>): CoreInputKind => ({
  case: "decide",
  value: { proposals: [first, second], savedAt: 1000, heldIds: [], access: { grants } },
});

test("the decision wire keeps a signed zero distinct from a trusted grant with the same rights", () => {
  const access = followAccess(emptyAccess, {
    format: 6,
    savedAt: 1000,
    writers: [],
    kind: {
      case: "accessEnded",
      value: { personId: "ben", endsRuns: false, requestId: new Uint8Array(16), by: "admin" },
    },
  });

  for (const passPosition of [0, 1, Number.MAX_SAFE_INTEGER]) {
    const bytes = encodeInput(group({ ...trusted, can }, { ...signed, passPosition }));
    const decoded = decodeCoreInput(bytes);

    if (!decoded.ok || decoded.value.kind.case !== "decide") {
      throw new Error("missing decision");
    }

    const { proposals, access: grants } = decoded.value.kind.value;
    expect(grants?.grants).toMatchObject([
      { source: 2, passPosition: 0, can },
      { source: 1, passPosition, can },
    ]);

    const passes = proposals.flatMap(({ sender }, index) => {
      const grant = grants?.grants[index];

      return grant?.source === GrantSource.signed ? [{ sender, position: grant.passPosition }] : [];
    });

    expect(checkGroup(access, passes)).toBe(passPosition === 0 ? "access_ended" : "decide");
  }

  const fault = encodeCoreOutput({ kind: { case: "fault", value: Fault.accessEnded } });
  expect(fault).toEqual({ ok: true, bytes: Uint8Array.of(48, 10) });
  expect(decodeCoreOutput(Uint8Array.of(48, 10))).toMatchObject({
    ok: true,
    value: { kind: { case: "fault", value: Fault.accessEnded } },
  });
});

test("a preview carries only the proposal, even for a signed sender", () => {
  const withGrant = { ...first, ...signed, passPosition: 42 };
  expect(encodeInput(preview(withGrant))).toEqual(encodeInput(preview(first)));
});

for (const [name, open] of [
  ["core", newCore],
  ["model", openModel],
] as const) {
  test(`${name} checks the last grant before releasing any saved answer`, async () => {
    const core: Core = await open();

    const bytes = encodeInput({
      case: "endAccess",
      value: {
        personId: "ben",
        endsRuns: false,
        requestId: new Uint8Array(16),
        by: "admin",
        savedAt: 1000,
      },
    });

    const ask = (kind: CoreInputKind) => send(core, encodeInput(kind)).output;
    expect(ask(decide(second)).toStore?.entries).toHaveLength(1);
    expect(send(core, bytes).output.fault).toBe(Fault.batchOpen);
    expect(ask(stored(1)).fault).toBeNull();
    const end = send(core, bytes).output.toStore;
    expect(end).toMatchObject({
      after: 1,
      decided: [],
      entries: [
        {
          format: 6,
          writers: [],
          savedAt: 1000,
          kind: {
            case: "accessEnded",
            value: { personId: "ben", endsRuns: false, by: "admin", requestId: new Uint8Array(16) },
          },
        },
      ],
    });
    expect(ask(stored(2))).toMatchObject({
      answers: [],
      toSend: { after: 1, entries: end?.entries },
    });
    expect(ask(group(signed, signed))).toMatchObject({
      fault: Fault.accessEnded,
      answers: [],
      toStore: null,
      toSend: null,
    });
    expect(ask(group(signed, { ...signed, passPosition: 1 })).fault).toBe(Fault.accessEnded);
    expect(
      ask(group(signed, { ...signed, passPosition: 2 })).toStore?.decided.map(
        ({ position }) => position,
      ),
    ).toEqual([3, 0]);
  });

  test(`${name} checks all grant sources before lookup, after the open group`, async () => {
    const core: Core = await open();
    const ask = (kind: CoreInputKind) => send(core, encodeInput(kind)).output;

    const invalid = [
      group(signed),
      group(signed, { ...trusted, source: GrantSource.unspecified }),
      group({ ...signed, source: GrantSource.unspecified }, trusted),
      group(trusted, { source: GrantSource.signed, passPosition: 0 }),
      group({ ...trusted, passPosition: 1 }, signed),
    ];

    const unknown = group(signed, { ...trusted, source: 3 });
    expect(ask(decide(first)).toStore?.entries).toHaveLength(1);
    expect(ask(unknown).fault).toBe(Fault.unreadable);

    for (const input of invalid) {
      expect(ask(input).fault).toBe(Fault.batchOpen);
    }

    expect(ask(stored(1)).fault).toBeNull();

    for (const input of invalid) {
      expect(ask(input).fault).toBe(Fault.unreadable);
    }

    const good = ask(group(signed, trusted));
    expect(good.toStore?.decided.map(({ position }) => position)).toEqual([0, 2]);
  });
}
