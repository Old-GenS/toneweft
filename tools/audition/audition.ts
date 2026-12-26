// Dev-only audition page: one cue card per song with playback, loop, layer and style controls,
// check results, an on-demand balance run and notes saved to the songs folder.
import {
  Engine,
  STYLES,
  STYLE_DEFS,
  barAt,
  parseSong,
  secondsToTick,
} from '../../src/index';
import type { Song, StyleId } from '../../src/index';
import { Sfx } from '../../src/game/sfx';
import { parseSfx } from '../../src/sfx/parse';
import type { SfxBank } from '../../src/sfx/parse';
import { analyzeSong } from '../check/analyze';
import type { SongAnalysis } from '../check/analyze';

interface SongFile { file: string; text: string }
interface SfxFile { file: string; text: string }

interface CardView {
  file: string;
  title: string;
  text: string;
  analysis: SongAnalysis;
  song: Song | null;
  el: HTMLElement;
  style: HTMLSelectElement;
  loop: HTMLInputElement;
  from: HTMLInputElement;
  to: HTMLInputElement;
  play: HTMLButtonElement;
  layers: Map<string, HTMLInputElement>;
  position: HTMLElement;
  error: HTMLElement;
  output: HTMLPreElement;
  notes: HTMLTextAreaElement;
  saved: HTMLElement;
  dirty: boolean;
}

interface SfxCardView {
  file: string;
  text: string;
  bank: SfxBank | null;
  el: HTMLElement;
  error: HTMLElement;
  status: HTMLElement;
}

declare global {
  interface Window {
    __audition: {
      engine: Engine | null;
      cards: { file: string; title: string }[];
      sfx: Sfx | null;
      sfxCards: { file: string; names: string[] }[];
    };
  }
}

window.__audition = { engine: null, cards: [], sfx: null, sfxCards: [] };

const cards = new Map<string, CardView>();
const sfxCards = new Map<string, SfxCardView>();
const root = document.querySelector<HTMLElement>('#cards')!;
let ctx: AudioContext | null = null;
let engine: Engine | null = null;
let sfxPlayer: Sfx | null = null;
let currentFile: string | null = null;

function getEngine(): Engine {
  if (!engine) {
    ctx = new AudioContext();
    engine = new Engine(ctx);
    window.__audition.engine = engine;
  }
  return engine;
}

function syncCards(): void {
  window.__audition.cards = [...cards.values()].map(({ file, title }) => ({ file, title }));
  window.__audition.sfxCards = [...sfxCards.values()].map(({ file, bank }) => ({
    file,
    names: bank ? bank.sounds.map((sound) => sound.name) : [],
  }));
}

function getSfx(): Sfx {
  if (!sfxPlayer) {
    getEngine();
    sfxPlayer = new Sfx(ctx!, { destination: ctx!.destination });
    window.__audition.sfx = sfxPlayer;
  }
  return sfxPlayer;
}

function showError(view: { error: HTMLElement }, error: unknown): void {
  view.error.textContent = error instanceof Error ? error.message : String(error);
}

function fmtTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function currentBar(song: Song, position: number): number {
  return barAt(song, secondsToTick(song, position)).number;
}

async function getSongs(): Promise<SongFile[]> {
  const response = await fetch('/__audition/songs');
  if (!response.ok) throw new Error(`could not read songs (${response.status})`);
  return response.json() as Promise<SongFile[]>;
}

async function getSfxFiles(): Promise<SfxFile[]> {
  const response = await fetch('/__audition/sfx');
  if (!response.ok) throw new Error(`could not read sfx (${response.status})`);
  return response.json() as Promise<SfxFile[]>;
}

async function getNotes(): Promise<Record<string, string>> {
  const response = await fetch('/__audition/notes');
  if (!response.ok) return {};
  const data = await response.json() as { notes?: Record<string, string> };
  return data.notes ?? {};
}

function applyLoop(view: CardView): boolean {
  const e = getEngine();
  try {
    if (!view.loop.checked) e.setLoop(null);
    else e.setLoop({ fromBar: Number(view.from.value), toBar: Number(view.to.value) });
    view.error.textContent = '';
    return true;
  } catch (error) {
    showError(view, error);
    return false;
  }
}

