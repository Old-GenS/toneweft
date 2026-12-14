## Long-running jobs

Any tool or job that runs longer than a few minutes (renders over many songs or notes, scans,
measuring runs) saves and prints its result after every item, can restart where it stopped, and is
first run on two items, including the step from one item to the next, before the full run. Start a
new long tool from one that already does this (`tools/browser/song-levels.mjs` in Drumline Radio,
`tools/browser/clicks.mjs` in Toneweft), not from scratch: a job that keeps its results until the end
loses them all when it is stopped.
