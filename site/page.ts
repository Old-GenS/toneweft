// The listening page: every song, sound and instrument the package ships. It reads their files, so a new one
// shows up here by itself. One thing plays at a time.
import '@fontsource-variable/instrument-sans/standard.css';
import './page.css';
import { auditionSongText, Engine, instrumentCatalog, parseSong, STYLE_DEFS, STYLES } from '../src/index';
import type { CatalogEntry, Family, Song, StyleId } from '../src/index';
import { GameAudio } from '../src/game/index';
import { parseSfx } from '../src/sfx/parse';
import type { SfxSound } from '../src/sfx/parse';
import starterSounds from '../starter.sfx?raw';
import vocabulary from '../library/vocabulary.json';
import { soundGroups, soundPicture } from './sounds';
import { makeCloth } from './weave';
import type { Cloth } from './weave';

const songTexts = import.meta.glob<string>('../library/pieces/*.song', { query: '?raw', import: 'default', eager: true });
const songLabels = import.meta.glob<{ use: string[] }>('../library/pieces/*.json', { import: 'default', eager: true });
const songSets = import.meta.glob<{ title: string; about: string; pieces: string[] }>('../library/sets/*.json', { import: 'default', eager: true });
const soundTexts = import.meta.glob<string>('../library/sounds/*.sfx', { query: '?raw', import: 'default', eager: true });

const FAMILY_NAMES: Record<Family, string> = {
  leads: 'Leads', keys: 'Keys and plucks', pads: 'Pads', basses: 'Basses', kits: 'Drum kits',
};
/** How many `--dye-*` colours page.css has. */
const DYES = 6;

function find<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`the page has no ${selector}`);
  return found;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

let context: AudioContext | null = null;
let engine: Engine | null = null;
/** Undoes the look of whatever is playing. */
let stopped: (() => void) | null = null;

const theContext = (): AudioContext => (context ??= new AudioContext());

function stop(): void {
  engine?.pause();
  stopped?.();
  stopped = null;
}

/** Plays a song from its start, once `stop()` has ended what played before. */
function start(song: Song, layersOn: ReadonlySet<string>, whenStopped: () => void): Engine {
  if (!engine) {
    engine = new Engine(theContext());
    engine.onEnded = stop;
  }
  void theContext().resume();
  engine.load(song);
  engine.seek(0);
  for (const layer of engine.layers) engine.setLayerVolume(layer, layer === 'base' || layersOn.has(layer) ? 1 : 0);
  engine.play();
  stopped = whenStopped;
  return engine;
}

function read(text: string): Song {
  const parsed = parseSong(text);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.song;
}

// --- Songs: one is on the loom, and the swatches pick which ---

interface Piece {
  name: string;
  song: Song;
  use: string;
  dye: string;
  swatch: HTMLButtonElement;
  /** The extra layers that are switched on. */
  layersOn: Set<string>;
}

const stage = find('#stage');
const playButton = find<HTMLButtonElement>('#play');
let current: Piece | null = null;
let loom: Cloth | null = null;
let songPlays = false;

function putOnLoom(piece: Piece): void {
  current?.swatch.removeAttribute('aria-current');
  current = piece;
  piece.swatch.setAttribute('aria-current', 'true');
  const { song, dye, layersOn } = piece;
  stage.style.setProperty('--dye', `var(${dye})`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(stage).getPropertyValue(dye).trim());
  find('#title').textContent = song.meta.title;
  find('#about').textContent = song.meta.about ?? '';
  playButton.setAttribute('aria-label', `Play ${song.meta.title}`);

  loom?.remove();
  loom = makeCloth(song, false);
  find('#loom').append(loom.element);
  const switches = [...new Set(song.tracks.map((track) => track.layer))].filter((layer) => layer !== 'base').map((layer) => {
    const label = make('label', 'switch');
    const box = make('input');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = layersOn.has(layer);
    loom?.setLayer(layer, box.checked);
    box.addEventListener('change', () => {
      if (box.checked) layersOn.add(layer);
      else layersOn.delete(layer);
      loom?.setLayer(layer, box.checked);
      if (songPlays) engine?.setLayerVolume(layer, box.checked ? 1 : 0, 1.5);
    });
    label.append(box, `${layer[0].toUpperCase()}${layer.slice(1)} layer`);
    return label;
  });
  find('#layers').replaceChildren(...switches);
}

function playLoom(): void {
  if (!current) return;
  let frame = 0;
  const player = start(current.song, current.layersOn, () => {
    cancelAnimationFrame(frame);
    songPlays = false;
    loom?.weave(0);
    stage.classList.remove('playing');
    playButton.setAttribute('aria-pressed', 'false');
  });
  songPlays = true;
  stage.classList.add('playing');
  playButton.setAttribute('aria-pressed', 'true');
  const follow = (): void => {
    loom?.weave(player.position / player.duration);
    frame = requestAnimationFrame(follow);
  };
  follow();
}

playButton.addEventListener('click', () => {
  const wasOn = songPlays;
  stop();
  if (!wasOn) playLoom();
});

