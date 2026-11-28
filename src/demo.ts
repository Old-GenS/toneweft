import { Engine, STYLES, STYLE_DEFS, parseSong } from './index';
import type { StyleId } from './music/roles';
import songText from '../examples/demo.song?raw';

const parsed = parseSong(songText);
if (!parsed.ok) throw new Error(parsed.errors.join('; '));

const ctx = new AudioContext();
const engine = new Engine(ctx);
engine.load(parsed.song);

const play = document.querySelector<HTMLButtonElement>('#play')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const stop = document.querySelector<HTMLButtonElement>('#stop')!;
const style = document.querySelector<HTMLSelectElement>('#style')!;
const volume = document.querySelector<HTMLInputElement>('#volume')!;
const loop = document.querySelector<HTMLInputElement>('#loop')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;

for (const id of STYLES) {
  const option = document.createElement('option');
  option.value = id;
  option.textContent = STYLE_DEFS[id].name;
  style.append(option);
}
style.value = parsed.song.meta.style;

engine.onEnded = () => {
  if (!loop.checked) {
    status.textContent = 'Ended.';
    return;
  }
  engine.seek(0);
  engine.play();
};

play.addEventListener('click', () => {
  engine.play();
  status.textContent = `${parsed.song.meta.title} — ${STYLE_DEFS[engine.style].name}`;
});
pause.addEventListener('click', () => {
  engine.pause();
  status.textContent = `Paused at ${engine.position.toFixed(1)}s.`;
});
stop.addEventListener('click', () => {
  engine.pause();
  engine.seek(0);
  status.textContent = 'Stopped.';
});
style.addEventListener('change', () => {
  engine.setStyle(style.value as StyleId);
  status.textContent = `${parsed.song.meta.title} — ${STYLE_DEFS[engine.style].name}`;
});
volume.addEventListener('input', () => {
  engine.setVolume(Number(volume.value));
});
