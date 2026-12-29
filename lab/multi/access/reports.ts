export const reportTable = `CREATE TABLE IF NOT EXISTS report (
    reporter TEXT NOT NULL REFERENCES visitor(writer),
    history TEXT NOT NULL,
    position INTEGER NOT NULL,
    stroke TEXT NOT NULL,
    author TEXT NOT NULL,
    reportedAt INTEGER,
    resolved INTEGER NOT NULL DEFAULT 0 CHECK(resolved IN (0,1)),
    UNIQUE(reporter, history, position, stroke)
  ) STRICT`;

export const fileReport = `INSERT INTO report (reporter, history, position, stroke, author, reportedAt)
    SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM report WHERE resolved=0) < ?
    AND (SELECT count(*) FROM report WHERE reporter = ? AND resolved=0) < ?
    ON CONFLICT DO NOTHING`;

export const recordedReport = `SELECT 1 FROM report
    WHERE reporter = ? AND history = ? AND position = ? AND stroke = ?`;

export const pendingReports = `SELECT reporter, history, position, stroke, author, reportedAt
    FROM report WHERE resolved=0 ORDER BY rowid`;
