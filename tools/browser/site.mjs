// Browser check of the listening page (site/): builds it, opens the build, and plays every song with and
// without its extra layers, every sound, and the first instrument of each family. Fails when one is silent
// or the page prints an error.
//   npm run check:site
import { resolve } from 'node:path';
import { build, preview } from 'vite';
import { openEdge } from './cdp.mjs';

const root = resolve(import.meta.dirname, '../../site');
await build({ root, logLevel: 'error' });
const server = await preview({ root, logLevel: 'error', preview: { port: 0 } });
const page = await openEdge();
// Everything the page plays goes through a meter on its context, which has to be there before the page's own code.
const METER = `(() => {
    window.peak = 0;
    const connect = AudioNode.prototype.connect;
    const Plain = AudioContext;
    window.AudioContext = class extends Plain {
      constructor(...args) {
        super(...args);
        this.meter = this.createAnalyser();
        connect.call(this.meter, this.destination);
        const data = new Float32Array(this.meter.fftSize);
        setInterval(() => { this.meter.getFloatTimeDomainData(data); for (const x of data) window.peak = Math.max(window.peak, Math.abs(x)); }, 15);
      }
    };
    AudioNode.prototype.connect = function (to, ...rest) {
      const { meter } = this.context;
      return connect.call(this, meter && to === this.context.destination && this !== meter ? meter : to, ...rest);
    };
  })()`;
let failed = false;
try {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: METER });
  await page.goto(server.resolvedUrls.local[0], 1500);
  const result = await page.ev(`(async () => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const errors = [];
    addEventListener('error', (event) => errors.push(event.message));
    console.error = console.warn = (...args) => errors.push(args.join(' '));
    /** Clicks, and says whether it was heard within so many seconds. */
    const heard = async (button, seconds) => {
      await wait(60);
      window.peak = 0;
      button.click();
      for (let waited = 0; waited < seconds * 1000; waited += 25) {
        if (window.peak > 0.004) return true;
        await wait(25);
      }
      return false;
    };
    const silent = [];
    const all = (selector) => [...document.querySelectorAll(selector)];
    for (const swatch of all('.swatch')) {
      if (!await heard(swatch, 5)) silent.push(swatch.textContent);
      for (const box of all('.switch input')) {
        box.click();
        await wait(300);
        if (!box.checked || document.querySelectorAll('#loom .off').length > 0) errors.push('the ' + swatch.textContent + ' layer did not light up');
      }
    }
    document.querySelector('#play').click();
    await wait(400);
    for (const tile of all('[data-sound]')) if (!await heard(tile, 3)) silent.push(tile.dataset.sound);
    for (const family of all('.rows')) {
      const row = family.querySelector('.instrument');
      if (!await heard(row, 5)) silent.push(row.textContent);
      row.click();
      await wait(400);
    }
    return { songs: all('.swatch').length, sounds: all('[data-sound]').length, instruments: all('.instrument').length, silent, errors };
  })()`);
  failed = !result || result.songs === 0 || result.sounds === 0 || result.silent.length > 0 || result.errors.length > 0;
  console.log(JSON.stringify(result));
} finally {
  await page.close();
  await server.close();
}
console.log(JSON.stringify({ ok: !failed }));
process.exitCode = failed ? 1 : 0;
