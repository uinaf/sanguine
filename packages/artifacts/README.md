# Artifacts

Small trees of files, such as an HTML page, with revisions that never change. Nothing loads this package yet. The design is in [#80](https://github.com/uinaf/sanguine/issues/80), and every limit is in [`src/budget.ts`](src/budget.ts).

## How much memory a server needs

**Plan about 100 MiB for saves, on top of what the server needs for its canvases.** The limit is 64 MiB of files at once, but copies on their way through Node take more: 100 MiB in a test with ten saves of 50 MiB each. A save that finds no memory waits, and after 32 of them the next one hears "busy". Only a save with a bad name, a bad digest or a bad tree is refused without waiting.

**Whoever gives a save its bytes gives them away.** Nobody may change them afterwards, because the save checks and stores them without a copy.

## How much disk a server needs

Files and the database are often on one disk. The files stop first, so that every canvas can still save its edits.

**What must stay free is the largest of these three:**

- 1 GiB
- 5% of the disk
- 512 MiB, and 64 MiB for each server that puts files on this disk

The third one is 1 GiB for 8 servers and 1,792 MiB for 20. On a disk of more than 20 GiB, 5% is more than 1 GiB. A server does not see the others. **With more than 8 on one disk, give each one the number of all of them** (`servers`).

- When the disk has no more than that free at the start, the server says so once. It saves edits all the time, and files only while there is more.
- Each server has at most 64 MiB on its way to a disk. The others do not see those bytes, so the free space can go below the line: with N servers by N - 1 times 64 MiB. About 576 MiB are left when the number is right and nothing else fills the disk. Folders and the notes of the file system take a little of that: 0.1 MiB in a test with 9 servers.
- "Full" and "busy" mean "not now". The same save can come again. "Full" says how much the save needs and how much is left. For "busy" it is enough to wait, except when the save is stored already and one of its files is larger than 64 MiB. Today a file has at most 10 MiB, so that needs a store from a time with larger limits.
- A canvas has 1 GiB for its files, and nothing is deleted yet ([#175](https://github.com/uinaf/sanguine/issues/175)). On a full canvas, a save can only use files that its base has already. In a place that does not know its free space, a file can arrive after its save failed. Then the canvas can go over the limit until it opens again.
- The server flushes the folder of the files and all folders above it when it starts. It skips a folder above that it cannot open, or whose file system cannot flush a folder, and says so once. **If you made one of these folders just before, flush the disk yourself** (`sync`).
- Only the server may write in the folder of the files. Links in it are followed.
