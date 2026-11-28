// Song report: reads one .song file and prints the numbers that are hard to hear from a score —
// density, register, velocity spread, rests, repetition, and how the energy changes per section.
// This is a report, not a pass/fail gate. Flags are heuristics, not rules.
//   SONG=examples/demo.song npm run report:song
//   SONG=out/draft.song VERBOSE=1 npm run report:song
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { reportSong } from './report';

const PATH = process.env.SONG ?? 'examples/demo.song';
const VERBOSE = Boolean(process.env.VERBOSE);

it(`song report: ${PATH}`, () => {
  try {
    console.log(reportSong(readFileSync(PATH, 'utf8'), { verbose: VERBOSE }));
  } catch (error) {
    throw new Error(`${PATH} does not parse: ${error instanceof Error ? error.message : String(error)}`);
  }
});
