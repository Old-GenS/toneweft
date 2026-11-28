// `toneweft report`: prints the per-track density, register, dynamics and energy report for one song.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { reportSong } from '../analysis/report';

export interface ReportResult {
  code: number;
  output: string;
}

/** Reports one `.song` file. */
export function runReport(file: string, options: { verbose?: boolean } = {}): ReportResult {
  const path = resolve(file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return { code: 1, output: `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}` };
  }
  try {
    return { code: 0, output: reportSong(text, { verbose: options.verbose }) };
  } catch (error) {
    return { code: 1, output: `${path} does not parse: ${error instanceof Error ? error.message : String(error)}` };
  }
}
