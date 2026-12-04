// The audition phrase for each instrument family, ported from Drumline Radio's
// src/ui/audition.ts (MIT, same author). tools/browser/patch-levels.mjs plays these through the
// balance check; keep them the same phrases the instrument page auditions, so the table describes
// the sound a composer hears when choosing a patch.
//
// Each phrase is two bars in the role's range. The measuring tool plays it twice (four bars) in the
// patch's slot, then rests, so a ringing patch dies away before the next slot.

/** Family -> the role it plays in a song, and its two-bar audition phrase. */
export const PHRASES = {
  leads: {
    role: 'lead',
    bars: '| v=96 C5/8 D5/8 E5/8 G5/8 A5/4 G5/8 E5/8 | D5/4. E5/8 C5/2 |',
  },
  keys: {
    role: 'chords',
    bars: '| v=92 C4/8 E4/8 G4/8 C5/8 v=70 E5/8 C5/8 G4/8 E4/8 | v=100 [C4 E4 G4]/2 [F4 A4 C5]/2 |',
  },
  pads: { role: 'pad', bars: '| v=90 [C4 E4 G4]/1 | [A3 C4 E4]/1 |' },
  basses: { role: 'bass', bars: '| v=100 C2/4. C2/8 G2/4 C3/4 | F2/4. F2/8 G2/2 |' },
  kits: {
    role: 'drums',
    bars: '| v=100 [k h]/8 h/8 [s h]/8 h/8 [k h]/8 [k h]/8 [s h]/8 oh/8 | [k cr]/4 tm/8 tm/8 tl/8 tl/8 s/4 |',
  },
};
