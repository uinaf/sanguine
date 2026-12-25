import {
  array,
  boolean,
  type InferOutput,
  instance,
  literal,
  nullable,
  object,
  parse,
  picklist,
  string,
  union,
} from "valibot";

import { mostWrong } from "./budget.ts";
import type { Deleted, Done, Snapshots } from "./journal.ts";
import { digestOf } from "./part-digest.ts";
import { ask, elsewhere, rowOf, type Way, Where, Whole } from "./postgres-ask.ts";

/** A part goes one at a time, and only after its snapshot. So no part here refers to a snapshot. */
export const snapshotTables = `
CREATE TABLE IF NOT EXISTS sanguine.snapshot (
  canvas text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL,
  position bigint NOT NULL,
  state text NOT NULL,
  parts bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (canvas, name)
);

CREATE TABLE IF NOT EXISTS sanguine.snapshot_part (
  canvas text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL,
  number bigint NOT NULL,
  bytes bytea NOT NULL,
  digest bytea NOT NULL,
  PRIMARY KEY (canvas, name, number)
);
`;

const ownerStep = `
  PERFORM sanguine.require_safe();

  SELECT * INTO owner FROM sanguine.canvas c WHERE c.id = in_canvas FOR NO KEY UPDATE;

  IF owner.history IS DISTINCT FROM in_history OR owner.fence IS DISTINCT FROM in_fence THEN
    tag := 'fenced';
    value := coalesce(owner.fence, 0);
    RETURN;
  END IF;

  tag := 'not_now';
  SELECT * INTO present FROM sanguine.snapshot s
  WHERE s.canvas = in_canvas AND s.name = in_name FOR NO KEY UPDATE;
`;

/**
 * Every step of the owner locks the row of its canvas first. Postgres writes such a lock down, so
 * the step waits for a standby also when it changes nothing. It has to, because the same step may
 * have had no answer before.
 */
