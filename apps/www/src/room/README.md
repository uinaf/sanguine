# Restarting the room

Each visit opens a private canvas. The page keeps the client queue and a SQLite database in memory. Setup, the visitor and the scripted planner use separate clients. All send messages to the same dedicated worker. No collaboration server receives them.

Pausing disconnects the client. Edits wait in the page until the connection resumes. The receipt comes from a fresh Blood core that reads a separately opened copy of the database.

Restart terminates that worker. The page releases its claim, closes SQLite and opens the saved database bytes again. A new worker claims the canvas and reads its log. The visitor's client reconnects and resends unanswered edits. The room checks their IDs before saving anything twice.

“Saved” lasts for this visit. Closing or reloading the page discards the database and any pending edits. The [process-kill test](../../../../examples/main-demo/test/kill.test.ts) checks a separate guarantee: recovery after a server process dies with storage on disk.
