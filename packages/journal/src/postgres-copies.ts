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
 * Says what is wrong when an old primary could confirm a save without the new one. It can do that
 * unless every copy that may take its place has to confirm: after one of them did, too few are left.
 */
export function riskOfCopies(
  confirms: string,
  setting: string,
  copies: number,
): string | undefined {
  const [, count = "1", list = setting] = counted.exec(setting) ?? [];
  const names: ReadonlyArray<string> = list.match(oneName) ?? [];
  const mayFollow = names.length === 0 || names.includes("*") ? copies : names.length;
  const mustConfirm = names.length === 0 || confirms === "local" ? 0 : Number(count);

  return mustConfirm >= mayFollow
    ? undefined
    : `After a change of the primary, the old one could go on confirming saves that the new one never gets. Copies that may take its place: ${mayFollow}. Copies that must confirm a save: ${mustConfirm} (synchronous_standby_names = '${setting}', synchronous_commit = ${confirms}). Let all of them confirm, or be sure that the old primary is stopped first. The journal cannot check that`;
}
