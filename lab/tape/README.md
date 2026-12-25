# The tape (a trial for #33, it never goes to main)

Node plays a story beside the model and writes every input and output of the core to a tape. Another host plays the inputs and compares the outputs byte for byte.

A tape is a row of records, numbers in little endian:

| Record | Bytes |
| --- | --- |
| Head | `SGT1` |
| A story begins | `1`, seed (u32), edits (u32), pieces of the story before are gone |
| A new core | `2` |
| A piece | `4`, length (u32) and bytes. The pieces of a story count from 0 |
| One step | `3`, number of the piece that is the input (u32), number of the piece that is the output (u32) |

All pieces of a story come first, then each core with all its steps, also when two cores took turns. A story goes on a tape only after the model and the rules of section 9 agreed with all of it.