const labelsOf = (path: string): string[] => songLabels[path.replace('.song', '.json')]?.use ?? [];
const firstUse = (path: string): number => vocabulary.use.indexOf(labelsOf(path)[0] ?? '');
const pieces = Object.entries(songTexts).sort(([a], [b]) => firstUse(a) - firstUse(b)).map(([path, text], i): Piece => {
  const song = read(text);
  const use = labelsOf(path).join(', ');
  const dye = `--dye-${(i % DYES) + 1}`;
  const swatch = make('button', 'swatch');
  swatch.type = 'button';
  swatch.style.setProperty('--dye', `var(${dye})`);
  const words = make('span', 'swatch-words');
  words.append(make('strong', '', song.meta.title), make('span', '', use));
  swatch.append(makeCloth(song, true).element, words);
  return { name: path.replace(/^.*\/|\.song$/g, ''), song, use, dye, swatch, layersOn: new Set() };
});
for (const piece of pieces) {
  piece.swatch.addEventListener('click', () => {
    stop();
    putOnLoom(piece);
    playLoom();
    stage.scrollIntoView({ block: 'start' });
  });
}
// Songs written to go together stand together, and say so; the others come first.
const sets = Object.values(songSets);
const alone = pieces.filter((piece) => !sets.some((set) => set.pieces.includes(piece.name)));
find('#song-list').append(group('Each on its own', 'swatches', alone.map((piece) => piece.swatch)), ...sets.map((set) => {
  const section = group(`${set.title}, a set`, 'swatches', pieces.filter((piece) => set.pieces.includes(piece.name)).map((piece) => piece.swatch));
  section.querySelector('h3')?.after(make('p', 'lead', set.about));
  return section;
}));
putOnLoom(alone[0] ?? pieces[0]);

// --- Sounds ---

function group(title: string, className: string, items: HTMLElement[]): HTMLElement {
  const section = make('div', 'group');
  const list = make('div', className);
  list.append(...items);
  section.append(make('h3', '', title), list);
  return section;
}

// The files have no name twice, so they play as one bank, the way a game would play it.
const isMeasuredFile = (path: string): boolean => path.endsWith('/measured.sfx');
const written = [starterSounds, ...Object.keys(soundTexts).filter((path) => !isMeasuredFile(path)).map((path) => soundTexts[path])];
const measured = Object.keys(soundTexts).filter(isMeasuredFile).map((path) => soundTexts[path]);
const banks = [...written, ...measured];
const bank = new Map<string, SfxSound>();
for (const text of banks) {
  const parsed = parseSfx(text);
  if (parsed.ok) for (const sound of parsed.bank.sounds) bank.set(sound.name, sound);
}
const sounds = new GameAudio({
  sfx: URL.createObjectURL(new Blob([banks.join('\n')])), sfxGain: 1, reverbSeconds: 1.6, createContext: theContext,
});
// Made ready before the first tap, or that one would play a plain stand-in without its echo.
window.setTimeout(() => void sounds.init(), 300);
const soundTiles = (texts: string[]): HTMLElement[] => texts.flatMap(soundGroups).map(({ title, names }) => group(title, 'tiles', names.map((name) => {
  const tile = make('button', 'tile');
  tile.type = 'button';
  tile.dataset.sound = name;
  const sound = bank.get(name);
  if (sound) tile.innerHTML = soundPicture(sound);
  tile.append(make('span', '', name.replaceAll('-', ' ')));
  const picture = tile.querySelector('svg');
  tile.addEventListener('click', () => {
    stop();
    void sounds.init();
    sounds.sfx(name);
    // The picture is drawn again as the sound plays.
    picture?.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: Math.max(180, 1000 * (sound?.length ?? 0)) });
  });
  return tile;
})));
find('#sound-list').append(...soundTiles(written));
find('#measured-list').append(...soundTiles(measured));

// --- Instruments ---

const styleSelect = find<HTMLSelectElement>('#style');
// Studio has no effects of its own, so an instrument is heard clean until another style is picked: Lo-fi, say,
// puts vinyl crackle over it.
const CLEAN: StyleId = 'studio';
styleSelect.append(new Option(`${STYLE_DEFS[CLEAN].name} (clean)`, CLEAN),
  ...STYLES.filter((id) => id !== CLEAN).map((id) => new Option(STYLE_DEFS[id].name, id)));

function instrumentRow(entry: CatalogEntry): HTMLButtonElement {
  const row = make('button', 'instrument');
  row.type = 'button';
  row.setAttribute('aria-pressed', 'false');
  row.dataset.search = [entry.name, entry.id, ...entry.techniques].join(' ').toLowerCase();
  row.append(make('span', '', entry.name), make('span', 'id', entry.id));
  row.addEventListener('click', () => {
    const wasOn = row.getAttribute('aria-pressed') === 'true';
    stop();
    if (wasOn) return;
    start(read(auditionSongText(entry, styleSelect.value as StyleId)), new Set(), () => row.setAttribute('aria-pressed', 'false'));
    row.setAttribute('aria-pressed', 'true');
  });
  return row;
}

const catalog = instrumentCatalog();
const families = (Object.keys(FAMILY_NAMES) as Family[])
  .map((family) => group(FAMILY_NAMES[family], 'rows', catalog.filter((entry) => entry.family === family).map(instrumentRow)));
find('#instrument-list').append(...families);

const filter = find<HTMLInputElement>('#filter');
filter.addEventListener('input', () => {
  const wanted = filter.value.trim().toLowerCase();
  for (const family of families) {
    const rows = [...family.querySelectorAll<HTMLElement>('.instrument')];
    for (const row of rows) row.hidden = !row.dataset.search?.includes(wanted);
    family.hidden = rows.every((row) => row.hidden);
  }
  find('#no-match').hidden = families.some((family) => !family.hidden);
});
