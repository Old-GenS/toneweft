// Draws a song as cloth: every part is a coloured thread, higher notes higher up, drums along the bottom
// edge, and a faint warp thread at every bar line.
import type { Song } from '../src/index';
import { buildTimeline, tickToSeconds } from '../src/index';

/** Thread colours, picked to show on every dye in page.css. */
const THREADS = ['#ffffff', '#ffd84d', '#8ff0c8', '#ff9f8a', '#a9d0ff', '#ffb8e6'];
const DRUM_EDGE = 0.18;

function drawLayer(canvas: HTMLCanvasElement, song: Song, layer: string): void {
  const { width, height } = canvas.getBoundingClientRect();
  const context = canvas.getContext('2d');
  if (!context || width === 0) return;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  const { notes, duration } = buildTimeline(song);
  const pitched = notes.filter((note) => song.tracks[note.track].role !== 'drums').flatMap((note) => note.pitches);
  const low = Math.min(...pitched);
  const span = Math.max(12, Math.max(...pitched) - low);
  const thread = Math.max(1.5, Math.min(7, (height * (1 - DRUM_EDGE)) / span * 0.72));
  const cloth = height * (1 - DRUM_EDGE) - thread * 2;
  if (layer === 'base') {
    context.fillStyle = '#ffffff';
    context.globalAlpha = 0.13;
    for (const bar of song.bars) context.fillRect((tickToSeconds(song, bar.startTick) / duration) * width, 0, 1, height);
  }
  for (const note of notes) {
    const track = song.tracks[note.track];
    if (track.layer !== layer) continue;
    context.fillStyle = THREADS[note.track % THREADS.length];
    context.globalAlpha = 0.5 + 0.5 * (note.velocity / 127);
    const x = (note.start / duration) * width;
    const long = Math.max(1.5, (note.duration / duration) * width - 1);
    for (const pitch of note.pitches) {
      if (track.role === 'drums') {
        context.fillRect(x, height * (1 - DRUM_EDGE) + ((pitch % 5) / 5) * height * DRUM_EDGE, Math.min(long, thread), thread * 0.8);
      } else {
        context.fillRect(x, thread / 2 + (1 - (pitch - low) / span) * cloth, long, thread);
      }
    }
  }
}

export interface Cloth {
  element: HTMLElement;
  /** How much of the cloth is woven, 0 to 1. The rest shows as a faint pattern. */
  weave(share: number): void;
  setLayer(layer: string, on: boolean): void;
  remove(): void;
}

/** A song's cloth, redrawn whenever its size changes. `whole` shows all of it woven. */
export function makeCloth(song: Song, whole: boolean): Cloth {
  const element = document.createElement('div');
  element.className = 'cloth';
  element.setAttribute('aria-hidden', 'true');
  const layers = [...new Set(song.tracks.map((track) => track.layer))];
  const sheet = (className: string): HTMLElement => {
    const holder = document.createElement('div');
    holder.className = className;
    for (const layer of layers) {
      const canvas = document.createElement('canvas');
      canvas.dataset.layer = layer;
      canvas.classList.toggle('off', layer !== 'base');
      holder.append(canvas);
    }
    element.append(holder);
    return holder;
  };
  if (!whole) sheet('pattern');
  const woven = sheet('woven');
  const canvases = [...element.querySelectorAll('canvas')];
  const watcher = new ResizeObserver(() => {
    for (const canvas of canvases) drawLayer(canvas, song, canvas.dataset.layer ?? 'base');
  });
  watcher.observe(element);
  return {
    element,
    weave: (share) => { woven.style.setProperty('--woven', `${100 * share}%`); },
    setLayer: (layer, on) => {
      for (const canvas of canvases) if (canvas.dataset.layer === layer) canvas.classList.toggle('off', !on);
    },
    remove: () => {
      watcher.disconnect();
      element.remove();
    },
  };
}
