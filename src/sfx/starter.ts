// A starter bank of common game sound effects in the `.sfx` format, exported as text so a host can
// parse it with `parseSfx(STARTER_SFX)` and replace or extend any sound it likes. Pure data; the
// same string is checked by tests/sfx.test.ts and documented in docs/sfx-format.md.
export const STARTER_SFX = `# Toneweft starter bank: common game sounds to copy, replace or extend.
# UI
sfx click
  tone triangle 1200>900 dur=0.04 vol=0.07 verb=0.1
  noise highpass 3000 dur=0.02 vol=0.03
  vary pitch=4
  limit voices=3 gap=0.02

sfx hover
  tone sine 1800>1600 dur=0.03 vol=0.04
  vary pitch=3
  limit voices=2 gap=0.02

sfx confirm
  notes triangle C5 E5 step=0.045 dur=0.12 vol=0.08 glide=1.02 verb=0.2
  limit voices=2 gap=0.02

sfx back
  notes triangle E5 C5 step=0.045 dur=0.12 vol=0.07 glide=0.98 verb=0.15
  limit voices=2 gap=0.02

sfx error
  tone square 180>140 dur=0.22 vol=0.09 verb=0.1
  tone square 190>150 dur=0.22 vol=0.07
  limit voices=1 gap=0.05

# Combat
sfx hit
  noise bandpass 900>450 dur=0.09 vol=0.16 q=1.2
  tone triangle 180>80 dur=0.09 vol=0.16 verb=0.2
  vary pitch=6 vol=10
  limit voices=4 gap=0.03

sfx crit
  noise bandpass 1400>520 dur=0.15 vol=0.22
  tone square 240>80 dur=0.16 vol=0.2 verb=0.25
  tone triangle 115>55 dur=0.2 vol=0.16 verb=0.25
  vary pitch=5 vol=8
  limit voices=4 gap=0.03

sfx block
  noise highpass 2200 dur=0.08 vol=0.12 q=0.8
  tone triangle 320>200 dur=0.08 vol=0.12
  vary pitch=5
  limit voices=3 gap=0.025

sfx heal
  notes sine C5 E5 G5 step=0.06 dur=0.35 vol=0.08 glide=1.15 verb=0.25
  limit voices=2 gap=0.02

sfx powerup
  notes triangle C5 E5 G5 C6 step=0.05 dur=0.15 vol=0.07 glide=1.04 verb=0.2
  limit voices=1 gap=0.05

sfx ult
  noise bandpass 500>2000 dur=0.35 vol=0.14 q=0.7
  notes sawtooth C4 G4 C5 G5 step=0.06 dur=0.3 vol=0.07 glide=1.02 verb=0.3
  tone sine 60>120 dur=0.34 vol=0.14
  limit voices=1 gap=0.05

# Rewards
sfx coin
  notes square B5 E6 step=0.055 dur=0.07 vol=0.06 verb=0.15
  tone triangle 1320 dur=0.2 vol=0.03 at=0.055 verb=0.2
  limit voices=3 gap=0.02

sfx pickup
  notes triangle E5 A5 step=0.05 dur=0.12 vol=0.07 verb=0.15
  limit voices=3 gap=0.02

# Movement and world
sfx jump
  tone triangle 200>520 dur=0.16 vol=0.09 attack=0.005 verb=0.1
  noise bandpass 700>1800 dur=0.12 vol=0.03
  vary pitch=5
  limit voices=2 gap=0.03

sfx land
  noise lowpass 600>180 dur=0.1 vol=0.14 q=0.9
  tone sine 90>48 dur=0.12 vol=0.12
  vary vol=10
  limit voices=2 gap=0.04

sfx explode
  noise lowpass 900>120 dur=0.7 vol=0.28 q=0.7 verb=0.3
  tone sine 70>32 dur=0.5 vol=0.18
  noise bandpass 2500 dur=0.12 vol=0.08
  vary pitch=4 vol=8
  limit voices=2 gap=0.05

sfx laser
  tone sawtooth 1800>420 dur=0.14 vol=0.11 attack=0 verb=0.15
  tone square 900>210 dur=0.12 vol=0.05
  vary pitch=4
  limit voices=3 gap=0.03

sfx boss
  tone sawtooth 70>56 dur=1.2 vol=0.2 verb=0.3
  tone triangle 140>126 dur=1.0 vol=0.1 at=0.1 verb=0.3
  noise lowpass 300>150 dur=1.0 vol=0.14
  limit voices=1 gap=0.1

# Endings
sfx victory
  notes triangle C5 E5 G5 C6 step=0.11 dur=0.45 vol=0.09 glide=1.02 verb=0.35
  notes sine C6 E6 G6 C7 step=0.11 dur=0.3 vol=0.04 at=0.44 verb=0.35
  limit voices=1 gap=0.1

sfx defeat
  notes triangle G4 E4 C4 step=0.16 dur=0.5 vol=0.09 glide=0.98 verb=0.3
  tone sine 65 dur=0.9 vol=0.08 verb=0.2
  limit voices=1 gap=0.1
`;
