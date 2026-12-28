import { eachEntryBytes } from "./budget.ts";

/**
 * One page of a version 9 log in one snapshot. `sanguine.read` with `after` beyond the head gives the
 * history, fence, head and start, and keeps its checks and waits. The recursive part reads the next
 * row for as long as the page before it is below the budget, so the row that crosses the budget is the
 * last one.
 */
export const pageQuestion = `
WITH RECURSIVE
meta AS (
  SELECT * FROM sanguine.read($1, $2, $3, $4::bigint, 9223372036854775807, 1)
),
page(position, entry, size) AS (
  (
    SELECT e.position, e.entry, octet_length(e.entry) + ${eachEntryBytes}::bigint
    FROM sanguine.entry e, meta
    WHERE meta.head IS NOT NULL
      AND e.canvas = $1 AND e.log = $2 AND e.position > $5::bigint
    ORDER BY e.position
    LIMIT 1
  )
  UNION ALL
  (
    SELECT next.position, next.entry,
      page.size + octet_length(next.entry) + ${eachEntryBytes}::bigint
    FROM page
    CROSS JOIN LATERAL (
      SELECT e.position, e.entry
      FROM sanguine.entry e
      WHERE e.canvas = $1 AND e.log = $2 AND e.position > page.position
      ORDER BY e.position
      LIMIT 1
    ) next
    WHERE page.size < $6::bigint
  )
),
bounded AS (
  SELECT array_agg(position ORDER BY position) AS positions,
    array_agg(entry ORDER BY position) AS entries
  FROM page
)
SELECT meta.history, meta.fence, meta.earlier, meta.head, meta.start,
  CASE WHEN meta.head IS NULL THEN NULL ELSE bounded.positions END AS positions,
  CASE WHEN meta.head IS NULL THEN NULL ELSE bounded.entries END AS entries,
  waited.done
FROM meta
CROSS JOIN bounded
LEFT JOIN LATERAL (
  SELECT sanguine.wait_for_copies() AS done
  WHERE $4 IS NULL AND meta.head IS NOT NULL
    AND coalesce(array_length(bounded.positions, 1), 0) > 0
) waited ON true
`;
