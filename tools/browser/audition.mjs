// Audition page browser check: copies the demo song into a temp folder, starts the audition
// server on it, and drives the page for cards, playback, layers, notes and live reload. Then it
// opens the page from the machine's LAN address: over http, where there is no AudioWorklet, a
// measured piano must still play and warn once; over https it must play through the worklet.
//   npm run check:audition
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openEdge, sleep } from './cdp.mjs';
import { startAudition } from '../audition/server.mjs';

const REPO = resolve(import.meta.dirname, '../..');
// A measured instrument, so the fallback check covers more than plain synth patches.
const PIANO = `title: Piano
composer: SZ
year: 2026
source: original
category: originals
style: studio
key: C major
tempo: 120
time: 4/4

track piano role=lead inst=grand-piano
| C4/4 E4/4 G4/4 C5/4 | C4/4 E4/4 G4/4 C5/4 |
`;
const dir = mkdtempSync(join(tmpdir(), 'toneweft-audition-'));
const notesFile = join(dir, 'notes.md');
const songFile = join(dir, 'demo.song');
const sfxFile = join(dir, 'demo.sfx');
let server;
let browser;
try {
  copyFileSync(join(REPO, 'examples/demo.song'), songFile);
  copyFileSync(join(REPO, 'examples/demo.sfx'), sfxFile);
  server = await startAudition(dir);
  browser = await openEdge();
  await browser.goto(server.url, 2500);

  const results = [];
  const report = (name, pass, extra = {}) => {
    const result = { check: name, pass, ...extra };
    results.push(result);
    console.log(JSON.stringify(result));
    return pass;
  };

  const cards = await browser.ev(`(() => {
    const cards = window.__audition && window.__audition.cards;
    const card = document.querySelector('.card[data-file="demo.song"]');
    return {
      count: cards ? cards.length : -1,
      file: cards && cards[0] ? cards[0].file : null,
      text: card ? card.textContent : '',
    };
  })()`);
  report('cards', cards?.count === 1 && cards.file === 'demo.song' && cards.text.includes('clashes'), {
    count: cards?.count, file: cards?.file,
  });

  const sfxCard = await browser.ev(`(() => {
    const card = document.querySelector('.sfx-card[data-file="demo.sfx"]');
    return {
      card: Boolean(card),
      hit: Boolean(card && card.querySelector('[data-sfx="hit"]')),
      spam: Boolean(card && card.querySelector('[data-spam="hit"]')),
      names: window.__audition.sfxCards[0] ? window.__audition.sfxCards[0].names : [],
    };
  })()`);
  report('sfx-card', sfxCard?.card === true && sfxCard.hit === true && sfxCard.spam === true && sfxCard.names.length === 6, sfxCard);

  const clickedSfx = await browser.ev(`(() => {
    const button = document.querySelector('.sfx-card[data-file="demo.sfx"] [data-sfx="hit"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  const sfxPlaying = await browser.ev(`Boolean(window.__audition.sfx)`);
  report('sfx-play', clickedSfx === true && sfxPlaying === true, { playing: sfxPlaying });

  await browser.ev(`(() => {
    const button = document.querySelector('.sfx-card[data-file="demo.sfx"] [data-spam="hit"]');
    if (button) button.click();
  })()`);
  await sleep(250);
  const spamStatus = await browser.ev(`(() => {
    const card = document.querySelector('.sfx-card[data-file="demo.sfx"]');
    const status = card ? card.querySelector('.status') : null;
    return status ? status.textContent : '';
  })()`);
  report('sfx-spam', /played [1-8]\/8/.test(spamStatus ?? ''), { status: spamStatus });

  // The full check of a song, as `toneweft check <song>` prints it.
  await browser.ev(`document.querySelector('.card[data-file="demo.song"] [data-action="check"]').click()`);
  const checkOutput = `document.querySelector('.card[data-file="demo.song"] pre').textContent`;
  for (let waited = 0; waited < 90 && !/fix/i.test(await browser.ev(checkOutput)); waited += 1) await sleep(1000);
  const checked = await browser.ev(checkOutput);
  report('check', /Energy:[\s\S]*Levels in[\s\S]*(To fix|Nothing to fix)/.test(checked), { lines: checked.split('\n').length });

  const clicked = await browser.ev(`(() => {
    const button = document.querySelector('.card[data-file="demo.song"] [data-action="play"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  await sleep(1000);
  const playing = await browser.ev(`Boolean(window.__audition.engine && window.__audition.engine.playing)`);
  report('play', clicked === true && playing === true, { playing });

  const unchecked = await browser.ev(`(() => {
    const box = document.querySelector('.card[data-file="demo.song"] [data-layer="boss"]');
    if (!box) return false;
    box.click();
    return box.checked === false;
  })()`);
  await sleep(2000);
  const bossVolume = await browser.ev(`window.__audition.engine ? window.__audition.engine.getLayerVolume('boss') : null`);
  report('layer', unchecked === true && bossVolume === 0, { bossVolume });

  const typed = await browser.ev(`(() => {
    const box = document.querySelector('.card[data-file="demo.song"] [data-role="notes"]');
    const save = document.querySelector('.card[data-file="demo.song"] [data-action="save-note"]');
    if (!box || !save) return false;
    box.value = 'too bright';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    save.click();
    return true;
  })()`);
  await sleep(500);
  let notesText = '';
  try {
    notesText = readFileSync(notesFile, 'utf8');
  } catch {
    notesText = '';
  }
  report('notes', typed === true && notesText.includes('## demo.song') && notesText.includes('too bright'), {
    saved: notesText.length > 0,
  });

  const text = readFileSync(songFile, 'utf8').replace(/^title:.*$/m, 'title: Reloaded Demo');
  writeFileSync(songFile, text);
  let reloaded = false;
  let stillPlaying = false;
  for (let i = 0; i < 12; i += 1) {
    await sleep(250);
    const state = await browser.ev(`(() => {
      const card = document.querySelector('.card[data-file="demo.song"]');
      return {
        text: card ? card.textContent : '',
        playing: Boolean(window.__audition.engine && window.__audition.engine.playing),
      };
    })()`);
    reloaded = Boolean(state?.text?.includes('Reloaded Demo'));
    stillPlaying = state?.playing === true;
    if (reloaded && stillPlaying) break;
  }
  report('reload', reloaded && stillPlaying, { reloaded, playing: stillPlaying });

  for (const https of [false, true]) {
    const name = https ? 'lan-https' : 'lan-http';
    const lan = await startAudition(dir, { host: true, https });
    try {
      const url = lan.networkUrls[0];
      if (!url) {
        console.log(JSON.stringify({ check: name, skipped: 'no LAN address on this machine' }));
        continue;
      }
      // Accepts the self-signed certificate, as a person does once on their phone.
      await browser.send('Security.setIgnoreCertificateErrors', { ignore: true });
      await browser.goto(url, 2500);
      const state = await browser.ev(`(async () => {
        const { parseSong } = await import('/src/music/song.ts');
        const { Engine } = await import('/src/audio/engine.ts');
        const warnings = [];
        const warn = console.warn;
        console.warn = (...args) => { warnings.push(args.join(' ')); warn(...args); };
        const parsed = parseSong(${JSON.stringify(PIANO)});
        if (!parsed.ok) return { error: JSON.stringify(parsed.errors) };
        const ctx = new AudioContext();
        await ctx.resume();
        const engine = new Engine(ctx);
        await engine.ready();
        const again = new Engine(ctx);
        await again.ready();
        const tap = ctx.createAnalyser();
        engine.master.connect(tap);
        const data = new Float32Array(tap.fftSize);
        engine.load(parsed.song);
        engine.play();
        let peak = 0;
        for (let i = 0; i < 20; i += 1) {
          await new Promise((done) => setTimeout(done, 75));
          tap.getFloatTimeDomainData(data);
          for (const x of data) peak = Math.max(peak, Math.abs(x));
        }
        return {
          secure: isSecureContext, worklet: Boolean(ctx.audioWorklet), ticker: engine.tickerRunning,
          position: engine.position, peak, warnings: warnings.filter((text) => text.startsWith('toneweft:')),
        };
      })()`);
      const plays = state?.position > 0.5 && state.peak > 0.01;
      const path = https
        ? state?.secure === true && state.ticker === true && state.warnings.length === 0
        : state?.secure === false && state.worklet === false && state.ticker === false && state.warnings.length === 1;
      report(name, Boolean(plays && path), state);
    } finally {
      await lan.close();
    }
  }

  const ok = results.every((result) => result.pass);
  console.log(JSON.stringify({ ok }));
  process.exitCode = ok ? 0 : 1;
} catch (error) {
  console.error('audition check failed:', error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