function updatePlayButtons(): void {
  for (const view of cards.values()) {
    const active = currentFile === view.file && engine?.playing === true;
    view.play.textContent = active ? 'Stop' : 'Play';
  }
}

function loadView(view: CardView): boolean {
  if (!view.song) {
    view.error.textContent = 'cannot play: this song did not parse';
    return false;
  }
  const e = getEngine();
  if (currentFile !== view.file) {
    e.load(view.song);
    currentFile = view.file;
    e.setStyle(view.style.value as StyleId);
    for (const [layer, box] of view.layers) e.setLayerVolume(layer, box.checked ? 1 : 0);
  }
  return true;
}

function renderCard(file: string, text: string, noteText: string): CardView {
  const previous = cards.get(file);
  previous?.el.remove();

  const analysis = analyzeSong(text);
  const song = analysis.ok ? analysis.song : null;
  const title = song?.meta.title ?? file;
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.file = file;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  const fileLine = el('div', 'file');
  fileLine.textContent = file;
  const heading = el('h2');
  heading.textContent = title;
  card.append(fileLine, heading);

  const meta = el('div', 'meta');
  const layers = song ? [...new Set(song.tracks.map((track) => track.layer))] : [];
  if (song) {
    meta.textContent = [
      STYLE_DEFS[song.meta.style].name,
      song.meta.key,
      `${song.meta.tempo} BPM`,
      `${song.bars.length} bars`,
      fmtTime(analysis.seconds),
      `layers: ${layers.join(', ')}`,
    ].join(' · ');
  }
  card.append(meta);

  const check = el('div', analysis.ok ? 'check' : 'check bad');
  check.textContent = analysis.ok
    ? `${analysis.clashes} clashes${analysis.explained ? ` (+${analysis.explained} explained)` : ''} · off-chord ${analysis.offChord ?? '–'}`
    : `parse error: ${analysis.errors.join('; ')}`;
  card.append(check);

  const style = el('select');
  for (const id of STYLES) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = STYLE_DEFS[id].name;
    style.append(option);
  }
  if (song) style.value = song.meta.style;

  const play = el('button');
  play.textContent = 'Play';
  play.dataset.action = 'play';
  const loop = el('input');
  loop.type = 'checkbox';
  loop.dataset.role = 'loop';
  const from = el('input');
  from.type = 'number';
  from.min = '1';
  from.dataset.role = 'loop-from';
  const to = el('input');
  to.type = 'number';
  to.min = '1';
  to.dataset.role = 'loop-to';
  if (song?.meta.loop) {
    // A `loop:` header opens the card on its loop, ticked, as the engine plays it.
    from.value = String(song.meta.loop.fromBar);
    to.value = String(song.meta.loop.toBar);
    loop.checked = true;
  } else if (song) {
    from.value = String(song.bars[0].number);
    to.value = String(song.bars[song.bars.length - 1].number);
  }
  const seam = el('button');
  seam.textContent = 'Seam';
  seam.dataset.action = 'seam';
  const position = el('div', 'position');
  position.textContent = '–';

  const controls = el('div');
  const row1 = el('div', 'row');
  const styleLabel = el('label');
  styleLabel.append('Style ', style);
  row1.append(play, styleLabel);
  const row2 = el('div', 'row');
  const loopLabel = el('label');
  loopLabel.append(loop, ' Loop from ', from, ' to ', to);
  row2.append(loopLabel, seam);
  controls.append(row1, row2);

  const layerBoxes = new Map<string, HTMLInputElement>();
  const otherLayers = layers.filter((layer) => layer !== 'base');
  if (otherLayers.length > 0) {
    const layerRow = el('div', 'layers');
    for (const layer of otherLayers) {
      const box = el('input');
      box.type = 'checkbox';
      box.checked = true;
      box.dataset.layer = layer;
      const label = el('label');
      label.append(box, ` ${layer}`);
      layerRow.append(label);
      layerBoxes.set(layer, box);
    }
    controls.append(layerRow);
  }
  card.append(controls, position);

  const error = el('div', 'error');
  const output = el('pre');
  output.hidden = true;
  const balance = el('button');
  balance.textContent = 'Run balance';
  balance.dataset.action = 'balance';
  const balanceRow = el('div', 'row');
  balanceRow.append(balance);
  const notes = el('textarea');
  notes.dataset.role = 'notes';
  notes.placeholder = 'Listening notes for this song';
  notes.value = noteText;
  const save = el('button');
  save.textContent = 'Save note';
  save.dataset.action = 'save-note';
  const saved = el('span', 'status');
  const notesRow = el('div', 'row');
  notesRow.append(save, saved);
  card.append(error, balanceRow, output, notes, notesRow);
  root.append(card);

  const view: CardView = {
    file, title, text, analysis, song, el: card, style, loop, from, to, play,
    layers: layerBoxes, position, error, output, notes, saved, dirty: false,
  };
  cards.set(file, view);

  play.addEventListener('click', () => {
    try {
      const e = getEngine();
      if (currentFile === file && e.playing) {
        e.pause();
        e.seek(0);
        updatePlayButtons();
        return;
      }
      if (!loadView(view)) return;
      applyLoop(view);
      e.play();
      view.error.textContent = '';
      updatePlayButtons();
    } catch (error_) {
      showError(view, error_);
    }
  });

  style.addEventListener('change', () => {
    if (!engine || currentFile !== file) return;
    try {
      engine.setStyle(style.value as StyleId);
    } catch (error_) {
      showError(view, error_);
    }
  });

  loop.addEventListener('change', () => {
    if (engine && currentFile === file) applyLoop(view);
  });
  from.addEventListener('change', () => {
    if (engine && currentFile === file) applyLoop(view);
  });
  to.addEventListener('change', () => {
    if (engine && currentFile === file) applyLoop(view);
  });

  seam.addEventListener('click', () => {
    try {
      if (!view.song) return;
      const e = getEngine();
      if (!loadView(view)) return;
      view.loop.checked = true;
      if (!applyLoop(view)) return;
      const region = e.loop;
      if (!region) return;
      const bars = region.toBar - region.fromBar + 1;
      const barSeconds = (region.end - region.start) / Math.max(1, bars);
      e.seek(Math.max(region.start, region.end - 2 * barSeconds));
      e.play();
      updatePlayButtons();
    } catch (error_) {
      showError(view, error_);
    }
  });

  for (const [layer, box] of layerBoxes) {
    box.addEventListener('change', () => {
      if (!engine || currentFile !== file) return;
      try {
        engine.setLayerVolume(layer, box.checked ? 1 : 0, 1.5);
        view.error.textContent = '';
      } catch (error_) {
        showError(view, error_);
      }
    });
  }

  balance.addEventListener('click', () => {
    void (async () => {
      balance.disabled = true;
      output.hidden = false;
      output.textContent = 'Running balance…';
      try {
        const response = await fetch('/__audition/balance', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ file, style: style.value }),
        });
        const result = await response.json() as { code?: number; output?: string; error?: string };
        output.textContent = result.error ?? result.output ?? '';
      } catch (error_) {
        output.textContent = error_ instanceof Error ? error_.message : String(error_);
      } finally {
        balance.disabled = false;
      }
    })();
  });

  notes.addEventListener('input', () => {
    view.dirty = true;
    saved.textContent = '';
  });
  save.addEventListener('click', () => {
    void (async () => {
      save.disabled = true;
      try {
        const response = await fetch('/__audition/notes', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ file, text: notes.value }),
        });
        if (!response.ok) throw new Error(`could not save note (${response.status})`);
        view.dirty = false;
        saved.textContent = 'Saved';
      } catch (error_) {
        showError(view, error_);
      } finally {
        save.disabled = false;
      }
    })();
  });

  return view;
}

