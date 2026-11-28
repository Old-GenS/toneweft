// Audition page browser check: copies the demo song into a temp folder, starts the audition
// server on it, and drives the page for cards, playback, layers, notes and live reload.
//   npm run check:audition
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openEdge, sleep } from './cdp.mjs';
import { startAudition } from '../audition/server.mjs';

const REPO = resolve(import.meta.dirname, '../..');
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