export const snapshotFunctions = `
CREATE OR REPLACE FUNCTION sanguine.begin_snapshot(
  in_canvas text, in_history text, in_fence bigint, in_name text, in_position bigint,
  OUT tag text, OUT value bigint
) LANGUAGE plpgsql AS $$
DECLARE
  owner sanguine.canvas;
  present sanguine.snapshot;
  head bigint;
BEGIN
  ${ownerStep}

  IF present.name IS NOT NULL THEN
    IF present.state = 'writing' AND present.position = in_position THEN
      tag := 'done';
    END IF;

    RETURN;
  END IF;

  head := sanguine.head_of(in_canvas, '');

  IF in_position > head
    OR in_position < sanguine.start_of(in_canvas, '', head)
    OR in_position <= coalesce((
      SELECT max(s.position) FROM sanguine.snapshot s
      WHERE s.canvas = in_canvas AND s.state = 'checked'
    ), 0)
    OR EXISTS (
      SELECT FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.state = 'stored'
    )
    OR ${mostWrong} <= (
      SELECT count(*) FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.state = 'wrong'
    )
    OR EXISTS (
      SELECT FROM sanguine.snapshot_part p WHERE p.canvas = in_canvas AND p.name = in_name
    )
  THEN
    RETURN;
  END IF;

  DELETE FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.state = 'writing';
  INSERT INTO sanguine.snapshot (canvas, name, position, state)
  VALUES (in_canvas, in_name, in_position, 'writing');
  tag := 'done';
END $$;

CREATE OR REPLACE FUNCTION sanguine.write_part(
  in_canvas text, in_name text, in_number bigint, in_bytes bytea, in_digest bytea,
  OUT tag text, OUT value bigint
) LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();
  tag := 'not_now';

  PERFORM FROM sanguine.snapshot s
  WHERE s.canvas = in_canvas AND s.name = in_name AND s.state = 'writing' FOR SHARE;

  IF FOUND THEN
    INSERT INTO sanguine.snapshot_part (canvas, name, number, bytes, digest)
    VALUES (in_canvas, in_name, in_number, in_bytes, in_digest)
    ON CONFLICT (canvas, name, number)
    DO UPDATE SET bytes = excluded.bytes, digest = excluded.digest;
    tag := 'done';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.publish_snapshot(
  in_canvas text, in_history text, in_fence bigint, in_name text, in_parts bigint,
  OUT tag text, OUT value bigint
) LANGUAGE plpgsql AS $$
DECLARE
  owner sanguine.canvas;
  present sanguine.snapshot;
BEGIN
  ${ownerStep}

  IF present.state <> 'writing' THEN
    IF present.parts = in_parts THEN
      tag := 'done';
    END IF;

    RETURN;
  END IF;

  UPDATE sanguine.snapshot s SET state = 'stored', parts = in_parts
  WHERE s.canvas = in_canvas AND s.name = in_name AND in_parts > 0 AND (in_parts, in_parts) = (
    SELECT count(*), count(*) FILTER (WHERE p.number < in_parts)
    FROM sanguine.snapshot_part p WHERE p.canvas = in_canvas AND p.name = in_name
  );

  IF FOUND THEN
    tag := 'done';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.store_verdict(
  in_canvas text, in_history text, in_fence bigint, in_name text, in_state text,
  OUT tag text, OUT value bigint
) LANGUAGE plpgsql AS $$
DECLARE
  owner sanguine.canvas;
  present sanguine.snapshot;
BEGIN
  ${ownerStep}

  IF present.state = in_state THEN
    tag := 'done';
  ELSIF present.state = 'stored' THEN
    UPDATE sanguine.snapshot s SET state = in_state
    WHERE s.canvas = in_canvas AND s.name = in_name;

    IF in_state = 'checked' THEN
      DELETE FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.state = 'wrong';
    END IF;

    tag := 'done';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.remove_snapshot(
  in_canvas text, in_history text, in_fence bigint, in_name text, in_why text,
  OUT tag text, OUT value bigint
) LANGUAGE plpgsql AS $$
DECLARE
  owner sanguine.canvas;
  present sanguine.snapshot;
  start bigint;
  may_go boolean;
BEGIN
  ${ownerStep}

  IF present.name IS NULL THEN
    tag := 'done';

    RETURN;
  END IF;

  IF in_why = 'replaced' THEN
    may_go := present.state = 'checked' AND 2 <= (
      SELECT count(*) FROM sanguine.snapshot s
      WHERE s.canvas = in_canvas AND s.state = 'checked' AND s.position > present.position
    );
  ELSIF present.state = 'checked' THEN
    start := sanguine.start_of(in_canvas, '', sanguine.head_of(in_canvas, ''));
    may_go := start = 1 OR EXISTS (
      SELECT FROM sanguine.snapshot s
      WHERE s.canvas = in_canvas AND s.state = 'checked' AND s.name <> in_name
        AND s.position + 1 >= start
    );
  ELSE
    may_go := present.state <> 'wrong';
  END IF;

  IF may_go THEN
    DELETE FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.name = in_name;
    tag := 'done';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.allow_snapshots(
  in_canvas text, in_history text, in_names text[],
  OUT tag text
) LANGUAGE plpgsql AS $$
DECLARE
  present text;
BEGIN
  PERFORM sanguine.require_safe();
  tag := 'not_now';

  SELECT c.history INTO present FROM sanguine.canvas c WHERE c.id = in_canvas FOR NO KEY UPDATE;

  IF present IS DISTINCT FROM in_history OR EXISTS (
    SELECT FROM sanguine.snapshot s
    WHERE s.canvas = in_canvas AND s.name = ANY (in_names) AND s.state <> 'wrong'
  ) THEN
    RETURN;
  END IF;

  DELETE FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.name = ANY (in_names);
  tag := 'done';
END $$;

CREATE OR REPLACE FUNCTION sanguine.delete_leftover(in_canvas text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();

  DELETE FROM sanguine.snapshot_part p WHERE p.canvas = in_canvas AND (p.name, p.number) = (
    SELECT o.name, o.number FROM sanguine.snapshot_part o
    WHERE o.canvas = in_canvas AND NOT EXISTS (
      SELECT FROM sanguine.snapshot s WHERE s.canvas = o.canvas AND s.name = o.name
    )
    LIMIT 1 FOR UPDATE SKIP LOCKED
  );

  IF NOT FOUND THEN
    PERFORM sanguine.wait_for_copies();

    RETURN false;
  END IF;

  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION sanguine.list_snapshots(
  in_canvas text, in_fence bigint,
  OUT history text, OUT fence bigint, OUT earlier text[], OUT head bigint, OUT start bigint,
  OUT names text[], OUT positions bigint[], OUT states text[], OUT parts bigint[]
) LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM sanguine.require_primary();

  SELECT c.history, c.fence, c.earlier
  INTO list_snapshots.history, list_snapshots.fence, list_snapshots.earlier
  FROM sanguine.canvas c WHERE c.id = in_canvas;

  list_snapshots.head := sanguine.head_of(in_canvas, '');
  list_snapshots.start := sanguine.start_of(in_canvas, '', list_snapshots.head);

  SELECT coalesce(array_agg(s.name ORDER BY s.position DESC, s.name), '{}'),
         coalesce(array_agg(s.position ORDER BY s.position DESC, s.name), '{}'),
         coalesce(array_agg(s.state ORDER BY s.position DESC, s.name), '{}'),
         coalesce(array_agg(s.parts ORDER BY s.position DESC, s.name), '{}')
  INTO names, positions, states, list_snapshots.parts
  FROM sanguine.snapshot s WHERE s.canvas = in_canvas AND s.state <> 'writing';

  IF in_fence IS NULL AND list_snapshots.history IS NOT NULL THEN
    PERFORM sanguine.wait_for_copies();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.read_part(
  in_canvas text, in_history text, in_fence bigint, in_name text, in_number bigint,
  OUT history text, OUT fence bigint, OUT earlier text[],
  OUT parts bigint, OUT bytes bytea, OUT digest bytea
) LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM sanguine.require_primary();

  SELECT c.history, c.fence, c.earlier
  INTO read_part.history, read_part.fence, read_part.earlier
  FROM sanguine.canvas c WHERE c.id = in_canvas;

  IF read_part.history IS DISTINCT FROM in_history OR read_part.fence <> in_fence THEN
    IF in_fence IS NULL AND read_part.history IS NOT NULL THEN
      PERFORM sanguine.wait_for_copies();
    END IF;

    RETURN;
  END IF;

  SELECT s.parts INTO read_part.parts FROM sanguine.snapshot s
  WHERE s.canvas = in_canvas AND s.name = in_name AND s.state <> 'writing';

  IF FOUND THEN
    SELECT p.bytes, p.digest INTO read_part.bytes, read_part.digest FROM sanguine.snapshot_part p
    WHERE p.canvas = in_canvas AND p.name = in_name AND p.number = in_number;
  END IF;
END $$;
`;