function renderSfxCard(file: string, text: string): SfxCardView {
  const previous = sfxCards.get(file);
  previous?.el.remove();

  const parsed = parseSfx(text);
  const card = document.createElement('article');
  card.className = 'card sfx-card';
  card.dataset.file = file;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  const fileLine = el('div', 'file');
  fileLine.textContent = file;
  const heading = el('h2');
  heading.textContent = 'Sound effects';
  card.append(fileLine, heading);

  const error = el('div', 'error');
  const status = el('span', 'status');
  const view: SfxCardView = {
    file,
    text,
    bank: parsed.ok ? parsed.bank : null,
    el: card,
    error,
    status,
  };
  sfxCards.set(file, view);

  if (!parsed.ok) {
    error.textContent = parsed.errors.join('; ');
  } else {
    for (const sound of parsed.bank.sounds) {
      const row = el('div', 'row');
      const play = el('button');
      play.textContent = sound.name;
      play.dataset.sfx = sound.name;
      const spam = el('button');
      spam.textContent = '×8';
      spam.dataset.spam = sound.name;
      play.addEventListener('click', () => {
        if (!view.bank) return;
        try {
          const player = getSfx();
          player.load(view.bank);
          player.play(sound.name);
          error.textContent = '';
          status.textContent = 'playing';
        } catch (error_) {
          showError(view, error_);
        }
      });
      spam.addEventListener('click', () => {
        if (!view.bank) return;
        try {
          const player = getSfx();
          player.load(view.bank);
          const start = ctx!.currentTime;
          let played = 0;
          for (let i = 0; i < 8; i += 1) {
            if (player.play(sound.name, { when: start + i * 0.012 })) played += 1;
          }
          error.textContent = '';
          status.textContent = `played ${played}/8`;
        } catch (error_) {
          showError(view, error_);
        }
      });
      row.append(play, spam);
      card.append(row);
    }
  }

  card.append(error, status);
  root.append(card);
  return view;
}

