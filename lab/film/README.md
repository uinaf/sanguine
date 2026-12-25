# The film of the main demo

```sh
node lab/film/main.ts
```

It plays [the main demo](../../examples/main-demo/README.md) in a real browser with a real server, kills that server, and writes `.sanguine/film/main-demo.mp4`. Give it a path to write elsewhere. It needs `ffmpeg`.

- **Nothing is cut or made faster.** The pauses are there so that people can read.
- **The page is the real one.** The film adds only the pointer, the frames and the line at the bottom.
- **It waits for what the page must say,** and writes no film when that does not come.
- **It leaves out steps 7 to 9** of [the test](../../examples/main-demo/test/steps.ts): the second tab, the late change and the comparison with the model.
