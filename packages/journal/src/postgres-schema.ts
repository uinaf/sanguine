import { snapshotFunctions, snapshotTables } from "./postgres-snapshots.ts";
import { claimTimes, lateWrites } from "./budget.ts";

const requirePrimary = `
  IF pg_is_in_recovery() THEN
    RAISE EXCEPTION 'this database is a copy, and the journal needs the primary';
  END IF;
`;

const version = 10;

const tablesAndFunctions = `
CREATE TABLE IF NOT EXISTS sanguine.canvas (
  id text COLLATE "C" PRIMARY KEY,
  history text NOT NULL,
  fence bigint NOT NULL,
  earlier text[] NOT NULL DEFAULT '{}',
  back_to bigint[] NOT NULL DEFAULT '{}',
  address text NOT NULL DEFAULT '',
  attempt text NOT NULL DEFAULT '',
  for_stop boolean NOT NULL DEFAULT false,
  extended timestamptz,
  CHECK (cardinality(earlier) = cardinality(back_to))
);

CREATE TABLE IF NOT EXISTS sanguine.log (
  canvas text COLLATE "C" NOT NULL,
  log text COLLATE "C" NOT NULL,
  head bigint NOT NULL,
  batch text NOT NULL,
  PRIMARY KEY (canvas, log)
);

CREATE TABLE IF NOT EXISTS sanguine.entry (
  canvas text COLLATE "C" NOT NULL,
  log text COLLATE "C" NOT NULL,
  position bigint NOT NULL,
  entry bytea NOT NULL,
  PRIMARY KEY (canvas, log, position)
);

CREATE TABLE IF NOT EXISTS sanguine.edit (
  canvas text COLLATE "C" NOT NULL,
  log text COLLATE "C" NOT NULL,
  made_at bigint NOT NULL,
  random bytea NOT NULL,
  position bigint NOT NULL,
  digest bytea NOT NULL,
  PRIMARY KEY (canvas, log, made_at, random)
);

CREATE TABLE IF NOT EXISTS sanguine.client (
  canvas text COLLATE "C" NOT NULL,
  id text COLLATE "C" NOT NULL,
  author text COLLATE "C" NOT NULL,
  person text COLLATE "C" NOT NULL,
  PRIMARY KEY (canvas, id)
);

${snapshotTables}
CREATE OR REPLACE FUNCTION sanguine.require_primary() RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN ${requirePrimary} END $$;

CREATE OR REPLACE FUNCTION sanguine.require_safe() RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM sanguine.require_primary();

  IF current_setting('synchronous_commit') = 'off' THEN
    RAISE EXCEPTION 'Postgres may confirm a save before the disk has it, because synchronous_commit is off. Turn it on';
  END IF;

  IF current_setting('fsync') = 'off' THEN
    RAISE EXCEPTION 'Postgres may confirm a save before the disk has it, because fsync is off. Turn it on. A host that keeps the data safe in another way is not supported yet, because the journal cannot check that';
  END IF;

  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'the journal needs the isolation level read committed, and it is %',
      current_setting('transaction_isolation');
  END IF;

  IF current_setting('synchronous_commit') <> 'local' AND (
    SELECT count(*) FROM pg_stat_get_activity(NULL) a
    WHERE a.wait_event = 'SyncRep'
      AND a.query_start < clock_timestamp() - interval '${lateWrites.afterMs} ms'
  ) >= ${lateWrites.most} THEN
    RAISE EXCEPTION 'at least ${lateWrites.most} writes wait for a standby that does not confirm them, so no other write begins';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.start_of(in_canvas text, in_log text, in_head bigint)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT min(e.position) FROM sanguine.entry e WHERE e.canvas = in_canvas AND e.log = in_log),
    in_head + 1
  )
$$;

CREATE OR REPLACE FUNCTION sanguine.head_of(in_canvas text, in_log text)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT l.head FROM sanguine.log l WHERE l.canvas = in_canvas AND l.log = in_log), 0
  )
$$;

CREATE OR REPLACE FUNCTION sanguine.places_of(
  in_canvas text, in_log text, in_made_at bigint[], in_random bytea[],
  OUT positions bigint[], OUT digests bytea[]
) LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(e.position ORDER BY asked.place), '{}'),
         coalesce(array_agg(e.digest ORDER BY asked.place), '{}')
  FROM unnest(in_made_at, in_random) WITH ORDINALITY AS asked (made_at, random, place)
  LEFT JOIN sanguine.edit e ON e.canvas = in_canvas AND e.log = in_log
    AND e.made_at = asked.made_at AND e.random = asked.random
$$;

CREATE OR REPLACE FUNCTION sanguine.claim(
  in_canvas text, in_history text, in_address text, in_attempt text,
  in_why text, in_own_history text, in_own_fence bigint,
  OUT tag text, OUT history text, OUT fence bigint, OUT head bigint, OUT earlier text[],
  OUT back_to bigint[], OUT was_free boolean, OUT address text, OUT attempt text,
  OUT left_ms bigint
) LANGUAGE plpgsql AS $$
DECLARE
  holder sanguine.canvas;
  is_own boolean;
  is_same boolean;
BEGIN
  PERFORM sanguine.require_safe();

  INSERT INTO sanguine.canvas (id, history, fence) VALUES (in_canvas, in_history, 0)
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO holder FROM sanguine.canvas c WHERE c.id = in_canvas FOR NO KEY UPDATE;

  is_same := holder.attempt = in_attempt;
  was_free := NOT is_same AND holder.extended IS NULL AND holder.address = '';

  IF is_same AND holder.extended IS NULL THEN
    tag := 'held';
    address := '';
    attempt := '';
    left_ms := 0;
    RETURN;
  END IF;

  is_own := coalesce(
    in_why = 'again' AND holder.history = in_own_history AND holder.fence = in_own_fence, false
  );

  left_ms := coalesce(
    ${claimTimes.lastsMs} - extract(epoch FROM clock_timestamp() - holder.extended) * 1000, 0
  );

  IF NOT is_same AND NOT is_own AND left_ms > 0 AND left_ms <= 2 * ${claimTimes.lastsMs} AND (
    holder.for_stop
    OR in_why IS NULL
    OR in_why = 'again'
    OR in_why = 'no_owner_there' AND left_ms > ${claimTimes.lastsMs - claimTimes.goneMs}
  ) THEN
    tag := 'held';
    address := holder.address;
    attempt := holder.attempt;
    RETURN;
  END IF;

  IF is_same THEN
    UPDATE sanguine.canvas c SET extended = clock_timestamp() WHERE c.id = in_canvas;
  ELSE
    UPDATE sanguine.canvas c SET fence = c.fence + 1, address = in_address, attempt = in_attempt,
      for_stop = coalesce(in_why = 'stop', false) OR is_own AND c.for_stop,
      extended = clock_timestamp()
    WHERE c.id = in_canvas;
  END IF;

  SELECT 'claimed', c.history, c.fence, c.earlier, c.back_to
  INTO tag, claim.history, claim.fence, claim.earlier, claim.back_to
  FROM sanguine.canvas c WHERE c.id = in_canvas;

  claim.head := sanguine.head_of(in_canvas, '');
END $$;

CREATE OR REPLACE FUNCTION sanguine.extend(
  in_canvas text[], in_history text[], in_fence bigint[]
) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE
  free text[];
BEGIN
  PERFORM sanguine.require_safe();

  SELECT coalesce(array_agg(mine.id), '{}') INTO free FROM (
    SELECT c.id FROM sanguine.canvas c
    WHERE c.id = ANY (in_canvas) AND EXISTS (
      SELECT FROM unnest(in_canvas, in_history, in_fence) AS asked (canvas, history, fence)
      WHERE asked.canvas = c.id AND asked.history = c.history AND asked.fence = c.fence
    )
    ORDER BY c.id FOR NO KEY UPDATE OF c SKIP LOCKED
  ) mine;

  UPDATE sanguine.canvas c SET extended = clock_timestamp() WHERE c.id = ANY (free);

  RETURN (
    SELECT array_agg(CASE
      WHEN c.history IS DISTINCT FROM asked.history OR c.fence IS DISTINCT FROM asked.fence
        THEN 'lost'
      WHEN c.id = ANY (free) THEN 'held'
      ELSE 'busy'
    END ORDER BY asked.place)
    FROM unnest(in_canvas, in_history, in_fence)
      WITH ORDINALITY AS asked (canvas, history, fence, place)
    LEFT JOIN sanguine.canvas c ON c.id = asked.canvas
  );
END $$;

CREATE OR REPLACE FUNCTION sanguine.give_back(
  in_canvas text, in_history text, in_fence bigint, in_free boolean
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();

  UPDATE sanguine.canvas c SET fence = c.fence + 1, for_stop = false, extended = NULL,
    address = CASE WHEN in_free THEN '' ELSE c.address END
  WHERE c.id = in_canvas AND c.history = in_history AND c.fence = in_fence;
END $$;

CREATE OR REPLACE FUNCTION sanguine.commit(
  in_canvas text, in_log text, in_history text, in_fence bigint, in_head bigint, in_batch text,
  in_entries bytea[], in_made_at bigint[], in_random bytea[], in_position bigint[], in_digest bytea[],
  OUT tag text, OUT value bigint, OUT positions bigint[], OUT digests bytea[]
) LANGUAGE plpgsql AS $$
DECLARE
  owner sanguine.canvas;
  present sanguine.log;
BEGIN
  PERFORM sanguine.require_safe();

  SELECT * INTO owner FROM sanguine.canvas c WHERE c.id = in_canvas FOR NO KEY UPDATE;

  IF owner.history IS DISTINCT FROM in_history OR owner.fence IS DISTINCT FROM in_fence THEN
    tag := 'fenced';
    value := coalesce(owner.fence, 0);
    RETURN;
  END IF;

  SELECT * INTO present FROM sanguine.log l WHERE l.canvas = in_canvas AND l.log = in_log;
  value := coalesce(present.head, 0);

  IF present.batch = in_batch THEN
    UPDATE sanguine.canvas c SET extended = clock_timestamp() WHERE c.id = in_canvas;
    tag := 'stored';
    RETURN;
  END IF;

  IF value <> in_head THEN
    tag := 'conflict';
    RETURN;
  END IF;

  SELECT * INTO positions, digests
  FROM sanguine.places_of(in_canvas, in_log, in_made_at, in_random);

  IF cardinality(array_remove(positions, NULL)) > 0 OR cardinality(in_random) > (
    SELECT count(DISTINCT (given.made_at, given.random))
    FROM unnest(in_made_at, in_random) AS given (made_at, random)
  ) THEN
    tag := 'known';
    RETURN;
  END IF;

  INSERT INTO sanguine.entry (canvas, log, position, entry)
  SELECT in_canvas, in_log, in_head + given.place, given.entry
  FROM unnest(in_entries) WITH ORDINALITY AS given (entry, place);

  INSERT INTO sanguine.edit (canvas, log, made_at, random, position, digest)
  SELECT in_canvas, in_log, given.made_at, given.random, given.position, given.digest
  FROM unnest(in_made_at, in_random, in_position, in_digest)
    AS given (made_at, random, position, digest);

  tag := 'stored';
  value := in_head + cardinality(in_entries);

  INSERT INTO sanguine.log (canvas, log, head, batch) VALUES (in_canvas, in_log, value, in_batch)
  ON CONFLICT (canvas, log) DO UPDATE SET head = excluded.head, batch = excluded.batch;

  UPDATE sanguine.canvas c SET extended = clock_timestamp(), for_stop = false
  WHERE c.id = in_canvas;
END $$;

CREATE OR REPLACE FUNCTION sanguine.renew(in_canvas text, in_history text, in_fence bigint)
RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();

  UPDATE sanguine.canvas c SET fence = c.fence
  WHERE c.id = in_canvas AND c.history = in_history AND c.fence = in_fence;

  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION sanguine.remember_client(
  in_canvas text, in_id text, in_author text, in_person text
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();

  INSERT INTO sanguine.client (canvas, id, author, person)
  VALUES (in_canvas, in_id, in_author, in_person);
END $$;

CREATE OR REPLACE FUNCTION sanguine.knows_client(
  in_canvas text, in_id text, in_author text, in_person text
) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM sanguine.require_primary();

  RETURN EXISTS (
    SELECT FROM sanguine.client c WHERE c.canvas = in_canvas AND c.id = in_id
      AND c.author = in_author AND c.person = in_person
  );
END $$;

CREATE OR REPLACE FUNCTION sanguine.wait_for_copies() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM sanguine.require_safe();
  PERFORM pg_logical_emit_message(true, 'sanguine', '');
END $$;

CREATE OR REPLACE FUNCTION sanguine.read(
  in_canvas text, in_log text, in_history text, in_fence bigint, in_after bigint, in_size bigint,
  OUT history text, OUT fence bigint, OUT earlier text[], OUT head bigint, OUT start bigint,
  OUT positions bigint[], OUT entries bytea[]
) LANGUAGE plpgsql STABLE AS $$
DECLARE
  next record;
  size bigint := 0;
BEGIN
  PERFORM sanguine.require_primary();

  SELECT c.history, c.fence, c.earlier INTO read.history, read.fence, read.earlier
  FROM sanguine.canvas c WHERE c.id = in_canvas;

  IF read.history IS DISTINCT FROM in_history OR read.fence <> in_fence THEN
    IF in_fence IS NULL AND read.history IS NOT NULL THEN
      PERFORM sanguine.wait_for_copies();
    END IF;

    RETURN;
  END IF;

  read.head := sanguine.head_of(in_canvas, in_log);
  read.start := sanguine.start_of(in_canvas, in_log, read.head);
  positions := '{}';
  entries := '{}';

  FOR next IN
    SELECT e.position, e.entry FROM sanguine.entry e
    WHERE e.canvas = in_canvas AND e.log = in_log AND e.position > in_after
    ORDER BY e.position
  LOOP
    positions := positions || next.position;
    entries := entries || next.entry;
    size := size + octet_length(next.entry);
    EXIT WHEN size >= in_size;
  END LOOP;

  IF in_fence IS NULL AND cardinality(positions) > 0 THEN
    PERFORM sanguine.wait_for_copies();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION sanguine.find(
  in_canvas text, in_log text, in_fence bigint, in_made_at bigint[], in_random bytea[],
  OUT history text, OUT fence bigint, OUT earlier text[], OUT head bigint, OUT start bigint,
  OUT positions bigint[], OUT digests bytea[]
) LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM sanguine.require_primary();

  SELECT c.history, c.fence, c.earlier INTO find.history, find.fence, find.earlier
  FROM sanguine.canvas c WHERE c.id = in_canvas;

  find.head := sanguine.head_of(in_canvas, in_log);
  find.start := sanguine.start_of(in_canvas, in_log, find.head);

  SELECT * INTO find.positions, find.digests
  FROM sanguine.places_of(in_canvas, in_log, in_made_at, in_random);

  IF in_fence IS NULL AND find.history IS NOT NULL THEN
    PERFORM sanguine.wait_for_copies();
  END IF;
END $$;

${snapshotFunctions}
`;

