// `toneweft report`: prints the per-track density, register, dynamics and energy report for one song.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSong } from '../../src/music/song';
import { reportSong, songLoad } from '../analysis/report';

export interface ReportResult {
  code: number;
  output: string;
}

/** Reports one `.song` file. With `budget`, exits 1 when peak concurrent load exceeds it. */
export function runReport(file: string, options: { verbose?: boolean; budget?: number } = {}): ReportResult {
  const path = resolve(file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { code: 1, output: `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}` };
  }
  try {
    const output = reportSong(text, { verbose: options.verbose, budget: options.budget });
    let code = 0;
    if (options.budget !== undefined) {
      const parsed = parseSong(text);
      if (parsed.ok && songLoad(parsed.song).peak > options.budget) code = 1;
    }
    return { code, output };
  } catch (error) {
    return { code: 1, output: `${path} does not parse: ${error instanceof Error ? error.message : String(error)}` };
  }
}
