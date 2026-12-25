# Artifacts

Small trees of files, such as an HTML page, with revisions that never change. Nothing loads this package yet. The design is in [#80](https://github.com/uinaf/sanguine/issues/80), and every limit is in [`src/budget.ts`](src/budget.ts).

## How much disk a server needs

Files and the database are often on one disk. The files stop first, so that every canvas can still save its edits.

**What must stay free is the largest of these three:**

- 1 GiB
- 5% of the disk
- 512 MiB, and 64 MiB for each server that puts files on this disk

So 1 GiB is enough for 8 servers, and 20 servers need 1,792 MiB. A server does not see the others. **With more than 8 on one disk, give each one the number of all of them** (`servers`).

- When the disk has no more than that free at the start, the server says so once. Then it saves edits, but no files.
- Each server has at most 64 MiB on its way to the disk. The others do not see those bytes, so the free space can go below the line: with N servers by N - 1 times 64 MiB. At least 576 MiB are left when the number is right and nothing else fills the disk.
- "Full" and "busy" mean "not now". The same save can come again.
