// Three EmberSwarm sounds beside new versions made with `hold` and `lowpass`, played the way the game plays
// them. A trial: this folder goes once the owner has decided.
import '@fontsource-variable/instrument-sans/standard.css';
import '../page.css';
import './ember.css';
import { GameAudio } from '../../src/game/index';
import newText from './new.sfx?raw';
import newUrl from './new.sfx?url';
import nowUrl from './now.sfx?url';

const TITLES: Record<string, string> = {
  boss: 'The boss arrives',
  toll: 'The bell: a warning, or a shrine is charged',
  chest: 'A chest opens',
};

let context: AudioContext | null = null;
const createContext = (): AudioContext => (context ??= new AudioContext());
// The game's own settings.
const player = (sfx: string): GameAudio => new GameAudio({ sfx, reverbSeconds: 1.6, createContext });
const players = { now: player(nowUrl), new: player(newUrl) };
// Made ready before the first tap, or that one would play a plain stand-in without its echo.
window.setTimeout(() => Object.values(players).forEach((audio) => void audio.init()), 100);

const pairs = Object.entries(TITLES).map(([name, title]) => {
  const pair = document.createElement('div');
  pair.className = 'pair';
  const heading = document.createElement('h3');
  heading.textContent = title;
  const choices = document.createElement('div');
  choices.className = 'choices';
  for (const [which, audio] of Object.entries(players)) {
    const button = document.createElement('button');
    button.type = 'button';
    if (which === 'new') button.className = which;
    button.dataset.sound = `${name} ${which}`;
    button.textContent = which === 'now' ? 'Now' : 'New';
    button.setAttribute('aria-label', `${title}: ${which}`);
    button.addEventListener('click', () => void audio.init().then(() => audio.sfx(name)));
    choices.append(button);
  }
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'How the new one is written';
  const code = document.createElement('pre');
  code.textContent = newText.split('\n\n').find((block) => block.startsWith(`sfx ${name}\n`)) ?? '';
  details.append(summary, code);
  pair.append(heading, choices, details);
  return pair;
});
document.querySelector('#pairs')?.append(...pairs);
