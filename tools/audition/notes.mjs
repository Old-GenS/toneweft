// Read and merge the audition page's notes.md. Pure functions only: no file I/O, so the browser
// server owns reading and writing the file. A note section is a `## <song file name>` heading and
// the text up to the next `## ` heading.
const HEADING = /^## (.+)$/;

/** Every `## <song>` section in `markdown` as a file name -> trimmed note. */
export function parseNotes(markdown) {
  /** @type {Map<string, string>} */
  const notes = new Map();
  let song = null;
  /** @type {string[]} */
  let body = [];
  const flush = () => {
    if (song !== null) notes.set(song, body.join('\n').trim());
  };
  for (const line of markdown.split('\n')) {
    const match = HEADING.exec(line.replace(/\r$/, ''));
    if (match) {
      flush();
      song = match[1].trim();
      body = [];
    } else if (song !== null) {
      body.push(line.replace(/\r$/, ''));
    }
  }
  flush();
  return notes;
}

/**
 * Replaces `song`'s section with `text`, or appends it. Empty `text` removes the section. Text
 * before the first heading and every other section is kept byte for byte.
 */
export function mergeNote(markdown, song, text) {
  const clean = text.trim();
  /** @type {{ start: number, name: string }[]} */
  const headings = [];
  const heading = /^## (.+)$/gm;
  let match;
  while ((match = heading.exec(markdown)) !== null) {
    headings.push({ start: match.index, name: match[1].trim() });
  }

  const index = headings.findIndex((item) => item.name === song);
  if (index >= 0) {
    const start = headings[index].start;
    const end = index + 1 < headings.length ? headings[index + 1].start : markdown.length;
    const before = markdown.slice(0, start);
    const after = markdown.slice(end);
    if (clean === '') return before + after;
    const block = `## ${song}\n\n${clean}\n`;
    return before + block + (after.length > 0 ? '\n' : '') + after;
  }

  if (clean === '') return markdown;
  if (markdown === '') return `# Audition notes\n\n## ${song}\n\n${clean}\n`;
  let base = markdown;
  if (!base.endsWith('\n')) base += '\n\n';
  else if (!base.endsWith('\n\n')) base += '\n';
  return `${base}## ${song}\n\n${clean}\n`;
}