const Stepped = union([
  object({ tag: picklist(["done", "not_now"]) }),
  object({ tag: literal("fenced"), value: Whole }),
]);

const Allowed = object({ tag: picklist(["done", "not_now"]) });

const Emptied = object({ deleted: boolean() });

const Listed = object({
  ...Where.entries,
  ...{ head: Whole, start: Whole, names: array(string()), positions: array(Whole) },
  ...{ states: array(picklist(["stored", "checked", "wrong"])), parts: array(Whole) },
});

const Found = object({
  ...Where.entries,
  parts: nullable(Whole),
  bytes: nullable(instance(Uint8Array)),
  digest: nullable(instance(Uint8Array)),
});

const snapshotsIn = ({ names, positions, states, parts }: InferOutput<typeof Listed>) =>
  names.flatMap((name, index) => {
    const [position, state, count] = [positions[index], states[index], parts[index]];

    return position === undefined || state === undefined || count === undefined
      ? []
      : [{ name, position, state, parts: count }];
  });

export function openSnapshots(reads: Way, writes: Way): Snapshots {
  const wayOf = ({ fence }: { fence?: number }): Way => (fence === undefined ? writes : reads);

  async function step(sql: string, values: Array<unknown>): Promise<Done> {
    const heard = await ask(writes, sql, values);

    switch (heard.tag) {
      case "row": {
        const answer = parse(Stepped, heard.row);

        return answer.tag === "fenced" ? { tag: "fenced", fence: answer.value } : answer;
      }

      case "refused":
        return { tag: "failed", reason: "unavailable" };
      case "unheard":
        return { tag: "unknown" };
    }
  }

  return {
    beginSnapshot: ({ canvas, history, fence }, name, position) =>
      step("SELECT * FROM sanguine.begin_snapshot($1, $2, $3, $4, $5)", [
        ...[canvas, history, fence, name, position],
      ]),
    writePart: ({ canvas, name, number: at, bytes }) =>
      step("SELECT * FROM sanguine.write_part($1, $2, $3, $4, $5)", [
        ...[canvas, name, at, bytes, digestOf(name, at, bytes)],
      ]),
    publishSnapshot: ({ canvas, history, fence }, name, parts) =>
      step("SELECT * FROM sanguine.publish_snapshot($1, $2, $3, $4, $5)", [
        ...[canvas, history, fence, name, parts],
      ]),
    storeVerdict: ({ canvas, history, fence }, name, isGood) =>
      step("SELECT * FROM sanguine.store_verdict($1, $2, $3, $4, $5)", [
        ...[canvas, history, fence, name, isGood ? "checked" : "wrong"],
      ]),
    removeSnapshot: ({ canvas, history, fence }, name, why) =>
      step("SELECT * FROM sanguine.remove_snapshot($1, $2, $3, $4, $5)", [
        ...[canvas, history, fence, name, why],
      ]),
    allowSnapshots: async ({ canvas, history }, wrong) => {
      const heard = await ask(writes, "SELECT * FROM sanguine.allow_snapshots($1, $2, $3)", [
        ...[canvas, history, wrong],
      ]);

      switch (heard.tag) {
        case "row":
          return parse(Allowed, heard.row);
        case "refused":
          return { tag: "failed", reason: "unavailable" };
        case "unheard":
          return { tag: "unknown" };
      }
    },
    deleteLeftover: async (canvas): Promise<Deleted> => {
      const heard = await ask(writes, "SELECT sanguine.delete_leftover($1) AS deleted", [canvas]);

      switch (heard.tag) {
        case "row":
          return { tag: parse(Emptied, heard.row).deleted ? "deleted" : "nothing_left" };
        case "refused":
          return { tag: "failed", reason: "unavailable" };
        case "unheard":
          return { tag: "unknown" };
      }
    },
    listSnapshots: async (from) => {
      const list = await rowOf(
        wayOf(from),
        Listed,
        "SELECT * FROM sanguine.list_snapshots($1, $2)",
        [from.canvas, from.fence ?? null],
      );

      const { head, start } = list;

      return (
        elsewhere(from, list) ?? { tag: "snapshots", head, start, snapshots: snapshotsIn(list) }
      );
    },
    readPart: async (from, name, at) => {
      const { canvas, history, fence } = from;

      const found = await rowOf(
        wayOf(from),
        Found,
        "SELECT * FROM sanguine.read_part($1, $2, $3, $4, $5)",
        [canvas, history, fence ?? null, name, at],
      );

      const other = elsewhere(from, found);

      if (other !== undefined) {
        return other;
      }

      const { parts, bytes, digest } = found;

      if (parts === null) {
        return { tag: "gone" };
      }

      if (at >= parts) {
        throw new Error(`the snapshot "${name}" has ${parts} parts, and no part ${at}`);
      }

      return bytes === null || digest === null || !digestOf(name, at, bytes).equals(digest)
        ? { tag: "damaged" }
        : { tag: "part", bytes };
    },
  };
}