async function reloadSfx(file: string): Promise<void> {
  const files = await getSfxFiles();
  const found = files.find((entry) => entry.file === file);
  if (!found) {
    const previous = sfxCards.get(file);
    previous?.el.remove();
    sfxCards.delete(file);
    syncCards();
    return;
  }
  renderSfxCard(file, found.text);
  syncCards();
}

async function reload(file: string): Promise<void> {
  const [songs, notes] = await Promise.all([getSongs(), getNotes()]);
  const found = songs.find((song) => song.file === file);
  const previous = cards.get(file);
  if (!found) {
    previous?.el.remove();
    cards.delete(file);
    if (currentFile === file) {
      engine?.pause();
      currentFile = null;
    }
    syncCards();
    return;
  }

  const wasPlaying = Boolean(engine && currentFile === file && engine.playing);
  const position = wasPlaying ? engine!.position : 0;
  const loop = wasPlaying ? engine!.loop : null;
  const style = previous?.style.value;
  const layerVolumes = new Map<string, number>();
  if (previous) {
    for (const [layer, box] of previous.layers) layerVolumes.set(layer, box.checked ? 1 : 0);
  }
  const noteText = previous?.dirty ? previous.notes.value : (notes[file] ?? '');

  const view = renderCard(file, found.text, noteText);
  if (style && [...view.style.options].some((option) => option.value === style)) view.style.value = style;
  if (wasPlaying && view.song) {
    const e = engine!;
    e.load(view.song);
    currentFile = file;
    e.setStyle(view.style.value as StyleId);
    try {
      if (loop) e.setLoop(loop);
      else e.setLoop(null);
    } catch {
      e.setLoop(null);
    }
    for (const [layer, volume] of layerVolumes) e.setLayerVolume(layer, volume);
    e.seek(Math.min(position, e.duration));
    e.play();
  }
  syncCards();
  updatePlayButtons();
}

if (import.meta.hot) {
  import.meta.hot.on('audition:changed', (data: { file?: string }) => {
    if (!data?.file) return;
    if (data.file.endsWith('.sfx')) void reloadSfx(data.file);
    else void reload(data.file);
  });
}

setInterval(() => {
  for (const view of cards.values()) {
    if (engine && currentFile === view.file && view.song) {
      const position = engine.position;
      view.position.textContent = `bar ${currentBar(view.song, position)} · ${fmtTime(position)}`;
    } else {
      view.position.textContent = '–';
    }
  }
  updatePlayButtons();
}, 250);

async function main(): Promise<void> {
  try {
    const [songs, sfxFiles, notes] = await Promise.all([getSongs(), getSfxFiles(), getNotes()]);
    for (const song of songs) renderCard(song.file, song.text, notes[song.file] ?? '');
    for (const sfx of sfxFiles) renderSfxCard(sfx.file, sfx.text);
    syncCards();
  } catch (error) {
    root.textContent = error instanceof Error ? error.message : String(error);
  }
}

void main();
