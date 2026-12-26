// Copies a WAV that a browser check or tool left in `window.__wav` out of the page.

/** Bytes fetched from the page at a time. */
const CHUNK = 6_000_000;

export async function fetchWav(page, bytes) {
  const parts = [];
  for (let from = 0; from < bytes; from += CHUNK) {
    const part = await page.ev(`new Promise((done, failed) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.onerror = () => failed(reader.error);
      reader.readAsDataURL(new Blob([window.__wav.subarray(${from}, ${from + CHUNK})]));
    })`);
    if (typeof part !== 'string') throw new Error('the browser stopped before the audio was copied');
    parts.push(Buffer.from(part, 'base64'));
  }
  const wav = Buffer.concat(parts);
  if (wav.length !== bytes) throw new Error(`copied ${wav.length} of ${bytes} bytes from the browser`);
  return wav;
}
