import { number, object, string } from "valibot";

/**
 * A copy counts while it follows this server. A user without the right to see its state gets NULL
 * there. A subscriber of single tables follows too, but it can never become the primary.
 */
export const copiesQuestion = `
SELECT
  current_setting('synchronous_commit') AS confirms,
  current_setting('synchronous_standby_names') AS names,
  (
    SELECT count(*)::int FROM pg_stat_replication r
    WHERE coalesce(r.state IN ('catchup', 'streaming'), true)
      AND r.pid NOT IN (
        SELECT s.active_pid FROM pg_replication_slots s
        WHERE s.slot_type = 'logical' AND s.active_pid IS NOT NULL
      )
  ) AS copies
`;

export const Copies = object({ confirms: string(), names: string(), copies: number() });

const counted = /^\s*(?:(?:first|any)\s+)?(\d+)\s*\((.*)\)\s*$/is;
const oneName = /"(?:[^"]|"")*"|[^\s,]+/g;

/**
 * Says what the settings leave open. When every copy that may take the place of the primary has to
 * confirm, the old primary cannot confirm alone: after one of them left, too few remain. Otherwise it
 * depends on the host, and the journal cannot see that. It says nothing when `synchronous_commit` is
 * off, because the journal refuses that database.
 */
export function riskOfCopies(
  confirms: string,
  setting: string,
  copies: number,
): string | undefined {
  const [, count = "1", list = setting] = counted.exec(setting) ?? [];
  const names: ReadonlyArray<string> = list.match(oneName) ?? [];
  const mayFollow = Math.max(copies, names.includes("*") ? 0 : names.length);

  if (confirms === "off") {
    return undefined;
  }

  const mustConfirm = names.length === 0 || confirms === "local" ? 0 : Number(count);

  return mustConfirm >= mayFollow
    ? undefined
    : `The journal cannot check that a confirmed save outlives a change of the primary. Copies that may take its place: ${mayFollow}. Copies that must confirm a save: ${mustConfirm} (synchronous_standby_names = '${setting}', synchronous_commit = ${confirms}). Without all of them, two things must be sure: the new primary has every confirmed save, and the old one is stopped first. Some failover tools do both`;
}
