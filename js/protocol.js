/*
 * UNO Drum MIDI protocol, as documented in IK Multimedia's "UNO Drum User Manual" (MIDI Implementation Chart v1.0.1,
 * manual pages 36-42). Everything in here comes from that chart, except the section "reading kits" near
 * the end (read-only requests that are not in the manual but that IK's own editor makes; their source is given there) and what a real unit was seen
 * doing where the chart is silent or wrong (`encoding: 'unit'` or `'acted'`, `chartDiffers`, `pcmSeen`, `notSent`; see "parameters").
 * Where neither the chart nor the unit has said how a value is encoded the entry is marked `encoding: 'unconfirmed'` and
 * the UI shows a "?".
 *
 * Works in the browser (window.UnoProtocol) and in Node (require('./protocol.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnoProtocol = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_CHANNEL = 10; // "The default MIDI IN and OUT channel is the 10." (manual 7.6)
  const SYSEX_HEADER = [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02];

  // ---------------------------------------------------------------- parameters
  // kind: 'range' (CC min-max used as is), 'select' (n positions), 'switch' (on/off)
  // encoding: absent = as documented in the chart (a plain number); 'unit' = the chart does not say how the values are
  //   encoded, but a real unit was seen sending them (the note says what it sent); 'acted' = the unit does not send it, but
  //   a real unit acted on the values the editor sent (`actedOn` says what was seen); 'unconfirmed' = none of these (the UI shows "?").
  // values: for a select whose encoding is known, the CC value of each option (otherwise a placeholder is used, see below).
  // chartDiffers: the unit was seen doing something other than the chart says for this CC; the text says what.
  // pcmSeen: on an analog element, what the unit was seen sending for this control while a PCM sound is selected.
  // notSent: the unit did not send this CC when the control was used on the unit itself.
  const range = (id, label, cc, extra) => Object.assign({ id, label, cc, kind: 'range', min: 0, max: 127 }, extra);
  const select = (id, label, cc, options, extra) => Object.assign({ id, label, cc, kind: 'select', options, encoding: 'unconfirmed' }, extra);
  const swtch = (id, label, cc, extra) => Object.assign({ id, label, cc, kind: 'switch', encoding: 'unconfirmed' }, extra);

  const nOptions = (n, prefix) => Array.from({ length: n }, (_, i) => prefix + (i + 1));
  const upTo = (n, step) => Array.from({ length: n }, (_, i) => i * (step || 1));
  // What the user saw their unit send (firmware 1.0.3), turning each control on the unit with the MIDI monitor and the
  // "What the unit has sent" table open, on 2026-11-10 (Output level: also on 2026-11-09).
  const SEEN = 'seen on a UNO Drum, firmware 1.0.3, 2026-11-10';
  const NOT_SENT = 'the unit did not send this CC when the control was used on the unit (' + SEEN + ')';
  const PCM_SEEN = 'with a PCM sound the unit sends 0 to 127 (' + SEEN + ')';
  const pcm = { pcmSeen: PCM_SEEN }; // Tune and Decay of the analog elements: the unit sends them with a PCM sound too, on the same CC

  // Hardware layout order (top row, then bottom row), the same as the pad layout of the unit.
  // `sound` = CC that selects the element's sound (values 1-5; on the six analog elements, 1 = the analog generator).
  const ELEMENTS = [
    { id: 'tom1', name: 'Tom 1', analog: false, note: 41, sound: 87, params: [range('level', 'Level', 48), range('tune', 'Tune', 49), range('decay', 'Decay', 50)] },
    { id: 'tom2', name: 'Tom 2', analog: false, note: 43, sound: 88, params: [range('level', 'Level', 51), range('tune', 'Tune', 52), range('decay', 'Decay', 53)] },
    { id: 'rim', name: 'Rim', analog: false, note: 37, sound: 86, params: [range('level', 'Level', 45), range('tune', 'Tune', 46), range('decay', 'Decay', 47)] },
    { id: 'cowbell', name: 'Cowbell', analog: false, note: 56, sound: 89, params: [range('level', 'Level', 54), range('tune', 'Tune', 55), range('decay', 'Decay', 56)] },
    { id: 'ride', name: 'Ride', analog: false, note: 51, sound: 90, params: [range('level', 'Level', 57), range('tune', 'Tune', 58), range('decay', 'Decay', 59)] },
    // The chart calls the CC 91 sound "Crash Sound"; the element it belongs to is the Cymbal (the 12th element).
    { id: 'cymbal', name: 'Cymbal', analog: false, note: 49, sound: 91, params: [range('level', 'Level', 60), range('tune', 'Tune', 61), range('decay', 'Decay', 62)] },
    {
      id: 'kick1', name: 'Kick 1', analog: true, note: 36, sound: 80,
      params: [range('level', 'Level', 20), range('tune', 'Tune', 21, pcm), range('snap', 'Snap', 22), range('decay', 'Decay', 23, pcm),
        range('fmTune', 'FM Tune', 24), range('fmAmount', 'FM Amount', 25), range('sweep', 'Sweep Time', 26)],
    },
    { id: 'kick2', name: 'Kick 2', analog: true, note: 35, sound: 81, params: [range('level', 'Level', 27), range('tune', 'Tune', 28, pcm), range('snap', 'Snap', 29), range('decay', 'Decay', 30, pcm)] },
    {
      id: 'snare', name: 'Snare', analog: true, note: 38, extraNotes: [40], sound: 82,
      params: [range('level', 'Level', 31), range('tune', 'Tune', 32, pcm), range('snap', 'Snap', 33), range('decay', 'Decay', 34, pcm), range('lpf', 'LPF', 35)],
    },
    {
      id: 'chh', name: 'Closed HH', analog: true, note: 42, sound: 84,
      params: [range('level', 'Level', 39), select('tune', 'Tune', 40, nOptions(4, ''), hhTune()), range('decay', 'Decay', 41, pcm)],
    },
    {
      id: 'ohh', name: 'Open HH', analog: true, note: 46, sound: 85,
      params: [range('level', 'Level', 42), select('tune', 'Tune', 43, nOptions(4, ''), hhTune()), range('decay', 'Decay', 44, pcm)],
    },
    {
      // The chart lists CC 37 as Clap Level and has no Clap Tune. The unit sends Clap Level on CC 36, and CC 37 for the Tune
      // knob, which a clap has only while a PCM sound is selected (the analog clap has Level and Decay).
      id: 'clap', name: 'Clap', analog: true, note: 39, sound: 83,
      params: [
        range('level', 'Level', 36, {
          chartDiffers: 'the chart lists Clap Level as CC 37; the unit sends it on CC 36, with every sound, and changes the clap\'s volume when the editor sends it (' + SEEN + ')',
          pcmSeen: 'with a PCM sound the unit sends CC 36 too (' + SEEN + ')',
        }),
        select('decay', 'Decay', 38, nOptions(8, '').map((_, i) => String(i)), {
          values: upTo(8, 16), encoding: 'unit',
          note: 'chart: "8 selections"; with the analog sound the unit sends 0, 16, 32 ... 112 and shows them as 0 to 7 (' + SEEN + ')',
          stepBelowSeen: 'a Decay of 0-15 set with a PCM sound is step 0 once the analog sound is chosen, 16-31 step 1, 32-47 step 2, and so on (' + SEEN + ')',
          pcmSeen: PCM_SEEN,
        }),
      ],
      pcmOnly: [range('tune', 'Tune', 37, {
        chartDiffers: 'the chart calls CC 37 "Clap Level"; the unit uses it for the Tune of a PCM clap sound: it sends 0 to 127 when that knob is turned with a PCM sound (with the analog sound the knob does nothing), and changes the pitch when the editor sends it (' + SEEN + '); during a stutter of type 7 (Tune UP) the unit sent it, 0 to 127, with the analog sound too, and the analog clap\'s pitch did not change',
      })],
    },
  ];
  function hhTune() {
    return {
      values: upTo(4, 32), encoding: 'unit',
      note: 'chart: "4 selections"; with the analog sound the unit shows 1 to 4 and sends 0, 32, 64 and 96 (' + SEEN + '); it takes any value, though: a Tune stutter (type 7 or 8) sends it every value from 0 to 127 with the analog sound, and the pitch goes through the 4 steps',
      stepBelowSeen: 'during a Tune stutter, which sends every value from 0 to 127, the pitch went through the 4 steps in bands of 32: 0-31 step 1, 32-63 step 2, 64-95 step 3, 96-127 step 4 (' + SEEN + ', as far as could be heard; the stutter moves in steps of 8, so the exact edges were not measured)',
      pcmSeen: PCM_SEEN,
    };
  }

  // Controls that are not tied to one element.
  const GLOBAL = [
    range('output', 'Output level', 7, { group: 'master', max: 100, encoding: 'unit', note: 'chart: Channel Volume (MSB) = "Output Level"; the unit\'s VOLUME knob, the master volume; it sends 0 to 100 (' + SEEN + ', and 2026-11-09). It cannot be read from the unit: it is not in the kit, and none of setup parameters 00-7F (22 00 pp) changed between VOLUME at 0 and at 100 (checked on a unit, 2026-11-19). So it is not known until VOLUME is turned on the unit (which sends CC 7) or it is set here' }),
    range('comp', 'Compressor', 17, { group: 'master', note: 'chart: General Purpose Controller 2 = "Compressor Amount"; stored in a kit' }),
    range('drive', 'Drive', 18, { group: 'master', note: 'chart: General Purpose Controller 3 = "Drive Amount"; stored in a kit' }),
    range('swing', 'Swing', 9, { group: 'sequencer', min: 50, max: 70, encoding: 'unit', note: 'chart: "Swing Amount"; the unit sends 50 to 70, the swing it shows (' + SEEN + ')' }),
    select('division', 'Division', 12, ['3 4 (8th triplet)', '6 8 (16th triplet)', '16 (16th)', '32 (32nd)'], {
      group: 'sequencer', values: upTo(4), encoding: 'unit',
      note: 'chart: "Sequencer Division"; the unit sends 0 to 3 for what its display shows as 3 4, 6 8, 16 and 32 (' + SEEN + '); in brackets the manual\'s names, which it lists in the same order',
    }),
    range('length', 'Pattern length', 13, {
      group: 'sequencer', min: 0, max: 63, displayOffset: 1, encoding: 'unit',
      note: 'chart: "Pattern Length (max 64)"; the unit sends 0 to 63 for the lengths 1 to 64 steps it shows (' + SEEN + '); the knob shows the length, as the unit does',
    }),
    select('stutterType', 'Stutter type', 70,
      ['1: Loop 8', '2: Loop 4', '3: Loop triplets 1', '4: Loop triplets 2', '5: Fill style 1', '6: Fill style 2', '7: Tune UP', '8: Tune DOWN', '9: Madness 1', '10: Madness 2'], {
        group: 'performance', values: upTo(10), encoding: 'unit',
        note: 'chart: "Stutter Type (10 selections)"; the unit sends 0 to 9 for the types it shows as 1 to 10 (' + SEEN + '); in brackets what each type is (found on the unit by the user, 2026-11-10)',
      }),
    range('stutterAmount', 'Stutter amount', 71, {
      group: 'performance', min: 1, max: 100, encoding: 'unit',
      // min/max above are the outer limits; the range at any moment depends on the stutter type (CC 70 values 0-9 = types 1-10)
      // means: what the amount does with those types (found on the unit by the user, 2026-11-10)
      rangeBy: { cc: 70, ranges: [
        { when: upTo(8), min: 1, max: 12, label: 'stutter types 1 to 8', means: 'how many sounds the stutter applies to: 1 is Kick 1, 2 is Kick 1 and Kick 2, 3 is Kick 1, Kick 2 and Snare, and so on up to 12, all 12 sounds' },
        { when: [8, 9], min: 50, max: 100, label: 'stutter types 9 and 10', means: 'the percentage of the steps, 50 to 100, that get a random velocity, decay and tune, independently of the loop' },
      ] },
      note: 'the unit sends 1 to 12 with stutter types 1 to 8 and 50 to 100 with types 9 and 10, the amount it shows (' + SEEN + '); with types 1 to 8 it is how many sounds the stutter applies to (1 is Kick 1, 2 is Kick 1 and Kick 2, 3 is Kick 1, Kick 2 and Snare, and so on up to 12, all 12 sounds), with types 9 and 10 the percentage of the steps that get a random velocity, decay and tune, independently of the loop (found on the unit by the user, 2026-11-10); the knob\'s range follows the stutter type, and is 1 to 12 while the type is not known',
    }),
    swtch('stutterOn', 'Stutter', 72, {
      group: 'performance', momentary: true, notSent: true, encoding: 'acted',
      actedOn: '127 from the editor turned the stutter on and 0 turned it off (' + SEEN + '). While a stutter runs the unit sends the Tune values it changes. With type 7 (Tune UP) and amount 12 the Tune knobs of all 12 elements in the editor climbed from 0 to 127 over 8 pattern steps, and so twice in a 16-step pattern. With type 8 (Tune DOWN) the unit sent the Tune CC of all 12 elements (21, 28, 32, 37, 40, 43, 46, 49, 52, 55, 58, 61), all with the same value, about every 60 ms (twice per pattern step), going down in steps of 8 (25, 16, 8, 0 in the log), which covers 0 to 127 in 8 pattern steps. Both include CC 37, 40 and 43 while the Clap and hi-hats had their analog sound. After the 0, within 10 ms, it sent each element a value of its own (Tom 1 127, Tom 2 127, Rim 39, Cowbell 64, Ride 119, Cymbal 64, Kick 1 50, Kick 2 56, Snare 82, Closed HH 96, Open HH 64, Clap 127): apparently the kit\'s values put back as the stutter ended (Tom 1 Tune got 127 at the end of an earlier stutter too). The editor follows all of these, so its Tune knobs move during a stutter and end on those values. Whether a value other than 127 also counts as on is not checked',
      note: 'chart: "Stutter ON/OFF"; the stutter button on the unit is momentary; ' + NOT_SENT + ', but it acts on it: 127 starts the stutter and 0 ends it; while a stutter that changes the Tune runs, the unit sends the changing Tune of every sound it applies to (so the Tune knobs move), and their own values again when it ends',
    }),
    select('rollType', 'Roll type', 73, ['8', '3/4', '16', '32', 'F1', 'F2', 'F3', 'F4'], {
      group: 'performance', values: upTo(8), encoding: 'unit',
      note: 'chart: "Roll Type"; the unit sends 0 to 7 for what its display shows as 8, 3 4, 16, 32, F1, F2, F3 and F4 while ROLL is held and DATA turned (' + SEEN + '); in brackets the manual\'s names: 4 roll types, then 4 fills',
    }),
    swtch('rollOn', 'Roll', 74, {
      group: 'performance', momentary: true, notSent: true, encoding: 'acted',
      actedOn: 'when the editor sent 127 the unit played the Cymbal (note 49) about every 120 ms until the editor sent 0 (' + SEEN + '); why the Cymbal, and whether a value other than 127 also counts as on, is not checked',
      note: 'chart: "Roll ON/OFF"; ' + NOT_SENT + ', but it acts on it: 127 starts a roll and 0 ends it',
    }),
    swtch('padDoubleVelocity', 'Pad double velocity', 75, { group: 'pads', notSent: true, encoding: 'acted',
      actedOn: 'CC 75 = 127 from the editor switched it on and 0 switched it off: the unit then answered 22 00 0E with 01 and 00 (the user\'s monitor, 2026-11-15). The unit stores it as setup parameter 0E (00 / 01) and reports a change made on it with 27 00 0E vv, not with CC 75. Whether a value other than 127 also counts as on is not checked',
      note: 'chart: "Pad Double Velocity ON/OFF"; when on, the upper half of each pad sends velocity 127 and the lower half 80 (seen on a real unit; the manual says 100); off is the default and a tap anywhere sends 127; ' + NOT_SENT }),
    select('metronome', 'Metronome', 76, ['OFF', 'ON', 'PLY'], { group: 'pads', notSent: true, note: 'chart: "Metronome ON/OFF/PLAY"; ' + NOT_SENT }),
    range('padNoteLength', 'Pad note length', 77, { group: 'pads', encoding: 'acted', notSent: true,
      actedOn: 'with a pattern playing, CC 77 = 1, 32, 64, 96 and 127 from the editor made the unit send each Note Off about 1, 32, 64, 99 and 125 ms after its Note On (120 BPM), and 64 gave the same at 60 BPM: a fixed time, about 1 ms per step; 0 holds each note until that note plays again (the user\'s monitor, 2026-11-15)',
      note: 'chart: "Pad Note Length"; ' + NOT_SENT }),
  ];

  // Controls of the unit that send no MIDI at all, so the editor cannot show or set them.
  const UNIT_ONLY = [
    { label: 'Humanize', note: 'goes 0 to 127 on the unit but sends no CC (' + SEEN + '); the chart does not list it' },
    { label: 'PAGE (>)', note: 'on a pattern longer than 16 steps, shows steps 17 to 32, 33 to 48 and 49 to 64 on pages 2 to 4 of the 16 step buttons; it sends no MIDI (' + SEEN + '); the chart does not list it' },
  ];

  /**
   * Note On velocities of the two halves of a pad. With "Pad double velocity" off a tap anywhere on a pad sends 127 (the
   * manual says this is the default). With it on, a pad is split by a thin line: the upper half sends `high`, the lower half `low`.
   * `low` comes from a real unit (firmware 1.0.3, log of 2026-11-09): the Snare pad sent `99 26 50` (Note On 38, velocity 80)
   * for a tap on its lower half and `99 26 7F` (velocity 127) for the upper half. The manual (PAD VEL, and the PADS paragraph)
   * says the lower half is 100, so the manual and the unit disagree; the unit is what counts.
   */
  const PAD_VELOCITY = { high: 127, low: 80 };

  // Settings sent as SysEx (chart page 4). "Enter Setup Mode" must be sent before any of them. IK's own editor writes the same
  // settings (after its own `11 01 05` instead of Enter Setup Mode), except MIDI Soft Thru: see `manualCode` and `note`.
  // A real unit acknowledges both: 00 11 for Enter Setup Mode, 00 21 for the setting (2026-11-11). They are READ with 22 00 pp,
  // reply 00 22 00 pp vv (vv 00 = OFF, 01 = ON): not in the manual, but IK's own editor reads all four that way when it starts,
  // without Enter Setup Mode (USB captures of 2026-11-11; uno-drum-utils lists it too). The unit keeps them when it is switched off
  // (the user checked, 2026-11-14). The four ON/OFF ones are ON when the unit is shipped (manual). Sync mode has `options`: vv is the
  // index of the option.
  const SETTINGS = [
    { id: 'programChangeReceive', label: 'Program Change receive', code: 0x06, default: true },
    { id: 'programChangeSend', label: 'Program Change send', code: 0x08, default: true },
    {
      id: 'softThru', label: 'MIDI Soft Thru', code: 0x02, manualCode: 0x07, default: true,
      note: 'the manual\'s table says setting 07, but IK\'s own editor writes setting 02 for its MIDI SOFT THRU switch and reads 02 when it starts; on the unit they are separate settings: setting 07 to off, and later to on, did not change what IK\'s editor showed (firmware 1.0.3, 2026-11-11). The editor follows IK\'s editor. Whether either one switches the thru itself (MIDI IN socket to MIDI OUT) has not been checked',
    },
    { id: 'interfaceMode', label: 'MIDI Interface Mode', code: 0x0B, default: true },
    {
      id: 'syncMode', label: 'Sync mode', code: 0x0C, options: ['INTERNAL', 'USB', 'EXTERNAL'],
      note: 'not in the manual\'s SysEx list (on the unit: hold ALT, press the CYMBAL pad, turn the data encoder). IK\'s editor reads it as setup parameter 0C when it starts; the unit\'s display shows 1 INT, 2 USB and 3 EXT (the 2.5 mm TRS MIDI sockets) for 00, 01 and 02 (the user, 2026-11-11; it fits both USB captures)',
    },
    // The tempo, setup parameter 18, 30-299 BPM: a two-byte value hi * 128 + lo (7-bit bytes). IK's editor writes it (its tempo
    // display, dragged with the mouse) as 11 01 05 (acknowledged 00 11), then 21 20 18 hi lo (acknowledged 00 21), and the unit sends
    // nothing else back (USB capture, 2026-11-14: 532 writes from 159 to 66 to 239). The unit reports a knob turn with 27 20 18 hi lo.
    // Read with 22 00 18, reply 00 22 20 18 hi lo (as uno-drum-utils lists it; 22 00 03 gives its low 7 bits). Not stored in
    // patterns; after switching on the unit is at about 111 BPM, unless the Tempo knob lock was ON (the user, 2026-11-14).
    {
      id: 'tempo', label: 'Tempo', code: 0x18, range: [30, 299], unit: 'BPM', wide: true, setupMode: 0x05,
      keeps: 'The unit keeps it when switched off only while the Tempo knob lock is ON; otherwise it starts at about 111 BPM. Turning the unit\'s Tempo knob sets the tempo to where the knob is',
      note: 'not in the manual\'s SysEx list; IK\'s own editor writes it this way (after 11 01 05) when its tempo is dragged, and the unit reports a turn of its Tempo knob as 27 20 18 hi lo (BPM = hi × 128 + lo). Not stored in patterns',
    },
    // The Tempo knob lock, setup parameter 14 (on the unit: hold ALT and press TAP TEMPO; 01 = locked, the knob shows LCK and only
    // works while TAP TEMPO is held). The unit reports it with 27 00 14 vv (2026-11-14). Writing it with 21 00 14 vv is by analogy
    // with the other settings, not seen in IK's editor (the user's decision, 2026-11-14).
    {
      id: 'tempoLock', label: 'Tempo knob lock', code: 0x14,
      keeps: 'While it is ON the unit also keeps the tempo when switched off (the user checked, 2026-11-14)',
      note: 'not in the manual\'s SysEx list (on the unit: hold ALT and press TAP TEMPO; when locked the knob shows LCK and works only while TAP TEMPO is held). The unit reports it with 27 00 14 vv; writing it with 21 00 14 vv is not seen in IK\'s editor',
    },
    // Pad double velocity, setup parameter 0E (uno-drum-utils: "Pad Velocity, Off/On"). The unit reports a change made on it with
    // 27 00 0E vv, 01 = on (the user's monitor, 2026-11-15). Only READ as a setting (on Connect, and after the editor sends CC 75):
    // the editor writes it with CC 75, as the chart says (`cc`), and shows it with the switch above the pads, not on the MIDI panel.
    {
      id: 'padDoubleVelocity', label: 'Pad double velocity', code: 0x0E, cc: 75, panel: 'pads',
      note: 'read as setup parameter 0E (as uno-drum-utils lists it); the unit reports a change made on it with 27 00 0E vv; written with CC 75 (the chart)',
    },
    // The metronome, setup parameter 0D: 00 OFF, 01 ON (heard only while recording in real time), 02 PLY (also during playback), as
    // the manual has it (on the unit: hold ALT, press the CLAP pad, turn the data encoder). The unit reports a change made on it with
    // 27 00 0D vv (the user's monitor, 2026-11-15); the click itself is not sent as MIDI. Read with 22 00 0D (uno-drum-utils lists it).
    // Written with CC 76, as the chart says (the editor's Metronome values for it), then read back.
    {
      id: 'metronome', label: 'Metronome', code: 0x0D, cc: 76, options: ['OFF', 'ON', 'PLY'],
      note: 'not in the manual\'s SysEx list (on the unit: hold ALT, press the CLAP pad, turn the data encoder): OFF, ON (the click is heard only while recording in real time) or PLY (also during playback); the click is not sent as MIDI. The unit reports a change made on it with 27 00 0D vv; the editor reads it as setup parameter 0D (as uno-drum-utils lists it) and writes it with CC 76, as IK\'s chart says, then reads it back',
    },
    // Pad note length, setup parameter 0F (uno-drum-utils: "Pad Note Length (CC-77)", default 0A). It sets the gate of the notes the
    // unit SENDS while a pattern plays (its own sounds ignore Note Off; a pad played by hand sends Note Off when it is let go). Seen
    // (the user's monitor, 2026-11-15): CC 77 = 1, 32, 64, 96, 127 gave Note Off about 1, 32, 64, 99, 125 ms after Note On at 120 BPM,
    // and 64 gave 62-64 ms at 60 BPM too: a fixed time, about 1 ms per step, whatever the tempo. 0 holds the note: its Note Off comes
    // just before the next Note On of that note (and one right after Start); no Note Off was seen after Stop.
    {
      id: 'padNoteLength', label: 'Pad note length', code: 0x0F, cc: 77, range: [0, 127], unit: 'ms', zeroText: 'held until the next note',
      keeps: 'Whether the unit keeps it when switched off has not been checked',
      note: 'the gate of the notes the unit sends while a pattern plays: about 1 ms per step (64 = about 64 ms, the same at 60 and 120 BPM), and 0 = each note is held until that note plays again; pads played by hand send Note Off when let go. Read as setup parameter 0F (as uno-drum-utils lists it, default 0A = 10); written with CC 77, as IK\'s chart says, then read back',
    },
    // The sequencer's Division is global, not stored in a pattern (the user, 2026-11-16), and the pattern data has no Division.
    // uno-drum-utils lists setup parameter 13 as Division (default 02, = 16, as CC 12's values; confirmed on a unit, 2026-11-17). Read on Connect so the pattern
    // grid can place its beat lines; it is changed with CC 12 (the Division knob, Performance tab), not here: `panel` keeps it
    // off the Unit settings list.
    {
      id: 'division', label: 'Division', code: 0x13, cc: 12, panel: 'sequencer', keepControl: true, options: ['3 4', '6 8', '16', '32'],
      note: 'the sequencer\'s Division (3 4, 6 8, 16 or 32 steps: 3, 6, 4 or 8 steps a beat), global, not stored in a pattern (the user, 2026-11-16). Read as setup parameter 13, as uno-drum-utils lists it (default 02 = 16); confirmed on a unit (2026-11-17: DIVISION at 3 4 read as 00); the unit sends CC 12 when its DIVISION knob turns, and the editor changes it with CC 12',
    },
    // The performance effects' settings, global like the Division (the user, 2026-11-17): the unit sends CC 70, 71 and 73 only when
    // they are changed on it, so they are read on Connect as setup parameters 10, 11, 12 and 17 (10, 11 and 17 as uno-drum-utils lists
    // them; 12 it lists without a name). Checked on a unit (the user, 2026-11-17): 10 and 17 hold CC 70's and CC 73's values (type 10
    // read 09, type 1 read 00, Roll type F4 read 07); the unit keeps two stutter amounts, 11 for types 1 to 8 (1-12; amount 1 read 01)
    // and 12 for types 9 and 10 (50-100; amount 100 read 64), each kept while the type is in the other group. The Stutter amount knob
    // (CC 71) shows the one for the current type (`amountFor`). Changed with their CCs on the Patterns tab, not here.
    { id: 'stutterTypeSetting', label: 'Stutter type', code: 0x10, cc: 70, panel: 'performance', keepControl: true, options: GLOBAL.find(g => g.cc === 70).options,
      note: 'read as setup parameter 10, as uno-drum-utils lists it (default 01); CC 70\'s value (0-9 for types 1-10), checked on a unit (2026-11-17)' },
    { id: 'stutterAmountSetting', label: 'Stutter amount (types 1 to 8)', code: 0x11, cc: 71, amountFor: 'low', panel: 'performance', keepControl: true, range: [1, 12],
      note: 'read as setup parameter 11, as uno-drum-utils lists it (default 07): the amount for stutter types 1 to 8 (1-12, as CC 71), checked on a unit (2026-11-17)' },
    { id: 'stutterAmountHighSetting', label: 'Stutter amount (types 9 and 10)', code: 0x12, cc: 71, amountFor: 'high', panel: 'performance', keepControl: true, range: [50, 100],
      note: 'read as setup parameter 12 (uno-drum-utils lists it without a name, default 32 = 50): the amount for stutter types 9 and 10 (50-100, as CC 71), checked on a unit (2026-11-17)' },
    { id: 'rollTypeSetting', label: 'Roll type', code: 0x17, cc: 73, panel: 'performance', keepControl: true, options: GLOBAL.find(g => g.cc === 73).options,
      note: 'read as setup parameter 17, as uno-drum-utils lists it (default 02); CC 73\'s value (0-7 for 8 to F4), checked on a unit (2026-11-17)' },
    // The unit's MIDI channels, 0-based. Seen (user, 2026-11-14): changed on the unit (ALT + RIDE, data encoder), it sends 27 00 03 vv
    // (IN) or 27 00 04 vv (OUT). The editor writes them with 21 00 pp vv, by analogy with the other settings (the user's decision,
    // 2026-11-14; the unit acknowledges it with 00 21). `readable: false`: the unit's answer to 22 00 03 / 22 00 04 is not the channel
    // (a unit on IN 10, OUT 10 answered 7B and 00, before and after writing 10; 2026-11-14), so they are not read. The unit does take a
    // channel written this way (the user checked on the unit, 2026-11-14). Neither editor's own channel menus send anything.
    { id: 'unitInChannel', label: 'Unit listens on channel', code: 0x03, options: Array.from({ length: 16 }, (_, i) => String(i + 1)), channel: 'in', readable: false,
      note: 'the unit\'s MIDI IN channel (on the unit: ALT + RIDE, “i”), counted from 0; the unit sends 27 00 03 vv when it is changed on it. Writing it with 21 00 03 vv is not seen in IK\'s editor, but the unit takes it (checked on a unit, 2026-11-14); the unit\'s answer to 22 00 03 is not the channel (7B), so it cannot be read' },
    { id: 'unitOutChannel', label: 'Unit sends on channel', code: 0x04, options: Array.from({ length: 16 }, (_, i) => String(i + 1)), channel: 'out', readable: false,
      note: 'the unit\'s MIDI OUT channel (on the unit: ALT + RIDE, “o”), counted from 0; the unit sends 27 00 04 vv when it is changed on it. Writing it with 21 00 04 vv is not seen in IK\'s editor, but the unit takes it (checked on a unit, 2026-11-14); the unit\'s answer to 22 00 04 is not the channel (00 on a unit sending on 10), so it cannot be read' },
  ];
  /** The text for value v of setting s: ON / OFF, or the option's name. Null if v is not a value the editor knows for it. */
  function settingValueText(s, v) {
    if (s.options) return s.options[v] != null ? s.options[v] : null;
    if (s.range) return !(Number.isInteger(v) && v >= s.range[0] && v <= s.range[1]) ? null : v === 0 && s.zeroText ? '0 (' + s.zeroText + ')' : v + (s.unit ? ' ' + s.unit : '');
    return v === 1 ? 'ON' : v === 0 ? 'OFF' : null;
  }

  // ---------------------------------------------------------------- lookups
  const PARAM_BY_CC = new Map();
  const add = (cc, entry) => { if (PARAM_BY_CC.has(cc)) throw new Error('duplicate CC ' + cc); PARAM_BY_CC.set(cc, entry); };
  ELEMENTS.forEach((el, ei) => {
    add(el.sound, { kind: 'sound', element: ei, label: el.name + ' sound', cc: el.sound, min: 1, max: 5 });
    el.params.concat(el.pcmOnly || []).forEach(p => add(p.cc, Object.assign({}, p, { element: ei, label: el.name + ' ' + p.label })));
  });
  GLOBAL.forEach(p => add(p.cc, Object.assign({ element: null }, p)));
  const paramFor = cc => PARAM_BY_CC.get(cc) || null;

  /**
   * Parameters shown for an element, given its sound (1 = the analog generator on the analog elements; otherwise PCM).
   * PCM sounds have Level, Tune and Decay, all continuous 0-127 (manual 3.1). They use the CCs of the analog version of the
   * element, except where the unit was seen doing otherwise: the Clap's Tune exists only for its PCM sounds (`pcmOnly`, CC 37).
   * Where the unit was seen sending 0-127 for a PCM sound (`pcmSeen`) the control is plain; elsewhere it is flagged "?".
   */
  const PCM_NOTE = 'PCM sound: that this CC (the one of the analog sound) also controls the PCM sound is an assumption';
  function paramsFor(element, sound) {
    if (!element.analog || sound === 1 || sound == null) return element.params;
    const own = element.pcmOnly || [], pool = element.params.concat(own);
    return ['level', 'tune', 'decay'].map(id => pool.find(p => p.id === id)).filter(Boolean).map(p => (own.includes(p) ? p
      : Object.assign({}, p, { kind: 'range', min: 0, max: 127, options: undefined, values: undefined, encoding: p.pcmSeen ? 'unit' : 'unconfirmed', note: p.pcmSeen || PCM_NOTE })));
  }

  /**
   * The range of a control right now. For a control with `rangeBy` (the stutter amount) that depends on the value of another
   * control (the stutter type): its range if that value is known; otherwise the range that holds the control's own value, if
   * that is known; otherwise the first range. Returns { min, max, label }.
   */
  function rangeOf(p, byValue, ownValue) {
    if (!p.rangeBy) return { min: p.min, max: p.max, label: '' };
    const R = p.rangeBy.ranges;
    return (byValue != null && R.find(r => r.when.includes(byValue))) || (ownValue != null && R.find(r => ownValue >= r.min && ownValue <= r.max)) || R[0];
  }

  // ---------------------------------------------------------------- value encoding for selections
  // A select with `values` sends values[index]; a received value picks the last option whose value it reaches (the step below
  // it), as the unit does for the Clap Decay (`stepBelowSeen`). So a value between two of them (a kit can hold one, see the kit
  // layout) still lands on an option, and is shown as it is.
  // Without `values` (UNCONFIRMED: the chart does not say which CC value picks which position) the 0-127 range is split
  // into equal bins and the middle of a bin is sent, until real data says otherwise.
  const selectToValue = (index, count) => Math.min(127, Math.round((index + 0.5) * 128 / count));
  const valueToSelect = (value, count) => Math.min(count - 1, Math.floor(value * count / 128));
  const selectValue = (p, index) => (p.values ? p.values[index] : selectToValue(index, p.options.length));
  function selectIndex(p, value) {
    if (!p.values) return valueToSelect(value, p.options.length);
    let i = 0;
    p.values.forEach((v, k) => { if (value >= v) i = k; });
    return i;
  }

  // ---------------------------------------------------------------- messages
  const chan = ch => { if (!(ch >= 1 && ch <= 16)) throw new Error('MIDI channel must be 1-16'); return ch - 1; };
  const data7 = (v, what) => { if (!(v >= 0 && v <= 127) || v !== Math.floor(v)) throw new Error(what + ' must be an integer 0-127'); return v; };
  const msg = {
    cc: (ch, cc, value) => [0xB0 | chan(ch), data7(cc, 'CC number'), data7(value, 'CC value')],
    noteOn: (ch, note, velocity) => [0x90 | chan(ch), data7(note, 'note'), data7(velocity, 'velocity')],
    noteOff: (ch, note) => [0x80 | chan(ch), data7(note, 'note'), 0],
    /** kit is the number shown on the unit, 1-100; the Program Change number is kit - 1 (manual 7.12). */
    programChange: (ch, kit) => { if (!(kit >= 1 && kit <= 100) || kit !== Math.floor(kit)) throw new Error('Kit must be 1-100'); return [0xC0 | chan(ch), kit - 1]; },
    allNotesOff: ch => [0xB0 | chan(ch), 123, 0],
    clock: () => [0xF8], start: () => [0xFA], continue: () => [0xFB], stop: () => [0xFC],
  };
  const slotNumber = what => n => { if (!(n >= 1 && n <= 100) || n !== Math.floor(n)) throw new Error(what + ' must be 1-100'); return n; };
  const kitNumber = slotNumber('Kit'), patternNumber = slotNumber('Pattern');
  const sysex = {
    getVersion: () => SYSEX_HEADER.concat([0x12, 0xF7]),                // read-only query; reply format observed on a real unit
    // 11 01 7F: chart p.4. 11 01 05: what IK's own editor sends before it writes the tempo (USB capture, 2026-11-14). No other mode.
    enterSetupMode: (mode = 0x7F) => { if (mode !== 0x7F && mode !== 0x05) throw new Error('Setup mode must be 7F or 05'); return SYSEX_HEADER.concat([0x11, 0x01, mode, 0xF7]); },
    // value: true / false (or 1 / 0) for the ON/OFF ones, the option's index for Sync mode, the BPM for the tempo (21 20 18 hi lo)
    setting: (id, value) => {
      const s = SETTINGS.find(x => x.id === id);
      if (!s) throw new Error('Unknown setting ' + id);
      if (s.cc != null) throw new Error(s.label + ' is written with CC ' + s.cc + ', not as a setting');
      const v = value === true ? 1 : value === false ? 0 : value;
      if (settingValueText(s, v) == null) throw new Error(s.label + ': no value ' + value);
      return SYSEX_HEADER.concat(s.wide ? [0x21, 0x20, s.code, v >> 7, v & 0x7F, 0xF7] : [0x21, 0x00, s.code, v, 0xF7]);
    },
    // Read-only, not in the manual, but IK's own editor reads these four settings this way when it starts (see SETTINGS)
    readSetting: id => {
      const s = SETTINGS.find(x => x.id === id);
      if (!s) throw new Error('Unknown setting ' + id);
      return SYSEX_HEADER.concat([0x22, 0x00, s.code, 0xF7]);
    },
    // Read-only, and not in the manual, but IK's own editor makes them (see "reading kits" below)
    readCurrent: () => SYSEX_HEADER.concat([0x14, 0xF7]),                        // which kit and pattern the unit has selected
    readKit: () => SYSEX_HEADER.concat([0x37, 0x00, 0x00, 0xF7]),                // the settings of the current kit
    readKitName: kit => SYSEX_HEADER.concat([0x29, 0x01, kitNumber(kit), 0x00, 0xF7]), // the name of kit 1-100
    readPatternName: p => SYSEX_HEADER.concat([0x29, 0x02, patternNumber(p), 0x00, 0xF7]), // the name of pattern 1-100 (IK's editor reads all 100 this way)
    // Not in the manual either, but it is how IK's own editor selects a pattern (USB captures of 2026-11-11 and 2026-11-12;
    // uno-drum-utils lists it too): 35 00 pp, pp = pattern 1-100. It changes which pattern the unit has selected, not what is
    // stored in it. The unit answers 00 35 at once, then (when the pattern changes) a pattern notice 34 00 pp pp (parsePatternNotice).
    selectPattern: p => SYSEX_HEADER.concat([0x35, 0x00, patternNumber(p), 0xF7]),
    // And it is how IK's own editor selects a kit (USB captures of 2026-11-11 and 2026-11-12; uno-drum-utils lists it too): 33 kk,
    // kk = kit 1-100; IK's editor sends no Program Change. Like a Program Change it changes which kit the unit has selected, not
    // what is stored in it. Unlike one, it has no MIDI channel, and the unit answers it: 00 33, and in the same USB transfer a kit
    // notice 32 kk kk (parseKitNotice), also when that kit was already selected.
    selectKit: k => SYSEX_HEADER.concat([0x33, kitNumber(k), 0xF7]),
    // Read-only, not in the manual, but how IK's own editor reads the selected pattern (USB captures of 2026-11-11 and 2026-11-12;
    // uno-drum-utils lists it too): 37 03 00 for its length and swing, then 37 03 ii for each instrument ii (1-12) with steps.
    readPattern: part => {
      if (!Number.isInteger(part) || part < 0 || part > 12) throw new Error('Pattern part must be 0-12, not ' + part);
      return SYSEX_HEADER.concat([0x37, 0x03, part, 0xF7]);
    },
    // Not in the manual, but how IK's own editor changes the pattern being edited (USB captures, 2026-11-16): 36 03 (10 + ii), then
    // every block of instrument ii (1-12) in the layout of a read, without the instrument list. The unit answers 00 36 03. It changes
    // only the pattern being edited, not the stored one: changing pattern loses it, unless it is stored (the user, 2026-11-17).
    // Sent for each click in the pattern grid (the user's decision, 2026-11-17). `blocks`: one list of { step, value } per block.
    writePatternPart: (part, blocks) => SYSEX_HEADER.concat([0x36, 0x03, 0x10 + instrumentNumber(part), ...encodePatternBlocks(part, blocks), 0xF7]),
    // 36 03 10 LL SS: the length (1-64) and swing of the pattern being edited, as IK's editor's CLEAR PATTERN sends it first (16, 50;
    // USB capture, 2026-11-19; built on the user's request, 2026-11-19). The unit answers 00 36 03. Not stored, as writePatternPart.
    writePatternLengthSwing: d => SYSEX_HEADER.concat([0x36, 0x03, 0x10, ...lengthSwing(d), 0xF7]),
    // Storing a pattern into slot pp (1-100), as IK's editor does with its STORE button (USB capture, 2026-11-17; built on the
    // user's decision, 2026-11-17): first 11 01 0A (the unit answers 00 11), then storePatternMessages(). Not in IK's manual.
    startStore: () => SYSEX_HEADER.concat([0x11, 0x01, 0x0A, 0xF7]),
    // The song (SONG tab), as IK's editor does it (USB capture, 2026-11-11; decoded with the user's captures and built on the user's
    // decision, 2026-11-26; none of it is in the manual). Song mode on / off: 11 04 01 / 11 04 00, as IK's SONG MODE button; the unit
    // answers 00 11 and then its notice 27 00 15 vv (setup parameter 15 = song mode). IK's editor reads it with 22 00 15 when it starts.
    songMode: on => SYSEX_HEADER.concat([0x11, 0x04, on ? 0x01 : 0x00, 0xF7]),
    readSongMode: () => SYSEX_HEADER.concat([0x22, 0x00, 0x15, 0xF7]),
    // 37 04 00 reads the song (the unit answers 00 37 04 00 + the song, see songBytes); 36 04 00 + the song writes it, the whole song
    // each time, as IK's editor does on every change (the unit answers 00 36 04)
    readSong: () => SYSEX_HEADER.concat([0x37, 0x04, 0x00, 0xF7]),
    writeSong: song => SYSEX_HEADER.concat([0x36, 0x04, 0x00, ...songBytes(song), 0xF7]),
    // 28 03 pp xx: one part of the pattern, xx = 40 + part (00 length and swing, 01-0C an instrument), with 20 added to the first
    // one sent (IK's editor: 6C for the Clap, sent first). An instrument's data is its blocks, as in writePatternPart. Part 00's is
    // m1 m2 LL SS, the instrument list, length and swing, as the unit sends part 00 when it is read (data.mask = [m1, m2]).
    // IK's editor sends only LL SS, and with that the unit stores 16 steps and swing 50 whatever LL SS are (this editor, patterns 57,
    // 54 and 37, 2026-11-23/24; IK's editor, pattern 98 stored with swing 52, read later as 50): trying m1 m2 LL SS (the user's
    // decision, 2026-11-24): the unit still stored 16 and 50 (pattern 54: 3F 06 20 3C sent, 10 32 read back), so STORE is back to IK's two bytes. With data.mask, the four.
    storePatternPart: (p, part, data, first = false) => SYSEX_HEADER.concat([0x28, 0x03, patternNumber(p), (0x40 + (part === 0 ? 0 : instrumentNumber(part))) | (first ? 0x20 : 0),
      ...(part === 0 ? [...(data.mask ? patternMaskBytes(data.mask) : []), ...lengthSwing(data)] : encodePatternBlocks(part, data)), 0xF7]),
    // 28 02 pp 00 + the name in ASCII, not padded (IK's editor). uno-drum-utils shows 28 02 pp 01 + the name.
    storePatternName: (p, name) => SYSEX_HEADER.concat([0x28, 0x02, patternNumber(p), 0x00, ...patternNameBytes(name), 0xF7]),
    // Storing a kit into slot kk (1-100), as IK's editor's STORE on its kit page does (USB capture, 2026-11-19; built on the user's
    // request, 2026-11-19; not in IK's manual): it reads the current kit (37 00 00), sends 11 01 0A (00 11), then 28 00 kk 00 + the kit's
    // data exactly as just read (the unit answers 00 28 00 kk 01), then 28 01 kk 00 + the name (00 28 01 kk 01); then it selects that
    // kit (33 kk), reads it and reads the name back. `data`: the data bytes of a kit reply (decodeKit(...).data).
    storeKit: (k, data) => {
      if (!Array.isArray(data) || data.length !== KIT_LAYOUT.length || !data.every(b => Number.isInteger(b) && b >= 0 && b <= 0x7F)) throw new Error('A kit is ' + KIT_LAYOUT.length + ' data bytes (00-7F), as the unit sends it');
      return SYSEX_HEADER.concat([0x28, 0x00, kitNumber(k), 0x00, ...data, 0xF7]);
    },
    storeKitName: (k, name) => SYSEX_HEADER.concat([0x28, 0x01, kitNumber(k), 0x00, ...patternNameBytes(name), 0xF7]),
  };
  // The longest name the editor stores, for patterns and kits: 17 characters, as in IK's editor (the user, 2026-11-19; its kit store
  // capture of 2026-11-19 has a 17-character name). The unit's name replies have room for 32 bytes.
  const PATTERN_NAME_MAX = 17;
  function patternNameBytes(name) {
    const s = String(name);
    // an empty name is allowed (the user's decision, 2026-11-24): 28 02 pp 00 / 28 01 kk 00 with no name bytes
    if (s.length > PATTERN_NAME_MAX) throw new Error('The name can have at most ' + PATTERN_NAME_MAX + ' characters');
    if (!/^[ -~]*$/.test(s)) throw new Error('The name can only have letters, digits, spaces and the usual punctuation (ASCII)');
    return Array.from(s, c => c.charCodeAt(0));
  }
  function lengthSwing(d) {
    if (!d || !Number.isInteger(d.length) || d.length < 1 || d.length > 64) throw new Error('Pattern length must be 1-64, not ' + (d && d.length));
    if (!Number.isInteger(d.swing) || d.swing < 0 || d.swing > 127) throw new Error('Swing must be 0-127, not ' + d.swing);
    return [d.length, d.swing];
  }
  /**
   * The messages that store a pattern into slot p after startStore(): part 00 (length, swing; flagged as the first), the instruments
   * from 0C (Clap) down to 01, then the name. IK's editor (USB capture, 2026-11-17; how = 'ik') sends the Clap first, flagged, and
   * part 00 after 01. IK's editor sends
   * them two at a time and waits after each pair for the unit's 00 28 03 pp 01 (after the last pair: 00 28 02 pp 01).
   * pat: { length, swing, name, parts: Map or object, instrument (1-12) -> blocks (one list of { step, value } per block) }.
   */
  // In IK's order (how = 'ik') the unit stores Length 16 and Swing 50 whatever LL SS are (IK's editor too; so did m1 m2 LL SS, LL
  // counted from 0, and 36 03 10 LL SS sent just before 11 01 0A: the user's one-store tests, 2026-11-24). With part 00 sent first,
  // flagged as the first (28 03 pp 60 LL SS), and then the Clap not flagged (4C), the unit kept them (the user: pattern 53, 32 steps;
  // pattern 54, 64 steps and swing 60, on the unit's display too; 2026-11-24), so that is how this editor stores (the default).
  function storePatternMessages(p, pat, how = 'part0First') {
    if (how !== 'ik' && how !== 'part0First') throw new Error('Unknown way to store: ' + how);
    const get = ii => (pat.parts instanceof Map ? pat.parts.get(ii) : pat.parts[ii]) || [];
    const first = how === 'part0First', part0 = sysex.storePatternPart(p, 0, { length: pat.length, swing: pat.swing }, first);
    const out = first ? [part0] : [];
    if (!first) {
      for (let ii = 12; ii >= 1; ii--) out.push(sysex.storePatternPart(p, ii, get(ii), ii === 12));
      out.push(part0, sysex.storePatternName(p, pat.name));
      return out;
    }
    // part0First (the user's decisions, 2026-11-25). The unit does not keep the part sent in the same pair as the name: Tom 1 here,
    // with all 13 parts and with only 5 (pattern 53: read back without it after another pattern), and part 00 in IK's order (its
    // length and swing lost). So that pair is part 00 again, unflagged, as IK's editor sends it there; if it is kept its values are
    // the same. The flagged first part starts the slot empty (pattern 5 had no Tom 1 after a RESTORE that lost it), so instruments
    // with no steps are not sent. The unit was only seen answering pairs: for an even number of messages the highest empty instrument
    // is sent too, or part 00 once more when all 12 have steps.
    const used = [], empty = [];
    for (let ii = 12; ii >= 1; ii--) (get(ii).some(b => b && b.length) ? used : empty).push(ii);
    const send = new Set(used), part0again = sysex.storePatternPart(p, 0, { length: pat.length, swing: pat.swing });
    const pad = used.length % 2 === 0; // part 00 + used + part 00 again + name
    if (pad && empty.length) send.add(empty[0]);
    for (let ii = 12; ii >= 1; ii--) if (send.has(ii)) out.push(sysex.storePatternPart(p, ii, get(ii)));
    if (pad && !empty.length) out.push(part0again);
    out.push(part0again, sysex.storePatternName(p, pat.name));
    return out;
  }
  /*
   * The song: up to 64 cells, played in order and then from the start again; an empty cell ("---") is skipped. The bytes of a write
   * (after 36 04 00) and of a read's reply (after 00 37 04 00) are the same: LL, the song length (1-64); a mask of the cells that are set,
   * 7 cells a byte (ceil(LL / 7) bytes), bit 0 = cell 1; then LL bytes, one a cell, the pattern counting from 0 (61 = pattern 98). An
   * empty cell's byte is whatever was there before (IK's editor sends 00). Confirmed on the user's unit (2026-11-26): a 16-cell song
   * built cell by cell from this editor, read back each time, masks 03 00 00 up to 7F 7F 03 (cell 8 = bit 0 of the second byte, cell 15
   * = bit 0 of the third). The unit takes a song with song mode off as well, keeps every change at once (also over a power cycle; there
   * is no STORE for it), and refuses a pattern change in song mode (01 35 06). song: { length, cells: [pattern 1-100 or null, ...] }.
   */
  const SONG_MAX = 64;
  function songBytes(song) {
    const n = song && song.length;
    if (!Number.isInteger(n) || n < 1 || n > SONG_MAX) throw new Error('A song is 1-' + SONG_MAX + ' cells long');
    const cells = song.cells || [], mask = Array(Math.ceil(n / 7)).fill(0), entries = [];
    for (let i = 0; i < n; i++) {
      const p = cells[i];
      if (p == null) { entries.push(0); continue; }
      patternNumber(p); mask[Math.floor(i / 7)] |= 1 << (i % 7); entries.push(p - 1);
    }
    return [n, ...mask, ...entries];
  }
  /** The unit's song (the reply to 37 04 00). Returns { ok, length, cells, data, odd: cells set to a pattern above 100 (shown empty) }, or { ok: false, problem }. */
  function decodeSong(bytes) {
    const d = dataAfter(bytes, [0x00, 0x37, 0x04, 0x00]);
    if (!d) return { ok: false, problem: 'not a song reply' };
    const n = d[0], m = Math.ceil(n / 7);
    if (!(n >= 1 && n <= SONG_MAX)) return { ok: false, problem: 'a song length of ' + n };
    if (d.length !== 1 + m + n) return { ok: false, problem: (d.length - 1) + ' bytes after the length ' + n + ', not ' + (m + n) };
    const cells = [], odd = [];
    for (let i = 0; i < n; i++) {
      const set = (d[1 + Math.floor(i / 7)] >> (i % 7)) & 1, v = d[1 + m + i];
      if (set && v < 100) cells.push(v + 1); else { cells.push(null); if (set) odd.push(i + 1); }
    }
    return { ok: true, length: n, cells, data: d, odd };
  }
  /** The unit's notice that the song was changed on the unit (seen when its length was changed there, 2026-11-26): data 34 02 aa. */
  function parseSongNotice(bytes) {
    const d = dataAfter(bytes, [0x34, 0x02]);
    return d && d.length === 1 ? { a: d[0] } : null;
  }
  const songText = s => s.cells.map(p => p == null ? '---' : String(p)).join(' ');
  // The start of the reply to each request (after the header): status 00, the command, and the arguments echoed back.
  const REPLY = { song: [0x00, 0x37, 0x04, 0x00], songWritten: [0x00, 0x36, 0x04], version: [0x00, 0x12], current: [0x00, 0x14], kit: [0x00, 0x37, 0x00, 0x00], patternPart: part => [0x00, 0x37, 0x03, part], patternWritten: [0x00, 0x36, 0x03], storeStarted: [0x00, 0x11], patternStored: p => [0x00, 0x28, 0x03, p], patternNameStored: p => [0x00, 0x28, 0x02, p], kitStored: k => [0x00, 0x28, 0x00, k], kitNameStored: k => [0x00, 0x28, 0x01, k], kitName: kit => [0x00, 0x29, 0x01, kit], patternName: p => [0x00, 0x29, 0x02, p], selectPattern: [0x00, 0x35], selectKit: [0x00, 0x33],
    setupMode: [0x00, 0x11], settingWritten: [0x00, 0x21], setting: code => SETTINGS.some(s => s.code === code && s.wide) ? [0x00, 0x22, 0x20, code] : [0x00, 0x22, 0x00, code] };

  // ---------------------------------------------------------------- reading kits (not in the manual; as IK's editor does it)
  /*
   * NOT in IK's manuals, but they are IK's own: USB captures of IK's editor starting up (UNO Drum firmware 1.0.3, 2026-11-11) show
   * it sending exactly these three (14, 37 00 00, and 29 01 kk 00 for kits 1 to 101). First described by the community project
   * uno-drum-utils (Simon Wood): its README.md for the requests and decode_kit.py for the layout of a kit, worked out by reverse
   * engineering. The meaning of most kit bytes is still uno-drum-utils' reading (KIT_CONFIRMED lists those checked on a unit). The replies were checked against a
   * capture from a real unit (firmware 1.0.3, 2026-11-09), made while IK's own editor started up. That capture shows only what
   * the unit sent. All three only read.
   * Then, on 2026-11-09, the same unit answered all three when THIS editor sent them: with the unit on kit 3 the `14` reply said
   * kit 3 (so the number is 1-based, as on the display), the kit reply had this layout, and the name reply was the name IK's editor
   * had read for kit 3. After knobs were turned on the unit, the next kit reply held the new values (the kit as it is now, not
   * only as stored), and only the bytes of those knobs had changed. Bytes whose meaning was confirmed that way are marked
   * `confirmed` below (KIT_CONFIRMED); every other meaning is still uno-drum-utils' alone.
   *
   * A kit reply is F0 <header> 00 37 00 00, 74 data bytes, F7. The 74 bytes, in the order of ELEMENTS throughout:
   *   12 bytes: each element's sound; 2 bytes 00;
   *   per element its values, most of them followed by a 00 (the "0" entries below);
   *   Compressor, Drive; then 00 00 64 5F (always the same in uno-drum-utils; meaning unknown).
   * The 15 bytes that must be 00 tie the layout down: a reply in which any of them is not 00, or of another length, is not used.
   * Sounds: the six top-row elements store 1-5; the six analog elements store 0-4 (0 = the analog generator), which is the
   * editor's sound number (CC value 1-5) minus one. Every other value is taken as the CC value of the control it belongs to.
   * The capture agrees with this so far: each top-row sound byte was 1-5 and each analog one 0-4, and Kick 1, with a PCM sound
   * selected, still held all seven of its analog values.
   * A value stays in the kit while a sound that does not use it is selected: the user set the Clap to sound 2, Tune 48, then
   * sound 1 (An), then sound 3, and the Tune was still 48 (2026-11-10). There is one Tune and one Decay byte per element for the
   * analog and the PCM sounds alike, so the value carries over both ways: a hi-hat Tune set to step 4 with the analog sound (96)
   * started at 96 when it was turned after switching to a PCM sound (2026-11-10), and a value set with a PCM sound (0-127)
   * stays when the analog sound is chosen: Clap Decay 16 set with a PCM sound, then An, then the knob turned one step clockwise
   * showed 2 (16 is step 1). The unit's display does not show a value when a knob is only touched, only after it has moved.
   * That
   * would explain kit 29: Closed HH Tune 56 and Clap Decay 127 with both on sound byte 0 (the analog sound), whose own steps are
   * 0/32/64/96 and 0/16/.../112. For the Clap Decay the unit counts such a value as the step below it (0-15 = step 0, 16-31 =
   * step 1, 32-47 = step 2 ...; `stepBelowSeen`, 2026-11-10), and the hi-hat Tune sounded the same in bands of 32 during a Tune
   * stutter (0-31 = step 1, 32-63 = step 2 ...; its `stepBelowSeen`; heard, the edges not measured). The editor does
   * the same (selectIndex) and says beside the menu that the value is not one of the unit's steps.
   */
  const KIT_FIELDS = {
    tom1: ['level', 'tune', 'decay', 0], tom2: ['level', 'tune', 'decay', 0], rim: ['level', 'tune', 'decay', 0],
    cowbell: ['level', 'tune', 'decay', 0], ride: ['level', 'tune', 'decay', 0], cymbal: ['level', 'tune', 'decay', 0],
    kick1: ['level', 'tune', 'snap', 'decay', 'fmTune', 'fmAmount', 'sweep', 0],
    kick2: ['level', 'tune', 'snap', 'decay', 0],
    snare: ['level', 'tune', 'snap', 'decay', 'lpf', 0],
    chh: ['level', 'tune', 'decay', 0], ohh: ['level', 'tune', 'decay', 0],
    clap: ['level', 'tune', 'decay'], // decode_kit.py names a Clap Tune: CC 37 on the unit (PCM sounds only; the chart has none)
  };
  /*
   * Bytes whose meaning a real unit confirmed (firmware 1.0.3, 2026-11-09): the control was changed on the unit, which sent its CC,
   * then the kit was read again and the byte held exactly that CC value (the editor's Check column). Kit 3: Tom 1 sound went
   * 05 -> 01 (CC 87 sent 1), Tom 1 Level 127, Tune 67, Decay 64, Kick 1 Level 127, Tune 51, Snap 86, Decay 0.
   * Add a byte here only on that kind of evidence.
   */
  const KIT_CONFIRMED = { on: 'firmware 1.0.3, 2026-11-09', bytes: [0, 14, 15, 16, 38, 39, 40, 41] };
  /** One entry per data byte of a kit reply: { kind: 'sound'|'value'|'fixed'|'unknown', label, cc (or null), toCc(v), expect, confirmed } */
  const KIT_LAYOUT = (() => {
    const out = [], fixed = () => out.push({ kind: 'fixed', label: 'always 00', cc: null, expect: 0 });
    ELEMENTS.forEach(e => out.push({
      kind: 'sound', element: e.id, label: e.name + ' sound (' + (e.analog ? '0 = analog, 1-4 = sounds 2-5' : '1-5') + ')', cc: e.sound,
      toCc: e.analog ? v => v + 1 : v => v,
    }));
    fixed(); fixed();
    ELEMENTS.forEach(e => KIT_FIELDS[e.id].forEach(f => {
      if (f === 0) { fixed(); return; }
      const p = e.params.concat(e.pcmOnly || []).find(x => x.id === f);
      out.push(p ? { kind: 'value', element: e.id, label: e.name + ' ' + p.label, cc: p.cc, toCc: v => v }
        : { kind: 'value', element: e.id, label: e.name + ' ' + f[0].toUpperCase() + f.slice(1) + ' (no CC in the chart: not used)', cc: null });
    }));
    for (const id of ['comp', 'drive']) { const g = GLOBAL.find(x => x.id === id); out.push({ kind: 'value', label: g.label, cc: g.cc, toCc: v => v }); }
    fixed(); fixed();
    out.push({ kind: 'unknown', label: 'unknown (64 in uno-drum-utils)', cc: null, expect: 0x64 }, { kind: 'unknown', label: 'unknown (5F in uno-drum-utils)', cc: null, expect: 0x5F });
    for (const i of KIT_CONFIRMED.bytes) out[i].confirmed = KIT_CONFIRMED.on;
    return out;
  })();

  const dataAfter = (bytes, prefix) => {
    const b = Array.from(bytes), head = SYSEX_HEADER.concat(prefix);
    if (b.length < head.length || !head.every((x, i) => b[i] === x)) return null;
    return b.slice(head.length, b[b.length - 1] === 0xF7 ? b.length - 1 : b.length);
  };

  /**
   * Decode a kit reply. Returns { ok, problems, notes, data, fields }: `fields` has one entry per data byte (offset, value,
   * the KIT_LAYOUT entry, and `ccValue` for the bytes that belong to a control). `ok` is false, and nothing should be used,
   * when the reply is not a kit reply, has another length, or one of the bytes that must be 00 is not.
   */
  function decodeKit(bytes) {
    const data = dataAfter(bytes, REPLY.kit);
    if (!data) return { ok: false, problems: ['not a reply to the kit request'], notes: [], data: [], fields: [] };
    const problems = [], notes = [];
    if (data.length !== KIT_LAYOUT.length) problems.push(data.length + ' data bytes instead of ' + KIT_LAYOUT.length);
    const fields = data.map((value, offset) => {
      const L = KIT_LAYOUT[offset] || { kind: 'unknown', label: 'beyond the known layout', cc: null };
      const f = Object.assign({ offset, value }, L);
      delete f.toCc;
      if (L.toCc && L.cc != null) f.ccValue = L.toCc(value);
      if (L.kind === 'fixed' && value !== L.expect) problems.push('byte ' + offset + ' is ' + hex([value]) + ', not 00');
      if (L.kind === 'unknown' && L.expect != null && value !== L.expect) notes.push('byte ' + offset + ' is ' + hex([value]) + ' (uno-drum-utils has ' + hex([L.expect]) + ')');
      return f;
    });
    return { ok: problems.length === 0, problems, notes, data, fields };
  }
  // ---------------------------------------------------------------- reading patterns (not in the manual; as IK's editor does it)
  /*
   * The selected pattern is read part by part (sysex.readPattern). 37 03 00 is answered with 00 37 03 00 m1 m2 LL SS: the pattern
   * length LL (1-64 steps) and swing SS (50-70). 37 03 ii, ii = 1-12 (the instruments in ELEMENTS order), is answered with
   * 00 37 03 ii m1 m2, then one block per parameter of that instrument (PATTERN_BLOCKS). A block is the last step L (1-64: the
   * last step that has a value; 00 = no steps, and then the block is that one byte), ceil(L/7) bitfield bytes (7 steps each,
   * lowest bit first), a second bitfield of the same length, then values: first one for each step set in the second bitfield,
   * then one for each step set in either bitfield (both lists in step order).
   * The layout is uno-drum-utils' reading; it was checked against patterns 98, 3 (64 steps) and 5 (Tune and Decay automation)
   * on a unit with firmware 1.0.3 (2026-11-15), and every byte of every part fitted it. uno-drum-utils takes the second bitfield for
   * padding, and in those patterns it was all 00.
   * The second bitfield (the user's recordings and playback logs, firmware 1.0.3, 2026-11-23: pattern 57, and pattern 37 recorded
   * with ROLL held, Roll type 32 and 3 4, swing 50 and 70): a step can have two hits. The first bitfield is a hit on the step itself
   * (where swing puts it), the second a hit later in the step: (v + 1) / 12 of a step after the step's own hit, v being that step's
   * value in the first list. Heard: 03 = 4/12 (about 41 ms at 122.5 ms a step), 05 = 6/12 (a 32nd), 07 = 8/12. A step can have the
   * later hit only (pattern 37 steps 10, 11 and 14). Both hits of a step have one velocity (the second list). Recording a held ROLL
   * writes these: a roll hit on a step's start goes in the first bitfield, any other in the second. Seen only in block 1 (velocity).
   * IK's editor ignores the second bitfield: it shows as many trigs as the first one has, on the first steps of the two together.
   * Written: the unit takes the second bitfield in 36 03 1i and plays it (pattern 37, Snare step 10 moved from 03 to 05 by this
   * editor: heard 6/12 of a step after the step, within 2 ms on the second pass; the other steps unchanged; 2026-11-23), and stores it (28 03 pp 49 with the same
   * blocks, then the pattern selected again: played the same). But a 36 03 1i write never takes a later hit away: the unit adds the
   * write's later hits to the ones it has (a write without step 10's left its bit and its 05, read back and heard; the reply then had
   * one velocity fewer than its steps, so it does not fit the layout). Writing the row empty (36 03 1i 00 ...) clears them: the unit
   * then listed no Snare (2026-11-23). So the editor sends the row empty first when a write takes a later hit away (app.js).
   * m1 m2 (in every part, the same throughout a pattern): which instruments have steps, 7 bits each, lowest first. m1 bits 0-5 =
   * instruments 7-12, m2 bits 1-6 = instruments 1-6. Not in uno-drum-utils: worked out here. IK's editor reads exactly the
   * instruments it lists (USB capture, 2026-11-12), and in every log the unit sent exactly those; PATTERN_MASK_SEEN lists the
   * bits seen set so far.
   */
  const PATTERN_BLOCKS = {
    default: ['velocity', 'level', 'tune', 'decay'],
    kick1: ['velocity', 'level', 'tune', 'decay', 'snap', 'fmTune', 'fmAmount', 'sweep'],
    kick2: ['velocity', 'level', 'tune', 'decay', 'snap'],
    snare: ['velocity', 'level', 'tune', 'decay', 'snap', 'lpf'],
  };
  // The blocks whose meaning has been seen on a unit (firmware 1.0.3, the user, 2026-11-15); the others are uno-drum-utils' order.
  const PATTERN_CONFIRMED = {
    0: 'the values are the trig velocities: 127 for HIGH and 80 for LOW trigs',
    1: 'Level and Decay automation added to the 3 Cowbell steps (pattern 5) filled blocks 2 and 4, and block 4 is Decay',
    2: 'Tune automation on 3 Cowbell steps (pattern 5) is in block 3',
    3: 'Decay automation on Kick 1 step 1 (pattern 5) is in block 4',
    // Kick 1's other four: its automation of all 8 parameters (pattern 5) matched IK's editor's trig automation by eye; that
    // editor does not show the numbers (the user, 2026-11-16). Snap automation added to Kick 2 and the Snare, and LPF automation to
    // the Snare (pattern 5, 2026-11-16), filled exactly their blocks 5, and the Snare's block 6.
    'kick1:4': 'block 5 matched Kick 1 Snap automation in IK\'s editor (by eye: it does not show the numbers)',
    'kick1:5': 'block 6 matched Kick 1 FM Tune automation in IK\'s editor (by eye: it does not show the numbers)',
    'kick1:6': 'block 7 matched Kick 1 FM Amount automation in IK\'s editor (by eye: it does not show the numbers)',
    'kick2:4': 'Snap automation added to Kick 2 (pattern 5) filled block 5',
    'snare:4': 'Snap and LPF automation added to the Snare (pattern 5) filled blocks 5 and 6',
    'snare:5': 'Snap and LPF automation added to the Snare (pattern 5) filled blocks 5 and 6, and block 5 is Snap',
    'kick1:7': 'block 8 matched Kick 1 Sweep Time automation in IK\'s editor (by eye: it does not show the numbers)',
  };
  const PATTERN_MASK_SEEN = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13]; // bit numbers, 7 per byte (m2 bit 1 = 8). m1 bit 6 (6) and m2 bit 0 (7) stayed 0 with all 12 instruments (pattern 5, 2026-11-16)
  // Step triggers (block 1, the velocity): the unit records HIGH as 127 and LOW as 80 (the user, 2026-11-15). Other velocities
  // occur too (pattern 3 has 85 to 102): the grid shows them as the nearer of the two. Clicking a step cycles empty -> HIGH -> LOW -> empty.
  const TRIG = { high: 127, low: 80 };
  const trigLevel = v => v == null ? null : v * 2 >= TRIG.high + TRIG.low ? 'high' : 'low';
  const nextTrig = v => v == null ? TRIG.high : trigLevel(v) === 'high' ? TRIG.low : null;
  // The rows of the pattern grid, top to bottom: the instruments (1-12, ELEMENTS order) as the user asked for them (2026-11-16)
  const PATTERN_ROWS = [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6];
  const patternBlocks = el => PATTERN_BLOCKS[el.id] || PATTERN_BLOCKS.default;
  const patternBlockLabel = (el, id) => id === 'velocity' ? 'Velocity' : ((el.params.find(p => p.id === id) || {}).label || id);
  function instrumentNumber(part) {
    if (!Number.isInteger(part) || part < 1 || part > 12) throw new Error('Instrument must be 1-12, not ' + part);
    return part;
  }
  // The later hit of a step (the second bitfield): v = 0-10, at (v + 1) / 12 of a step after the step's own hit. The unit stores any
  // of 00-0A and reads it back (the user set each with this editor, 2026-11-23), but plays only quarters and thirds of a step:
  // 02 03 05 07 08 = 1/4, 1/3, 1/2, 2/3, 3/4 of a step later (LATE_PLAYED; timed at 30 BPM, swing 50 and 70, 2026-11-24: 121, 163,
  // 247, 332 and 373 ms after the step's hit, a step being 500 ms; swing moves the step, not the later hit within it).
  // 00 01 04 06 09 (1/12, 1/6, 5/12, 7/12, 5/6) are not played at all. 0A (11/12) plays two hits instead, about 3/8 and 1/2 of a
  // step later (184 and 247 ms at 30 BPM; 47 and 71 ms at 120 BPM), on odd steps; on an even (swung) step it played one hit, 1/2 a
  // step later (249 ms at 30 BPM, the same pattern a step later, 2026-11-24): LATE_ODD. The five others timed the same on even steps. LATE_MAX: the largest value seen, 0A.
  const LATE_MAX = 10, LATE_PLAYED = [2, 3, 5, 7, 8], LATE_TIMED = LATE_PLAYED, LATE_ODD = { 10: 'plays two hits instead on odd steps, about 3/8 and 1/2 of a step later, and one at 1/2 on even steps' };
  /**
   * The blocks of instrument `part` (1-12) as the unit lays them out (see decodePatternBlocks above): for each block the last
   * step, the first bitfield, the second bitfield, the later hits' values, then the velocities (or automation values); 00 alone for
   * a block with no steps. `blocks` has one entry per block of that instrument (PATTERN_BLOCKS), each a list of
   * { step: 1-64, value: 0-127, main: false (no hit on the step itself; default true), late: 0-LATE_MAX (a later hit; default none) };
   * missing entries are empty blocks.
   */
  function encodePatternBlocks(part, blocks) {
    const names = patternBlocks(ELEMENTS[instrumentNumber(part) - 1]);
    if (!Array.isArray(blocks) || blocks.length > names.length) throw new Error(ELEMENTS[part - 1].name + ' has ' + names.length + ' blocks');
    const out = [];
    names.forEach((_, i) => {
      const steps = (blocks[i] || []).slice().sort((a, b) => a.step - b.step);
      steps.forEach((s, k) => {
        if (!Number.isInteger(s.step) || s.step < 1 || s.step > 64) throw new Error('Step must be 1-64, not ' + s.step);
        if (!Number.isInteger(s.value) || s.value < 0 || s.value > 127) throw new Error('Value must be 0-127, not ' + s.value);
        if (k && steps[k - 1].step === s.step) throw new Error('Step ' + s.step + ' twice');
        if (s.late != null && !(Number.isInteger(s.late) && s.late >= 0 && s.late <= LATE_MAX)) throw new Error('The later hit must be 0-' + LATE_MAX + ', not ' + s.late);
        if (i === 0 && s.second) throw new Error('Step ' + s.step + ': block 1 has later hits, not the automation blocks\' second bitfield');
        if (i > 0 && s.late != null) throw new Error('Step ' + s.step + ': a later hit in an automation block');
        if (s.main === false && s.late == null && !s.second) throw new Error('Step ' + s.step + ' has no hit');
      });
      if (!steps.length) { out.push(0x00); return; }
      const last = steps[steps.length - 1].step, n = Math.ceil(last / 7), bits = new Array(n).fill(0), lateBits = new Array(n).fill(0);
      for (const s of steps) {
        if (s.main !== false) bits[(s.step - 1) / 7 | 0] |= 1 << ((s.step - 1) % 7);
        if (s.late != null || s.second) lateBits[(s.step - 1) / 7 | 0] |= 1 << ((s.step - 1) % 7);
      }
      out.push(last, ...bits, ...lateBits, ...steps.filter(s => s.late != null).map(s => s.late), ...steps.map(s => s.value));
    });
    return out;
  }
  /** m1 m2 for a list of instruments (1-12): the reverse of patternMaskInstruments. */
  function patternMaskBytes(list) {
    let m1 = 0, m2 = 0;
    for (const i of list) { instrumentNumber(i); if (i >= 7) m1 |= 1 << (i - 7); else m2 |= 1 << i; }
    return [m1, m2];
  }
  /** The instruments (1-12) that the two bytes m1 m2 list as having steps. */
  function patternMaskInstruments(m1, m2) {
    const out = [];
    for (let i = 1; i <= 6; i++) if (m2 >> i & 1) out.push(i);
    for (let i = 0; i <= 5; i++) if (m1 >> i & 1) out.push(7 + i);
    return out;
  }
  /**
   * Decode a reply to readPattern. Returns { ok, problems, notes, part, data, mask, instruments } and, for part 0, { length, swing },
   * for parts 1-12, { element, blocks }: each block { index, id, label, confirmed, offset, last, bitfield, lateBits, steps } (steps:
   * [{ step, value, main, late }], every step set in either bitfield; main: in the first; late: its value from the second, or null)
   * (offset: of the block in `data`, which starts at m1). `ok` is false when the reply does not fit the layout.
   */
  function decodePatternPart(bytes) {
    const d = dataAfter(bytes, [0x00, 0x37, 0x03]);
    if (!d || !d.length) return { ok: false, problems: ['not a reply to a pattern request'], notes: [], part: null, data: [], blocks: [] };
    const part = d[0], data = d.slice(1), problems = [], notes = [];
    const r = { ok: false, problems, notes, part, data, mask: data.slice(0, 2), instruments: data.length >= 2 ? patternMaskInstruments(data[0], data[1]) : [] };
    if (data.length < 2) { problems.push('shorter than its first two bytes'); return r; }
    if ((data[0] | data[1]) & 0x80) problems.push('a byte above 7F');
    const unseen = [];
    for (let b = 0; b < 14; b++) if ((b < 7 ? data[0] >> b : data[1] >> (b - 7)) & 1 && !PATTERN_MASK_SEEN.includes(b)) unseen.push(b);
    if (unseen.length) notes.push('the instrument list has bit' + (unseen.length > 1 ? 's ' : ' ') + unseen.join(', ') + ' set, not seen before');
    if (part === 0) {
      if (data.length !== 4) problems.push(data.length + ' data bytes instead of 4');
      r.length = data[2]; r.swing = data[3];
      if (!(r.length >= 1 && r.length <= 64)) problems.push('length ' + r.length + ' is not 1-64');
      if (!(r.swing >= 50 && r.swing <= 70)) notes.push('swing ' + r.swing + ' is not 50-70');
      r.ok = !problems.length;
      return r;
    }
    const el = ELEMENTS[part - 1];
    if (!el) { problems.push('part ' + part + ' is not an instrument'); return r; }
    r.element = el.id; r.blocks = [];
    let p = 2;
    for (const [index, id] of patternBlocks(el).entries()) {
      if (p >= data.length) { problems.push('ends before block ' + (index + 1)); break; }
      const offset = p, last = data[p++], blk = { index, id, label: patternBlockLabel(el, id), confirmed: PATTERN_CONFIRMED[el.id + ':' + index] || PATTERN_CONFIRMED[index] || null, offset, last, bitfield: [], lateBits: [], steps: [] };
      r.blocks.push(blk);
      if (!last) continue;
      if (last > 64) { problems.push('block ' + (index + 1) + ': last step ' + last + ' is above 64'); break; }
      const n = Math.ceil(last / 7);
      blk.bitfield = data.slice(p, p + n); p += n;
      blk.lateBits = data.slice(p, p + n); p += n;
      const bit = (bf, i) => (bf[i / 7 | 0] >> (i % 7)) & 1;
      for (let i = 0; i < n * 7; i++) if (bit(blk.bitfield, i) || bit(blk.lateBits, i)) blk.steps.push({ step: i + 1, main: !!bit(blk.bitfield, i), late: null });
      // block 1: a step in the second bitfield has a later hit, its value first. An automation block's second bitfield has no values of
      // its own (pattern 21, Cowbell Tune, the user, 2026-11-24: 8 steps in both bitfields, then 8 values, then block 4 empty; read as
      // later hits it did not fit): it is kept as `second` and written back as it was. What it means is not known yet.
      for (const s of blk.steps) if (bit(blk.lateBits, s.step - 1)) { if (index === 0) s.late = data[p++]; else s.second = true; }
      for (const s of blk.steps) s.value = data[p++];
      if (blk.bitfield.length < n || blk.lateBits.length < n || p > data.length) { problems.push('ends inside block ' + (index + 1)); break; }
      const odd = blk.steps.filter(s => s.late != null && !(s.late >= 0 && s.late <= LATE_MAX));
      if (odd.length) notes.push('block ' + (index + 1) + ': later hit value' + (odd.length > 1 ? 's ' : ' ') + odd.map(s => hex([s.late]) + ' (step ' + s.step + ')').join(', ') + ' above ' + hex([LATE_MAX]) + ', not seen before');
      if (index > 0 && blk.lateBits.some(x => x)) notes.push('block ' + (index + 1) + ': the second bitfield is set (step' + (blk.steps.filter(s => s.second).length > 1 ? 's ' : ' ') + blk.steps.filter(s => s.second).map(s => s.step).join(', ') + '); in an automation block its meaning is not known, so it is kept as it is');
      const top = blk.steps.length ? blk.steps[blk.steps.length - 1].step : 0;
      if (top !== last) notes.push('block ' + (index + 1) + ': last step ' + last + ', but the last step set is ' + top);
    }
    if (!problems.length && p < data.length) problems.push((data.length - p) + ' bytes after the last block');
    const hasSteps = r.blocks.some(b => b.steps.length), listed = r.instruments.includes(part);
    if (!problems.length && hasSteps !== listed) notes.push(listed ? 'the instrument list has it, but it has no steps' : 'it has steps, but the instrument list does not have it');
    r.ok = !problems.length;
    return r;
  }
  /** Reply to readCurrent: data `02 00 pp 02 kk` (pattern pp, kit kk, both 1-100 as on the unit's display). Null if it is not one. */
  function parseCurrent(bytes) {
    const d = dataAfter(bytes, REPLY.current);
    return d && d.length === 5 ? { pattern: d[2], kit: d[4], data: d } : null;
  }
  /**
   * The unit's kit notice, which it sends by itself: data `32 aa bb`. Seen (firmware 1.0.3): right after the 00 33 that answered
   * each of IK's `33 kk`, in the same USB transfer, with aa = bb = that kit, also when it was already selected (USB captures,
   * 2026-11-11 and 2026-11-12). uno-drum-utils reports one for the kit selected before as well (32 63 63, 00 33, 32 64 64); that
   * has not been seen here. The unit also sends one for each kit change made on the unit itself, with Program Change send off
   * (this editor's monitor, 2026-11-13: 32 03 03 ... 32 06 06, with no 33 and no Program Change before them).
   * Returns { kit: aa, second: bb } or null.
   */
  /** Reply to readSetting: data `00 22 00 pp vv`. Returns { code, value } (vv as sent: 00 = OFF, 01 = ON), or null. */
  function parseSetting(bytes) {
    const d = dataAfter(bytes, [0x00, 0x22, 0x00]);
    if (d && d.length === 2) return { code: d[0], value: d[1] };
    const w = dataAfter(bytes, [0x00, 0x22, 0x20]); // two-byte form, 00 22 20 pp hi lo (the tempo)
    return w && w.length === 3 ? { code: w[0], value: w[1] * 128 + w[2] } : null;
  }
  /**
   * The unit's "setting changed" notice, which it sends by itself: data `27 00 pp vv`. Seen for setup parameter 15 (song mode)
   * when song mode was switched (2026-11-12); not yet seen for the four settings. Returns { code, value }, or null.
   */
  function parseSettingNotice(bytes) {
    const d = dataAfter(bytes, [0x27, 0x00]);
    if (d && d.length === 2) return { code: d[0], value: d[1] };
    const w = dataAfter(bytes, [0x27, 0x20]); // two-byte form, 27 20 pp hi lo (the tempo knob)
    return w && w.length === 3 ? { code: w[0], value: w[1] * 128 + w[2] } : null;
  }
  function parseKitNotice(bytes) {
    const d = dataAfter(bytes, [0x32]);
    return d && d.length === 2 && d[0] >= 1 && d[0] <= 100 ? { kit: d[0], second: d[1] } : null;
  }
  /**
   * The unit's pattern notice, which it sends by itself: data `34 00 aa bb`. Seen (firmware 1.0.3): about 220 ms after each of IK's
   * `35 00 pp` that changed the pattern, with aa = bb = the new pattern (2026-11-12; none when the pattern was already selected,
   * 2026-11-11); and in song mode at the start of every pattern of the song, with aa = that pattern and bb = 98 throughout, the
   * pattern selected before (2026-11-11). For a pattern change made on the unit itself (3 to 2, this editor's monitor, 2026-11-13)
   * it sent 34 00 03 02 at once and 34 00 02 02 about 200 ms later. One reading that fits all of these: aa = the pattern in use
   * (playing), bb = the pattern selected. That is not confirmed; the editor follows only a notice with aa = bb.
   * Returns { pattern: aa, second: bb } or null.
   */
  function parsePatternNotice(bytes) {
    const d = dataAfter(bytes, [0x34, 0x00]);
    return d && d.length === 2 && d[0] >= 1 && d[0] <= 100 ? { pattern: d[0], second: d[1] } : null;
  }
  /**
   * The unit's store notice, which it sends by itself: data `34 03 aa bb`. Seen (firmware 1.0.3, this editor's monitor, 2026-11-17)
   * as 34 03 01 01 each time a pattern was stored on the unit (hold PATTERN until the number flashes, then tap PATTERN: "SAV").
   * What aa and bb mean is not known yet (both 01 so far). Returns { a: aa, b: bb } or null.
   */
  function parseStoreNotice(bytes) {
    const d = dataAfter(bytes, [0x34, 0x03]);
    return d && d.length === 2 ? { a: d[0], b: d[1] } : null;
  }
  /** Reply to a name request: data `tt nn 01` + 32 bytes of ASCII padded with 00 (tt: 01 kit, 02 pattern). Null if it is not one. */
  function parseName(bytes) {
    const d = dataAfter(bytes, [0x00, 0x29]);
    if (!d || d.length < 3) return null;
    let name = '';
    for (const c of d.slice(3)) { if (c === 0) break; name += c >= 32 && c < 127 ? String.fromCharCode(c) : '?'; }
    return { type: d[0], number: d[1], name, data: d };
  }

  // ---------------------------------------------------------------- parsing / describing
  const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();

  /** Decode one MIDI message (array/Uint8Array). Never throws. */
  function parse(bytes) {
    const b = Array.from(bytes);
    const s = b[0];
    if (s === undefined) return { type: 'empty' };
    if (s === 0xF8) return { type: 'clock' };
    if (s === 0xFA) return { type: 'start' };
    if (s === 0xFB) return { type: 'continue' };
    if (s === 0xFC) return { type: 'stop' };
    if (s === 0xFE) return { type: 'activeSensing' };
    if (s === 0xF0) return { type: 'sysex', known: SYSEX_HEADER.every((x, i) => b[i] === x), bytes: b };
    const channel = (s & 0x0F) + 1, k = s & 0xF0;
    if (k === 0xB0) return { type: 'cc', channel, cc: b[1], value: b[2] };
    if (k === 0x90) return b[2] === 0 ? { type: 'noteOff', channel, note: b[1] } : { type: 'noteOn', channel, note: b[1], velocity: b[2] };
    if (k === 0x80) return { type: 'noteOff', channel, note: b[1] };
    if (k === 0xC0) return { type: 'programChange', channel, program: b[1], kit: b[1] + 1 };
    if (k === 0xE0) return { type: 'pitchBend', channel, value: (b[1] | (b[2] << 7)) - 8192 };
    return { type: 'other', bytes: b };
  }

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1); // same naming as the manual: note 36 is C2 (so 60 is C4)
  const elementForNote = note => ELEMENTS.find(e => e.note === note || (e.extraNotes || []).includes(note)) || null;

  function describe(bytes) {
    const m = parse(bytes);
    switch (m.type) {
      case 'cc': {
        const p = paramFor(m.cc);
        return 'CC ' + m.cc + ' = ' + m.value + (p ? '  (' + p.label + ')' : m.cc === 123 ? '  (All Notes Off)' : '  (not in the chart)') + '  ch ' + m.channel;
      }
      case 'noteOn': { const e = elementForNote(m.note); return 'Note On ' + m.note + ' ' + noteName(m.note) + ' vel ' + m.velocity + (e ? '  (' + e.name + ')' : '') + '  ch ' + m.channel; }
      case 'noteOff': return 'Note Off ' + m.note + '  ch ' + m.channel;
      case 'programChange': return 'Program Change ' + m.program + '  (kit ' + m.kit + ')  ch ' + m.channel;
      case 'clock': return 'Clock';
      case 'start': return 'Start';
      case 'continue': return 'Continue';
      case 'stop': return 'Stop';
      case 'activeSensing': return 'Active Sensing';
      case 'sysex': {
        const what = m.known ? sysexMeaning(m.bytes) : null;
        return 'SysEx ' + (m.known ? '(IK Multimedia UNO header) ' : '(other) ') + (m.bytes.length - 2) + ' data bytes' + (what ? '  (' + what + ')' : '');
      }
      default: return 'MIDI ' + hex(bytes);
    }
  }
  /** What a SysEx message with the UNO header is, for the monitor: the messages this editor sends, and their replies. */
  function sysexMeaning(b) {
    const d = b.slice(6, b[b.length - 1] === 0xF7 ? b.length - 1 : b.length);
    const is = (...x) => d.length === x.length && x.every((v, i) => d[i] === v);
    if (is(0x12)) return 'firmware version query';
    if (is(0x11, 0x01, 0x7F)) return 'Enter Setup Mode';
    if (is(0x11, 0x01, 0x05)) return 'Enter Setup Mode (05, as IK\'s editor sends it before the tempo)';
    if (d.length === 5 && d[0] === 0x21 && d[1] === 0x20) { const s = SETTINGS.find(x => x.code === d[2] && x.wide), v = d[3] * 128 + d[4], t = s && settingValueText(s, v); return (s ? s.label : 'setup parameter ' + hex([d[2]])) + ' ' + (t != null ? t : '= ' + v); }
    if (d[0] === 0x21 && d.length === 4 && d[1] === 0) {
      const s = SETTINGS.find(x => x.code === d[2]); if (s && settingValueText(s, d[3]) != null) return s.label + ' ' + settingValueText(s, d[3]);
      const m = SETTINGS.find(x => x.manualCode === d[2]); if (m && d[3] <= 1) return 'setting ' + hex([d[2]]) + ' ' + (d[3] ? 'ON' : 'OFF') + ': the manual\'s code for ' + m.label + ', not the setting IK\'s editor uses';
    }
    // Setup parameters the unit reports that are not on the MIDI panel: 14 = the Tempo knob lock (ALT + TAP TEMPO; 01 locked, the
    // knob then shows LCK; 00 unlocked) and 15 = song mode (both seen in the unit's 27 notices, 2026-11-12 and 2026-11-14).
    const OTHER = { 0x14: ['Tempo knob lock', ['OFF', 'ON (locked: the knob shows LCK)']], 0x15: ['Song mode', ['OFF', 'ON']] };
    const onOff = (code, v) => {
      if (OTHER[code]) return OTHER[code][0] + ' ' + (OTHER[code][1][v] || '= ' + hex([v]));
      const s = SETTINGS.find(x => x.code === code), t = s && settingValueText(s, v); return (s ? s.label : 'setup parameter ' + hex([code])) + ' ' + (t != null ? t : '= ' + hex([v]));
    };
    // Two-byte setup parameters: notice 27 20 pp hi lo, read reply 00 22 20 pp hi lo, value hi * 128 + lo (7-bit bytes). 18 = tempo:
    // turning the unit's Tempo knob from its minimum to its maximum sent 27 20 18 00 1E (30 BPM) to 27 20 18 02 2B (299 BPM), passing
    // 00 7E (126) -> 01 02 (130) and 01 7E (254) -> 02 01 (257) (2026-11-14).
    const wide = (code, hi, lo) => code === 0x18 ? 'Tempo ' + (hi * 128 + lo) + ' BPM' : 'setup parameter ' + hex([code]) + ' = ' + (hi * 128 + lo) + ' (' + hex([hi, lo]) + ')';
    if (d.length === 5 && d[0] === 0x27 && d[1] === 0x20) return 'notice: ' + wide(d[2], d[3], d[4]);
    if (d.length === 6 && d[0] === 0x00 && d[1] === 0x22 && d[2] === 0x20) return 'reply: ' + wide(d[3], d[4], d[5]);
    if (d.length === 3 && d[0] === 0x22 && d[1] === 0x00) { const s = SETTINGS.find(x => x.code === d[2]); return 'asks for ' + (s ? 'the ' + s.label + ' setting' : OTHER[d[2]] ? OTHER[d[2]][0] + ' (setup parameter ' + hex([d[2]]) + ')' : 'setup parameter ' + hex([d[2]])); }
    const st = parseSetting(b);
    if (st) { const rs = SETTINGS.find(x => x.code === st.code); return rs && rs.readable === false ? 'reply: setup parameter ' + hex([st.code]) + ' = ' + hex([st.value]) + ' (not the unit\'s MIDI ' + (rs.channel === 'in' ? 'IN' : 'OUT') + ' channel)' :'reply: ' + onOff(st.code, st.value); }
    if (is(0x00, 0x22)) return 'reply: setting, empty';
    const sn = parseSettingNotice(b); if (sn) return 'notice: ' + onOff(sn.code, sn.value);
    if (is(0x00, 0x11)) return 'reply: acknowledged (command 11: Enter Setup Mode, song mode or starting a store)';
    if (is(0x11, 0x04, 0x01) || is(0x11, 0x04, 0x00)) return 'song mode ' + (d[2] ? 'ON' : 'OFF');
    if (is(0x37, 0x04, 0x00)) return 'asks for the song';
    if (d.length >= 4 && d[0] === 0x36 && d[1] === 0x04 && d[2] === 0x00) { const s = decodeSong([...SYSEX_HEADER, 0x00, 0x37, 0x04, 0x00, ...d.slice(3), 0xF7]); return 'sets the song' + (s.ok ? ', ' + s.length + (s.length === 1 ? ' cell: ' : ' cells: ') + songText(s) : ' (' + s.problem + ')'); }
    if (is(0x00, 0x36, 0x04)) return 'reply: song changed';
    if (d.length >= 4 && d[0] === 0x00 && d[1] === 0x37 && d[2] === 0x04 && d[3] === 0x00) { const s = decodeSong(b); return 'reply: the song' + (s.ok ? ', ' + s.length + (s.length === 1 ? ' cell: ' : ' cells: ') + songText(s) : ' (' + s.problem + ')'); }
    const sgn = parseSongNotice(b); if (sgn) return 'notice: the song was changed on the unit (byte ' + hex([sgn.a]) + ')';
    if (is(0x00, 0x21)) return 'reply: setting acknowledged';
    if (is(0x14)) return 'asks for the current kit and pattern';
    if (is(0x37, 0x00, 0x00)) return 'asks for the current kit';
    if (d.length === 5 && d[0] === 0x36 && d[1] === 0x03 && d[2] === 0x10) return 'sets the length (' + d[3] + ' steps) and swing (' + d[4] + ') of the pattern being edited (not stored)';
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x00) return 'stores ' + (d.length - 4) + ' bytes of kit data into kit ' + d[2];
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x01) return 'stores the name of kit ' + d[2] + ': "' + String.fromCharCode(...d.slice(4).filter(c => c >= 32 && c < 127)) + '"';
    if (d.length === 5 && d[0] === 0x00 && d[1] === 0x28 && d[2] === 0x00) return 'reply: kit ' + d[3] + ' stored' + (d[4] === 1 ? '' : ' (status ' + hex([d[4]]) + ')');
    if (d.length === 5 && d[0] === 0x00 && d[1] === 0x28 && d[2] === 0x01) return 'reply: name of kit ' + d[3] + ' stored' + (d[4] === 1 ? '' : ' (status ' + hex([d[4]]) + ')');
    if (d.length >= 4 && d[0] === 0x36 && d[1] === 0x03 && d[2] >= 0x11 && d[2] <= 0x1C) return 'changes the ' + ELEMENTS[d[2] - 0x11].name + ' steps of the pattern being edited (not stored)';
    if (is(0x00, 0x36, 0x03)) return 'reply: pattern changed';
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x03) { const part = d[3] & 0x1F; return 'stores ' + (part === 0 ? 'the length and swing' : ELEMENTS[part - 1] ? 'the ' + ELEMENTS[part - 1].name + ' steps' : 'part ' + hex([d[3]])) + ' into pattern ' + d[2] + (d[3] & 0x20 ? ' (the first part)' : ''); }
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x02) return 'stores the name of pattern ' + d[2] + ': "' + String.fromCharCode(...d.slice(4).filter(c => c >= 32 && c < 127)) + '"';
    if (d.length === 5 && d[0] === 0x00 && d[1] === 0x28 && d[2] === 0x03) return 'reply: pattern ' + d[3] + ' being stored' + (d[4] === 1 ? '' : ' (status ' + hex([d[4]]) + ')');
    if (d.length === 5 && d[0] === 0x00 && d[1] === 0x28 && d[2] === 0x02) return 'reply: name of pattern ' + d[3] + ' stored' + (d[4] === 1 ? '' : ' (status ' + hex([d[4]]) + ')');
    if (is(0x11, 0x01, 0x0A)) return 'starts storing (as IK\'s editor does before storing a pattern)';
    if (d.length === 3 && d[0] === 0x37 && d[1] === 0x03) return d[2] === 0 ? 'asks for the pattern\'s length and swing' : 'asks for the pattern\'s ' +(ELEMENTS[d[2] - 1] ? ELEMENTS[d[2] - 1].name : 'part ' + d[2]) + ' steps';
    if (d.length === 4 && d[0] === 0x29 && d[1] === 0x01 && d[3] === 0x00) return 'asks for the name of kit ' + d[2];
    if (d.length === 4 && d[0] === 0x29 && d[1] === 0x02 && d[3] === 0x00) return 'asks for the name of pattern ' + d[2];
    if (d.length === 3 && d[0] === 0x35 && d[1] === 0x00) return 'selects pattern ' + d[2];
    if (is(0x00, 0x35)) return 'reply: pattern selected';
    const sto = parseStoreNotice(b); if (sto) return 'notice: a pattern was stored on the unit (bytes ' + hex([sto.a, sto.b]) + ', meaning not known yet)';
    const pn = parsePatternNotice(b); if (pn) return 'notice: pattern ' + pn.pattern + (pn.second === pn.pattern ? '' : ' (second byte ' + pn.second + ')');
    if (d.length === 2 && d[0] === 0x33) return 'selects kit ' + d[1];
    if (is(0x00, 0x33)) return 'reply: kit selected';
    const kn = parseKitNotice(b); if (kn) return 'notice: kit ' + kn.kit + (kn.second === kn.kit ? '' : ' (second byte ' + kn.second + ')');
    if (d[0] === 0x00 && d[1] === 0x12) return 'reply: firmware version';
    const cur = parseCurrent(b); if (cur) return 'reply: current kit ' + cur.kit + ', pattern ' + cur.pattern;
    if (d[0] === 0x00 && d[1] === 0x37 && d[2] === 0x03 && d.length >= 4) {
      const pp = decodePatternPart(b), nv = (pp.blocks || []).reduce((n, k) => n + k.steps.length, 0), nl = (pp.blocks || []).reduce((n, k) => n + k.steps.filter(s => s.late != null).length, 0);
      return 'reply: pattern ' + (pp.part === 0 ? 'length ' + pp.length + ', swing ' + pp.swing : (ELEMENTS[pp.part - 1] ? ELEMENTS[pp.part - 1].name : 'part ' + pp.part) + ', ' + nv + (nv === 1 ? ' value' : ' values') + (nl ? ', ' + nl + ' later hit' + (nl === 1 ? '' : 's') : '')) + (pp.ok ? '' : ' (does not fit the layout)');
    }
    if (d[0] === 0x00 && d[1] === 0x37 && d[2] === 0x00 && d[3] === 0x00) return 'reply: the current kit, ' + (d.length - 4) + ' bytes';
    const nm = parseName(b);
    if (nm) return 'reply: name of ' + ({ 1: 'kit ', 2: 'pattern ' }[nm.type] || 'item ' + nm.type + '/') + nm.number + ': ' + (nm.name ? '"' + nm.name + '"' : 'empty');
    if (d[0] === 0x00 && d.length >= 2) return 'reply to command ' + hex([d[1]]);
    if (d[0] === 0x01 && d.length >= 2) return 'status 01 for command ' + hex([d[1]]);
    return null;
  }

  // ---------------------------------------------------------------- IK's editor's files (.unodrp kits, .unodrpt patterns)
  /*
   * IK's UNO Drum Editor saves and loads kits and patterns as files (the user's request, 2026-11-24; worked out here from the five kit
   * and four pattern files in that editor's Presets folders, and the file formats of JUCE, the library it is built with; uno-drum-utils
   * read the pattern files' bytes first). Neither holds a name: IK's editor puts the number and name in the file name ("001 My First
   * Kit.unodrp").
   * .unodrp (kit): the 74 kit bytes, exactly as the unit sends them after 00 37 00 00 (all five files fit KIT_LAYOUT).
   * .unodrpt (pattern): a JUCE ValueTree: "UNODrumPattern" 00, the number of properties (a JUCE compressed int: one byte giving the
   * number of bytes, then the value lowest byte first: 01 0D = 13), then the properties "0" to "12", each its name, 00, the value's
   * size (compressed int), 05 (a string), the string and 00, and last 00 (no children). The strings are JUCE MemoryBlock base64:
   * the number of bytes in decimal, ".", then 6 bits a character (JUCE_B64, lowest bits first). Property "0" holds LL SS (length,
   * swing); "1" to "12" the blocks of that instrument exactly as in 36 03 1i (every block, later hits too), or no bytes ("0.") when it
   * has no steps (then every block is empty).
   */
  const IK_FILE = { kit: '.unodrp', pattern: '.unodrpt' };
  const JUCE_B64 = '.ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+';
  function juceBase64(bytes) {
    let out = bytes.length + '.';
    for (let i = 0, n = Math.floor((bytes.length * 8 + 5) / 6); i < n; i++) {
      let v = 0;
      for (let b = 0; b < 6; b++) { const bit = i * 6 + b; if (bit < bytes.length * 8 && (bytes[bit >> 3] >> (bit & 7)) & 1) v |= 1 << b; }
      out += JUCE_B64[v];
    }
    return out;
  }
  function fromJuceBase64(text) {
    const m = /^(\d+)\.(.*)$/s.exec(text);
    if (!m) throw new Error('not JUCE base64: ' + JSON.stringify(text.slice(0, 20)));
    const size = +m[1], out = new Array(size).fill(0);
    if (m[2].length !== Math.floor((size * 8 + 5) / 6)) throw new Error(m[2].length + ' characters for ' + size + ' bytes');
    for (let i = 0; i < m[2].length; i++) {
      const v = JUCE_B64.indexOf(m[2][i]);
      if (v < 0) throw new Error('not JUCE base64: ' + JSON.stringify(m[2][i]));
      for (let b = 0; b < 6; b++) { const bit = i * 6 + b; if ((v >> b) & 1) { if (bit >= size * 8) throw new Error('bits beyond the size'); out[bit >> 3] |= 1 << (bit & 7); } }
    }
    return out;
  }
  const PATTERN_TREE = 'UNODrumPattern';
  /** The bytes of a .unodrp file: the 74 kit bytes (from decodeKit(...).data). */
  function encodeKitFile(data) {
    const d = decodeKit([...SYSEX_HEADER, ...REPLY.kit, ...data, 0xF7]);
    if (!d.ok) throw new Error('The kit is not as expected (' + d.problems.join('; ') + ')');
    return data.slice();
  }
  /** A .unodrp file's bytes, as decodeKit reads them. */
  function decodeKitFile(bytes) {
    const b = Array.from(bytes);
    if (b.length !== KIT_LAYOUT.length) return { ok: false, problems: [b.length + ' bytes, not ' + KIT_LAYOUT.length], notes: [], data: b, fields: [] };
    if (b.some(x => x > 0x7F)) return { ok: false, problems: ['a byte above 7F: not a kit file'], notes: [], data: b, fields: [] };
    return decodeKit([...SYSEX_HEADER, ...REPLY.kit, ...b, 0xF7]);
  }
  /** The bytes of a .unodrpt file. pat: { length, swing, parts: Map or object, instrument (1-12) -> blocks, as encodePatternBlocks }. */
  function encodePatternFile(pat) {
    const get = ii => (pat.parts instanceof Map ? pat.parts.get(ii) : pat.parts[ii]) || [];
    return patternTree(ii => ii === 0 ? lengthSwing(pat) : get(ii).some(b => b && b.length) ? encodePatternBlocks(ii, get(ii)) : []);
  }
  /** The tree of a .unodrpt file, with dataOf(ii) the bytes of property ii (0: LL SS; 1-12: the blocks, or none). */
  function patternTree(dataOf) {
    const ascii = t => Array.from(t, c => c.charCodeAt(0));
    const cint = v => { const b = []; while (v > 0) { b.push(v & 0xFF); v = Math.floor(v / 256); } return [b.length, ...b]; };
    const out = [...ascii(PATTERN_TREE), 0, ...cint(13)];
    for (let ii = 0; ii <= 12; ii++) {
      const text = juceBase64(dataOf(ii));
      out.push(...ascii(String(ii)), 0, ...cint(text.length + 2), 0x05, ...ascii(text), 0);
    }
    out.push(0); // no children
    return out;
  }
  /**
   * The .unodrpt bytes of a pattern as the unit sent it (for ARCHIVE): replies = Map(part -> the unit's reply to 37 03 ii), part 00
   * and every instrument in its instrument list. Each part's bytes go into the file exactly as the unit sent them (after the
   * instrument list); an instrument not in the list has none, as in IK's files.
   */
  function patternFileFromReplies(replies) {
    const head = decodePatternPart(replies.get(0) || []);
    if (!head.ok || head.part !== 0) throw new Error('length and swing: ' + (head.problems.join('; ') || 'not part 00'));
    for (const ii of head.instruments) if (!replies.has(ii)) throw new Error(ELEMENTS[ii - 1].name + ' was not read');
    const data = ii => Array.from(replies.get(ii)).slice(SYSEX_HEADER.length + REPLY.patternPart(ii).length + 2, -1); // after 00 37 03 ii and the list
    return patternTree(ii => ii === 0 ? data(0) : head.instruments.includes(ii) ? data(ii) : []);
  }
  /**
   * A .unodrpt file's bytes. Returns { ok, problems, length, swing, parts: Map(0-12 -> decodePatternPart result, as if the unit had
   * sent it, with the instrument list of the instruments that have steps) }.
   */
  function decodePatternFile(bytes) {
    const b = Array.from(bytes), problems = [], parts = new Map();
    const raw = new Map(), r = { ok: false, problems, parts, raw };
    let p = 0;
    const fail = t => { problems.push(t); return r; };
    const str = () => { const e = b.indexOf(0, p); if (e < 0) throw new Error('a name without its end'); const t = String.fromCharCode(...b.slice(p, e)); p = e + 1; return t; };
    const cint = () => { const n = b[p++]; if (!(n <= 4) || p + n > b.length) throw new Error('a size that does not fit'); let v = 0; for (let i = 0; i < n; i++) v += b[p++] * 2 ** (8 * i); return v; };
    try {
      if (str() !== PATTERN_TREE) return fail('not a pattern file (it does not start with ' + PATTERN_TREE + ')');
      const count = cint();
      for (let i = 0; i < count; i++) {
        const name = str(), size = cint();
        if (b[p] !== 0x05 || b[p + size - 1] !== 0x00 || p + size > b.length) return fail('property ' + JSON.stringify(name) + ' is not a string');
        raw.set(name, fromJuceBase64(String.fromCharCode(...b.slice(p + 1, p + size - 1))));
        p += size;
      }
      if (cint() !== 0) problems.push('it has children (not seen in IK\'s files)');
      if (p !== b.length) problems.push((b.length - p) + ' bytes after the end');
    } catch (e) { return fail(e.message); }
    for (let ii = 0; ii <= 12; ii++) if (!raw.has(String(ii))) problems.push('no part ' + ii);
    for (const k of raw.keys()) if (!/^(\d|1[0-2])$/.test(k)) problems.push('an unknown property ' + JSON.stringify(k));
    if (problems.length) return r;
    const withSteps = [];
    for (let ii = 1; ii <= 12; ii++) if (raw.get(String(ii)).length) withSteps.push(ii);
    const mask = patternMaskBytes(withSteps);
    for (let ii = 0; ii <= 12; ii++) {
      let data = raw.get(String(ii));
      if (ii && !data.length) data = new Array(patternBlocks(ELEMENTS[ii - 1]).length).fill(0); // no steps: every block empty
      const d = decodePatternPart([...SYSEX_HEADER, ...REPLY.patternPart(ii), ...mask, ...data, 0xF7]);
      parts.set(ii, d);
      for (const t of d.problems) problems.push((ii ? ELEMENTS[ii - 1].name : 'length and swing') + ': ' + t);
    }
    const head = parts.get(0);
    r.length = head.length; r.swing = head.swing;
    r.ok = !problems.length;
    return r;
  }
  /** IK's editor's file name: the number (3 digits), a space and the name, or the number alone when there is no name. */
  function ikFileName(n, name, kind) {
    const nm = String(name || '').replace(/[\\/:*?"<>|\x00-\x1F]/g, '_').trim();
    return String(n).padStart(3, '0') + (nm ? ' ' + nm : '') + IK_FILE[kind];
  }
  /**
   * The name in a file name made as ikFileName makes them ("042 MY BEAT.unodrpt"; a browser's " (1)" for a second copy is left out),
   * or null: no name, or not that form.
   */
  function ikFileNameName(fileName, kind) {
    const ext = IK_FILE[kind], f = String(fileName);
    if (f.slice(-ext.length).toLowerCase() !== ext) return null;
    const m = /^\d{3} (.+?)(?: \(\d+\))?$/.exec(f.slice(0, -ext.length));
    return m && m[1].trim() ? m[1].trim() : null;
  }

  // ---------------------------------------------------------------- this editor's archives (.unodrkits, .unodrpatterns)
  /*
   * ARCHIVE and RESTORE (the user's design, 2026-11-25): all 100 kits, or all 100 patterns, in one JSON file. Each item is a slot's
   * file in IK's editor's format (.unodrp / .unodrpt, as IK SAVE makes them), in standard base64, with what those files do not hold:
   * the slot and the name. "file" is the name IK SAVE would give it, so an item can be taken out as an IK file. For now RESTORE
   * needs all 100 (the user, 2026-11-25).
   *   { "format": "uno-drum-editor archive", "version": 1, "kind": "kits" | "patterns", "created": ISO time, "firmware": text,
   *     "items": [ { "slot": 1, "name": "My First Kit", "file": "001 My First Kit.unodrp", "data": base64 }, ... 100 ] }
   */
  const ARCHIVE = { format: 'uno-drum-editor archive', version: 1, ext: { kit: '.unodrkits', pattern: '.unodrpatterns' }, kind: { kit: 'kits', pattern: 'patterns' } };
  const toBase64 = bytes => btoa(String.fromCharCode(...bytes));
  function fromBase64(text) {
    if (typeof text !== 'string' || text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('not base64');
    return Array.from(atob(text), c => c.charCodeAt(0));
  }
  /** The text of an archive. items: 100 of { slot, name, bytes } (bytes: the IK file), slots 1 to 100 in order. */
  function encodeArchive(kind, items, meta = {}) {
    if (!ARCHIVE.ext[kind]) throw new Error('Unknown kind of archive: ' + kind);
    if (items.length !== 100 || items.some((it, i) => it.slot !== i + 1)) throw new Error('An archive has slots 1 to 100, in order');
    return JSON.stringify({
      format: ARCHIVE.format, version: ARCHIVE.version, kind: ARCHIVE.kind[kind], created: meta.created || new Date().toISOString(), firmware: meta.firmware || null,
      // problems: a slot whose bytes the editor could not read all of (pattern 78 on a second-hand unit, 2026-11-25: a Cowbell part with
      // a byte too many). Its data is what the unit sent, as it was; RESTORE leaves that slot alone.
      items: items.map(it => Object.assign({ slot: it.slot, name: it.name, file: ikFileName(it.slot, it.name, kind), data: toBase64(it.bytes) }, it.problems && it.problems.length ? { problems: it.problems.map(String) } : {})),
    }, null, 1) + '\n';
  }
  /**
   * An archive's text, checked as RESTORE needs it: the format, the kind, slots 1 to 100 once each, names the unit takes (up to 17
   * plain ASCII characters, or none), and every item a kit or pattern file that IK LOAD would load, except one with `problems` (what
   * the editor could not read when it was archived), which RESTORE skips. Returns { ok, problems, created, firmware, items: [{ slot,
   * name, file, bytes, decoded (decodeKitFile / decodePatternFile), skip (its problems, or null) }] by slot }.
   */
  function decodeArchive(text, kind) {
    const problems = [], r = { ok: false, problems, items: [] };
    const what = kind === 'kit' ? 'kit' : 'pattern';
    let j;
    try { j = JSON.parse(text); } catch (e) { problems.push('not an archive: it is not JSON'); return r; }
    if (!j || typeof j !== 'object' || j.format !== ARCHIVE.format) { problems.push('not an archive made by this editor'); return r; }
    if (j.version !== ARCHIVE.version) { problems.push('archive version ' + j.version + '; this editor reads version ' + ARCHIVE.version); return r; }
    if (j.kind !== ARCHIVE.kind[kind]) { problems.push('an archive of ' + j.kind + ', not of ' + ARCHIVE.kind[kind]); return r; }
    r.created = typeof j.created === 'string' ? j.created : null; r.firmware = typeof j.firmware === 'string' ? j.firmware : null;
    if (!Array.isArray(j.items)) { problems.push('it has no items'); return r; }
    if (j.items.length !== 100) problems.push(j.items.length + ' items, not 100');
    const bySlot = new Map();
    j.items.forEach((it, i) => {
      const at = it && Number.isInteger(it.slot) ? what + ' ' + it.slot : 'item ' + (i + 1);
      if (!it || !Number.isInteger(it.slot) || it.slot < 1 || it.slot > 100) { problems.push(at + ': no slot 1-100'); return; }
      if (bySlot.has(it.slot)) { problems.push(at + ': twice'); return; }
      if (typeof it.name !== 'string' || it.name.length > PATTERN_NAME_MAX || !/^[ -~]*$/.test(it.name)) problems.push(at + ': the name is not up to ' + PATTERN_NAME_MAX + ' plain ASCII characters');
      let bytes;
      try { bytes = fromBase64(it.data); } catch (e) { problems.push(at + ': its data is not base64'); return; }
      const decoded = kind === 'kit' ? decodeKitFile(bytes) : decodePatternFile(bytes);
      let skip = null;
      if ('problems' in it) {
        if (!Array.isArray(it.problems) || !it.problems.length || it.problems.some(t => typeof t !== 'string')) { problems.push(at + ': its problems are not a list of texts'); return; }
        skip = it.problems.slice();
      } else if (!decoded.ok) problems.push(at + ': not a ' + what + ' file (' + decoded.problems.join('; ') + ')');
      bySlot.set(it.slot, { slot: it.slot, name: String(it.name), file: typeof it.file === 'string' ? it.file : null, bytes, decoded, skip });
    });
    const missing = []; for (let n = 1; n <= 100; n++) if (!bySlot.has(n)) missing.push(n);
    if (missing.length && j.items.length === 100) problems.push('no ' + what + ' ' + missing.join(', '));
    r.items = [...bySlot.values()].sort((a, b) => a.slot - b.slot);
    r.ok = !problems.length && r.items.length === 100;
    return r;
  }
  /** The file name ARCHIVE gives: the local date and time, "2026-11-25_10-00-00.unodrkits". */
  function archiveFileName(d, kind) {
    const z = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + '_' + z(d.getHours()) + '-' + z(d.getMinutes()) + '-' + z(d.getSeconds()) + ARCHIVE.ext[kind];
  }

  return {
    DEFAULT_CHANNEL, SYSEX_HEADER, ELEMENTS, GLOBAL, SETTINGS, PAD_VELOCITY, UNIT_ONLY, REPLY, KIT_LAYOUT, KIT_CONFIRMED, PATTERN_BLOCKS, PATTERN_CONFIRMED, PATTERN_MASK_SEEN, PATTERN_ROWS, TRIG, trigLevel, nextTrig,
    paramFor, paramsFor, rangeOf, selectToValue, valueToSelect, selectValue, selectIndex, msg, sysex, parse, describe, hex, noteName, elementForNote,
    SONG_MAX, decodeSong, parseSongNotice, decodeKit, decodePatternPart, encodePatternBlocks, patternBlockLabel, LATE_MAX, LATE_TIMED, LATE_PLAYED, LATE_ODD, storePatternMessages, PATTERN_NAME_MAX, patternMaskInstruments, patternMaskBytes, IK_FILE, juceBase64, fromJuceBase64, encodeKitFile, decodeKitFile, encodePatternFile, decodePatternFile, patternFileFromReplies, ikFileName, ikFileNameName, ARCHIVE, encodeArchive, decodeArchive, archiveFileName, parseCurrent, parseName, parsePatternNotice, parseStoreNotice, parseKitNotice, parseSetting, parseSettingNotice, settingValueText,
  };
});
