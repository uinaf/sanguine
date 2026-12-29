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
import { Coverage } from "../src/coverage.ts";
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

const group = (...grants: ReadonlyArray<Grant>): CoreInputKind => ({
  case: "decide",
  value: { proposals: [first, second], savedAt: 1000, heldIds: [], access: { grants } },
});

test("the decision wire keeps a signed zero distinct from a trusted grant with the same rights", () => {
  const access = followAccess(emptyAccess, {
    format: 5,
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

test("until #48, coverage requires zero accessEnded faults", () => {
  const coverage = new Coverage();
  const name = "fault accessEnded";
  expect(coverage.counts.get(name)).toBe(0);
  expect(coverage.missing()).not.toContain(name);
  expect(coverage.unexpected()).toEqual([]);

  coverage.add({ counts: new Map([[name, 1]]), inputs: 1, edits: 0, changes: 0 });
  expect(coverage.unexpected()).toEqual([name]);
});

test("a preview carries only the proposal, even for a signed sender", () => {
  const withGrant = { ...first, ...signed, passPosition: 42 };
  expect(encodeInput(preview(withGrant))).toEqual(encodeInput(preview(first)));
});

for (const [name, open] of [
  ["core", newCore],
  ["model", openModel],
] as const) {
  test(`${name} refuses endAccess until #48`, async () => {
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

    expect(send(core, bytes).output.fault).toBe(Fault.unreadable);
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
