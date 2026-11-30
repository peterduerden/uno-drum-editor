// Pattern replies a real UNO Drum (firmware 1.0.3) sent, as hex: 00 37 03 ii for the length and swing (ii = 00) and for each
// instrument with steps. Pattern 98 and 3 from this editor's monitor (2026-11-15; the same bytes as in IK's editor's USB captures
// of 2026-11-11 and 2026-11-12, apart from the swing of pattern 98, then 52); pattern 5 has all 12 instruments, Level, Tune and Decay
// automation on the 3 Cowbell steps and automation of all 8 parameters on the 4 Kick 1 steps, Snap on
// Kick 2 and the Snare, and LPF on the Snare (2026-11-16, 00:55). Patterns 57 and 37: later hits (see below). Used by test/protocol.test.js and, as the unit's patterns, by test/mock-midi.js.
const H = 'F0 00 21 1A 02 02 00 37 03 ';
module.exports = {
  98: [
    '00 1F 08 10 32',
    '03 1F 08 10 48 24 02 00 00 00 7F 50 7F 50 50 00 00 00',
    '07 1F 08 0D 11 22 00 00 7F 7F 7F 7F 00 00 00 00 00 00 00',
    '08 1F 08 0E 00 41 00 00 7F 7F 00 00 00 00',
    '09 1F 08 10 10 20 02 00 00 00 7F 7F 50 00 00 00 00 00',
    '0A 1F 08 0F 55 2A 01 00 00 00 7F 7F 7F 7F 7F 7F 7F 7F 00 00 00',
    '0B 1F 08 10 00 00 02 00 00 00 7F 00 00 00',
  ],
  3: [
    '00 3E 0C 40 32',
    '02 3E 0C 40 00 40 00 00 0A 00 08 00 04 01 00 00 00 00 00 00 00 00 00 00 7F 7F 7F 7F 7F 7F 00 00 00',
    '03 3E 0C 3E 00 10 00 40 00 00 02 00 28 00 00 00 00 00 00 00 00 00 7F 7F 7F 7F 7F 00 00 00',
    '08 3E 0C 3F 11 22 44 08 11 22 44 08 51 00 00 00 00 00 00 00 00 00 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 7F 00 00 00 00',
    '09 3E 0C 3F 08 00 21 10 04 01 10 44 42 00 00 00 00 00 00 00 00 00 7F 7F 7F 58 7F 7F 7F 7F 5F 5F 7F 00 00 00 00 00',
    '0A 3E 0C 40 22 04 0A 05 20 54 20 11 3B 01 00 00 00 00 00 00 00 00 00 00 7F 5B 7F 57 7F 5B 7F 7F 57 7F 56 7F 7F 55 55 62 7F 7F 7F 7F 00 00 00',
    '0B 3E 0C 3F 44 08 11 22 44 08 11 22 44 00 00 00 00 00 00 00 00 00 7F 62 7F 63 7F 63 7F 66 7F 64 7F 66 7F 7F 7F 7F 00 00 00',
    '0C 3E 0C 3D 10 20 40 00 01 02 04 08 10 00 00 00 00 00 00 00 00 00 7F 7F 7F 7F 7F 7F 7F 7F 00 00 00',
  ],
  5: [
    '00 3F 7E 10 46',
    '01 3F 7E 0F 00 00 01 00 00 00 7F 00 00 00',
    '02 3F 7E 0B 00 08 00 00 7F 00 00 00',
    '03 3F 7E 10 20 45 02 00 00 00 5D 6B 7F 6C 7F 00 00 00',
    '04 3F 7E 0F 00 12 01 00 00 00 7F 7F 7F 0F 00 12 01 00 00 00 5E 6F 7F 0F 00 12 01 00 00 00 06 11 14 0F 00 12 01 00 00 00 7F 45 1E',
    '05 3F 7E 0D 11 22 00 00 54 72 60 7F 00 00 00',
    '06 3F 7E 01 01 00 7F 00 00 00',
    '07 3F 7E 09 49 02 00 00 7F 7F 7F 7F 09 49 02 00 00 7F 70 7F 6F 09 49 02 00 00 7F 4D 6D 5B 09 49 02 00 00 7F 34 7F 40 09 49 02 00 00 00 11 24 3D 09 49 02 00 00 44 50 5D 34 09 49 02 00 00 7F 56 38 1D 09 49 02 00 00 45 2E 24 46',
    '08 3F 7E 09 01 02 00 00 7F 7F 00 00 00 09 01 02 00 00 1D 7F',
    '09 3F 7E 0D 10 20 00 00 7F 7F 00 00 00 0D 10 20 00 00 68 52 0D 10 20 00 00 00 7F',
    '0A 3F 7E 0D 13 22 00 00 7F 7F 7F 7F 7F 00 00 00',
    '0B 3F 7E 0F 44 08 01 00 00 00 7F 7F 7F 7F 00 00 00',
    '0C 3F 7E 0D 10 20 00 00 7F 7F 00 00 00',
  ],
  // later hits (the second bitfield): pattern 57 as the unit has it (not made by the user; Closed HH and Cowbell with rolls) and
  // pattern 37 with a Roll type 3 4 roll recorded on the Snare (2026-11-23, this editor's monitor; playback logs in protocol.js)
  57: [
    '00 0B 1E 20 32',
    '01 0B 1E 1E 00 00 00 00 02 00 00 00 00 00 7F 00 00 00',
    '02 0B 1E 18 20 00 01 04 00 00 00 00 7F 7F 7F 00 00 00',
    '03 0B 1E 13 04 10 10 00 00 00 7F 7F 7F 00 00 00',
    '04 0B 1E 1E 00 60 00 78 03 00 60 00 38 00 05 05 05 05 05 7F 7F 7F 7F 7F 7F 7F 7F 00 00 00',
    '07 0B 1E 15 00 00 40 00 00 00 7F 00 00 00 00 00 00 00',
    '08 0B 1E 01 01 00 7F 00 00 00 00',
    '0A 0B 1E 14 00 06 30 00 06 30 05 05 05 05 7F 7F 7F 7F 00 00 00',
  ],
  37: [
    '00 04 00 10 46',
    '09 04 00 0E 11 22 00 4C 03 07 03 7F 7F 7F 7F 7F 7F 7F 00 00 00 00 00',
  ],
  // pattern 21 (this editor's monitor, 2026-11-24): Cowbell Tune automation on steps 1, 2 and 11-16 with the second bitfield set
  // on the same steps, and no values for it: an automation block's second bitfield (see protocol.js)
  21: [
    '00 1F 36 10 32',
    '01 1F 36 05 14 00 7F 7F 00 05 10 00 2F 05 10 00 52',
    '02 1F 36 10 00 00 03 00 00 00 7F 7F 00 00 00',
    '04 1F 36 0D 10 20 00 00 7F 7F 00 10 03 78 03 03 78 03 36 31 01 01 01 2A 75 7C 00',
    '05 1F 36 0F 44 08 01 00 00 00 7F 7F 7F 7F 00 00 00',
    '07 1F 36 09 01 02 00 00 7F 7F 00 00 00 00 00 00 00',
    '08 1F 36 0D 11 22 00 00 7F 7F 7F 7F 0D 10 20 00 00 59 5A 0D 10 20 00 00 17 20 0D 10 20 00 00 11 10 00',
    '09 1F 36 0D 10 20 00 00 7F 7F 00 00 00 00 00',
    '0A 1F 36 10 67 2D 02 00 00 00 7C 6C 65 7B 6A 7F 68 72 70 7A 00 00 00',
    '0B 1F 36 0E 08 40 00 00 7F 7F 00 00 00',
  ],
  // pattern 60 (this editor's monitor, 2026-11-24): Kick 2 Tune automation on all 16 steps, second bitfield set on all of them
  60: [
    '00 1F 00 10 3C',
    '07 1F 00 0D 41 20 00 00 7F 7F 7F 00 00 00 00 00 00 00',
    '08 1F 00 01 01 00 7F 00 10 7F 7F 03 7F 7F 03 6C 68 65 62 63 60 53 4C 49 45 3E 7A 78 75 72 6F 00 00',
    '09 1F 00 0F 00 52 01 00 00 00 7F 53 7F 64 00 00 0E 00 40 00 00 24 00 00',
    '0A 1F 00 0D 11 22 00 00 7F 7F 7F 7F 00 00 00',
    '0B 1F 00 0F 00 00 01 00 00 00 7F 00 00 00',
  ],
};
for (const k of Object.keys(module.exports)) module.exports[k] = module.exports[k].map(s => (H + s + ' F7').split(' ').map(x => parseInt(x, 16)));