/**
 * One transaction, so a database that is refused stays as it was. Several openings at once take
 * turns, because Postgres refuses to create the same thing twice.
 *
 * After a move to a newer version, `oldest` says which servers still work with these tables. Such an
 * older server changes nothing: the newer release wrote the functions that it calls.
 */
export const schema = `
DO $$ BEGIN ${requirePrimary} END $$;

SELECT pg_advisory_xact_lock(hashtextextended('sanguine.journal', 0));

DO $journal$
DECLARE
  present integer;
  oldest integer;
BEGIN
  IF to_regclass('sanguine.journal') IS NOT NULL THEN
    SELECT j.version, coalesce((to_jsonb(j) ->> 'oldest')::integer, j.version) INTO present, oldest
    FROM sanguine.journal j;
  ELSIF NOT EXISTS (
    SELECT FROM pg_class c WHERE c.relnamespace = to_regnamespace('sanguine')
      AND c.relname IN ('canvas', 'log', 'entry', 'edit', 'client', 'snapshot', 'snapshot_part')
  ) THEN
    CREATE SCHEMA IF NOT EXISTS sanguine;
    CREATE TABLE sanguine.journal (
      version integer NOT NULL,
      oldest integer NOT NULL,
      CHECK (oldest <= version)
    );
    INSERT INTO sanguine.journal (version, oldest) VALUES (${version}, ${version});
    present := ${version};
  END IF;

  IF present > ${version} AND oldest <= ${version} THEN
    RETURN;
  END IF;

  IF present > ${version} THEN
    RAISE EXCEPTION 'a newer release has moved the tables of the journal in this database on to the version %, and they take no server below %. This one has ${version}. Start the newer release again. Nothing was changed',
      present, oldest;
  END IF;

  IF present IS DISTINCT FROM ${version} THEN
    RAISE EXCEPTION 'the tables of the journal in this database have the version %, and this server needs ${version}. They are from an older release. Start with a new database, or go on with the older release. Nothing was changed',
      coalesce(present::text, 'none');
  END IF;

  EXECUTE $create$
${tablesAndFunctions}$create$;
END $journal$;

SELECT sanguine.require_safe();
`;
