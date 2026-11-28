import { describe, expect, it } from 'vitest';
// @ts-expect-error notes.mjs is plain ESM without a type declaration.
import { mergeNote, parseNotes } from '../tools/audition/notes.mjs';

describe('parseNotes', () => {
  it('reads an empty file as no notes', () => {
    expect(parseNotes('')).toEqual(new Map());
  });

  it('reads one section and trims it', () => {
    const markdown = '# Audition notes\n\n## demo.song\n\n  too bright  \n';
    expect(parseNotes(markdown)).toEqual(new Map([['demo.song', 'too bright']]));
  });

  it('reads two sections and ignores text before the first heading', () => {
    const markdown = [
      '# Audition notes',
      '',
      'ignored preamble',
      '## one.song',
      '',
      'first note',
      '',
      '## two.song',
      '',
      'second note',
      '',
    ].join('\n');
    expect(parseNotes(markdown)).toEqual(new Map([
      ['one.song', 'first note'],
      ['two.song', 'second note'],
    ]));
  });
});

describe('mergeNote', () => {
  const base = [
    '# Audition notes',
    '',
    '## one.song',
    '',
    'first note',
    '',
    '## two.song',
    '',
    'second note',
    '',
  ].join('\n');

  it('adds a section to a new file with the standard preamble', () => {
    expect(mergeNote('', 'demo.song', 'too bright')).toBe(
      '# Audition notes\n\n## demo.song\n\ntoo bright\n',
    );
  });

  it('appends a new section after the existing ones', () => {
    expect(mergeNote(base, 'three.song', 'third note')).toBe(
      `${base}\n## three.song\n\nthird note\n`,
    );
  });

  it('replaces only the named section', () => {
    expect(mergeNote(base, 'one.song', 'changed')).toBe([
      '# Audition notes',
      '',
      '## one.song',
      '',
      'changed',
      '',
      '## two.song',
      '',
      'second note',
      '',
    ].join('\n'));
  });

  it('removes a section when the text is empty', () => {
    expect(mergeNote(base, 'one.song', '  ')).toBe([
      '# Audition notes',
      '',
      '## two.song',
      '',
      'second note',
      '',
    ].join('\n'));
  });

  it('keeps the preamble and other sections byte-identical', () => {
    const markdown = 'preamble stays\n\n## one.song\n\none\n\n\n## two.song\n\n  two  \n';
    const merged = mergeNote(markdown, 'one.song', 'new one');
    expect(merged.startsWith('preamble stays\n\n')).toBe(true);
    expect(merged).toContain('## two.song\n\n  two  \n');
  });
});
