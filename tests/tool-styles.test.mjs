import { expect, it } from 'vitest';
import { STYLES } from '../src/music/roles';
import { STYLES as TOOL_STYLES } from '../tools/browser/styles.mjs';

it('the command-line tools know every style the engine has', () => {
  expect(TOOL_STYLES).toEqual([...STYLES]);
});
