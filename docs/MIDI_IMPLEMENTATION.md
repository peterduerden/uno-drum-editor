# UNO Drum MIDI implementation, as used by the UNO Drum Editor

_This file is generated from `js/protocol.js` by `node tools/make-docs.js`. Do not edit it by hand._

Source: IK Multimedia, **UNO Drum User Manual**, section "MIDI Implementation Chart" (version 1.0.1). The editor
sends and understands what that chart documents, the read-only firmware version query that was checked on a real unit
(firmware 1.0.3), four read-only requests and two that select a pattern or a kit, which are not in the manual but which IK's own
editor makes (see "Reading kits"), and what
a real unit was seen sending where the chart is silent or wrong (see "Seen on a real unit"). Nothing else is guessed.

## Status words

| Word | Meaning |
|---|---|
| documented | The CC number and its meaning are in the chart, and the value is used as a plain 0 to 127 number. |
| from the unit | The chart does not say how the values are encoded, but a real unit (firmware 1.0.3) was seen sending them; the Remark says what it sent. "(the chart differs)": the unit uses this CC differently from the chart. |
| checked on the unit | The unit does not send this control, but a real unit (firmware 1.0.3) acted on the values the editor sent; the Remark and "Seen on a real unit" say what was seen. |
| unconfirmed (?) | The chart names the control but does not say how its values are encoded (which CC value picks which choice, what "on" is, how 50 to 70 swing maps to 0 to 127). The editor sends a placeholder and shows a **?**. The "What the unit has sent" table on the MIDI panel records what a real unit sends, so the placeholder can be replaced by facts. |

## Channels and messages

- Default MIDI IN and OUT channel: **10** (1 to 16 selectable on the unit with ALT + RIDE pad). The editor has one setting for each direction.
- Control Change: the table below. `B<n> cc value` with `n` = channel - 1.
- Notes: the pads, see "Elements". Note On / Note Off on the unit's IN channel.
- Program Change: number 0 to 99 recalls kit 1 to 100 (`C<n> 00` is kit 1). The unit can also send it when a kit changes, and the editor follows that. To select a kit the editor does not send one: it sends `33 kk`, as IK's own editor does (see "Reading kits"). Either way the unit switches kit, but its display keeps showing the previous kit number until it shows another page and comes back (for example PATTERN, then KIT). Seen on firmware 1.0.3 (2026-11-10); IK's own editor has the same effect, so it is the unit's behaviour.
- All Notes Off: CC 123.
- MIDI clock (`F8`), Start (`FA`), Continue (`FB`), Stop (`FC`): sent by the editor's Transport; the unit follows them when its SYNC setting is USB (INT ignores them).

## Elements

Order is the unit's pad layout (top row, then bottom row). "Sound CC" selects the element's sound, values 1 to 5; on the six analog elements 1 is the analog generator.

| Element | Note (default) | Sound CC | Analog generator |
|---|---|---|---|
| Tom 1 | 41 (F2) | 87 | no |
| Tom 2 | 43 (G2) | 88 | no |
| Rim | 37 (C#2) | 86 | no |
| Cowbell | 56 (G#3) | 89 | no |
| Ride | 51 (D#3) | 90 | no |
| Cymbal | 49 (C#3) | 91 | no |
| Kick 1 | 36 (C2) | 80 | yes |
| Kick 2 | 35 (B1) | 81 | yes |
| Snare | 38, 40 (D2, E2) | 82 | yes |
| Closed HH | 42 (F#2) | 84 | yes |
| Open HH | 46 (A#2) | 85 | yes |
| Clap | 39 (D#2) | 83 | yes |

Note names follow the manual (note 36 is C2).

## Control Change table

| CC | Hex | Name | Values | Status | Remark |
|---|---|---|---|---|---|
| 7 | 07 | Output level | 0 to 100 | from the unit | chart: Channel Volume (MSB) = "Output Level"; the unit's VOLUME knob, the master volume; it sends 0 to 100 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10, and 2026-11-09). It cannot be read from the unit: it is not in the kit, and none of setup parameters 00-7F (22 00 pp) changed between VOLUME at 0 and at 100 (checked on a unit, 2026-11-19). So it is not known until VOLUME is turned on the unit (which sends CC 7) or it is set here |
| 9 | 09 | Swing | 50 to 70 | from the unit | chart: "Swing Amount"; the unit sends 50 to 70, the swing it shows (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 12 | 0C | Division | 4 choices: 3 4 (8th triplet) = 0, 6 8 (16th triplet) = 1, 16 (16th) = 2, 32 (32nd) = 3 | from the unit | chart: "Sequencer Division"; the unit sends 0 to 3 for what its display shows as 3 4, 6 8, 16 and 32 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); in brackets the manual's names, which it lists in the same order |
| 13 | 0D | Pattern length | 0 to 63 (the unit shows 1 to 64) | from the unit | chart: "Pattern Length (max 64)"; the unit sends 0 to 63 for the lengths 1 to 64 steps it shows (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); the knob shows the length, as the unit does |
| 17 | 11 | Compressor | 0 to 127 | documented | chart: General Purpose Controller 2 = "Compressor Amount"; stored in a kit |
| 18 | 12 | Drive | 0 to 127 | documented | chart: General Purpose Controller 3 = "Drive Amount"; stored in a kit |
| 20 | 14 | Kick 1 Level | 0 to 127 | documented |  |
| 21 | 15 | Kick 1 Tune | 0 to 127 | documented |  |
| 22 | 16 | Kick 1 Snap | 0 to 127 | documented |  |
| 23 | 17 | Kick 1 Decay | 0 to 127 | documented |  |
| 24 | 18 | Kick 1 FM Tune | 0 to 127 | documented |  |
| 25 | 19 | Kick 1 FM Amount | 0 to 127 | documented |  |
| 26 | 1A | Kick 1 Sweep Time | 0 to 127 | documented |  |
| 27 | 1B | Kick 2 Level | 0 to 127 | documented |  |
| 28 | 1C | Kick 2 Tune | 0 to 127 | documented |  |
| 29 | 1D | Kick 2 Snap | 0 to 127 | documented |  |
| 30 | 1E | Kick 2 Decay | 0 to 127 | documented |  |
| 31 | 1F | Snare Level | 0 to 127 | documented |  |
| 32 | 20 | Snare Tune | 0 to 127 | documented |  |
| 33 | 21 | Snare Snap | 0 to 127 | documented |  |
| 34 | 22 | Snare Decay | 0 to 127 | documented |  |
| 35 | 23 | Snare LPF | 0 to 127 | documented |  |
| 36 | 24 | Clap Level | 0 to 127 | from the unit (the chart differs) | the chart lists Clap Level as CC 37; the unit sends it on CC 36, with every sound, and changes the clap's volume when the editor sends it (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 37 | 25 | Clap Tune | 0 to 127 | from the unit (the chart differs) | the chart calls CC 37 "Clap Level"; the unit uses it for the Tune of a PCM clap sound: it sends 0 to 127 when that knob is turned with a PCM sound (with the analog sound the knob does nothing), and changes the pitch when the editor sends it (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); during a stutter of type 7 (Tune UP) the unit sent it, 0 to 127, with the analog sound too, and the analog clap's pitch did not change |
| 38 | 26 | Clap Decay | 8 choices: 0 = 0, 1 = 16, 2 = 32, 3 = 48, 4 = 64, 5 = 80, 6 = 96, 7 = 112 | from the unit | chart: "8 selections"; with the analog sound the unit sends 0, 16, 32 ... 112 and shows them as 0 to 7 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 39 | 27 | Closed HH Level | 0 to 127 | documented |  |
| 40 | 28 | Closed HH Tune | 4 choices: 1 = 0, 2 = 32, 3 = 64, 4 = 96 | from the unit | chart: "4 selections"; with the analog sound the unit shows 1 to 4 and sends 0, 32, 64 and 96 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); it takes any value, though: a Tune stutter (type 7 or 8) sends it every value from 0 to 127 with the analog sound, and the pitch goes through the 4 steps |
| 41 | 29 | Closed HH Decay | 0 to 127 | documented |  |
| 42 | 2A | Open HH Level | 0 to 127 | documented |  |
| 43 | 2B | Open HH Tune | 4 choices: 1 = 0, 2 = 32, 3 = 64, 4 = 96 | from the unit | chart: "4 selections"; with the analog sound the unit shows 1 to 4 and sends 0, 32, 64 and 96 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); it takes any value, though: a Tune stutter (type 7 or 8) sends it every value from 0 to 127 with the analog sound, and the pitch goes through the 4 steps |
| 44 | 2C | Open HH Decay | 0 to 127 | documented |  |
| 45 | 2D | Rim Level | 0 to 127 | documented |  |
| 46 | 2E | Rim Tune | 0 to 127 | documented |  |
| 47 | 2F | Rim Decay | 0 to 127 | documented |  |
| 48 | 30 | Tom 1 Level | 0 to 127 | documented |  |
| 49 | 31 | Tom 1 Tune | 0 to 127 | documented |  |
| 50 | 32 | Tom 1 Decay | 0 to 127 | documented |  |
| 51 | 33 | Tom 2 Level | 0 to 127 | documented |  |
| 52 | 34 | Tom 2 Tune | 0 to 127 | documented |  |
| 53 | 35 | Tom 2 Decay | 0 to 127 | documented |  |
| 54 | 36 | Cowbell Level | 0 to 127 | documented |  |
| 55 | 37 | Cowbell Tune | 0 to 127 | documented |  |
| 56 | 38 | Cowbell Decay | 0 to 127 | documented |  |
| 57 | 39 | Ride Level | 0 to 127 | documented |  |
| 58 | 3A | Ride Tune | 0 to 127 | documented |  |
| 59 | 3B | Ride Decay | 0 to 127 | documented |  |
| 60 | 3C | Cymbal Level | 0 to 127 | documented |  |
| 61 | 3D | Cymbal Tune | 0 to 127 | documented |  |
| 62 | 3E | Cymbal Decay | 0 to 127 | documented |  |
| 70 | 46 | Stutter type | 10 choices: 1: Loop 8 = 0, 2: Loop 4 = 1, 3: Loop triplets 1 = 2, 4: Loop triplets 2 = 3, 5: Fill style 1 = 4, 6: Fill style 2 = 5, 7: Tune UP = 6, 8: Tune DOWN = 7, 9: Madness 1 = 8, 10: Madness 2 = 9 | from the unit | chart: "Stutter Type (10 selections)"; the unit sends 0 to 9 for the types it shows as 1 to 10 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); in brackets what each type is (found on the unit by the user, 2026-11-10) |
| 71 | 47 | Stutter amount | 1 to 12 (stutter types 1 to 8); 50 to 100 (stutter types 9 and 10) | from the unit | the unit sends 1 to 12 with stutter types 1 to 8 and 50 to 100 with types 9 and 10, the amount it shows (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); with types 1 to 8 it is how many sounds the stutter applies to (1 is Kick 1, 2 is Kick 1 and Kick 2, 3 is Kick 1, Kick 2 and Snare, and so on up to 12, all 12 sounds), with types 9 and 10 the percentage of the steps that get a random velocity, decay and tune, independently of the loop (found on the unit by the user, 2026-11-10); the knob's range follows the stutter type, and is 1 to 12 while the type is not known |
| 72 | 48 | Stutter | on / off | checked on the unit | chart: "Stutter ON/OFF"; the stutter button on the unit is momentary; the unit did not send this CC when the control was used on the unit (seen on a UNO Drum, firmware 1.0.3, 2026-11-10), but it acts on it: 127 starts the stutter and 0 ends it; while a stutter that changes the Tune runs, the unit sends the changing Tune of every sound it applies to (so the Tune knobs move), and their own values again when it ends |
| 73 | 49 | Roll type | 8 choices: 8 = 0, 3/4 = 1, 16 = 2, 32 = 3, F1 = 4, F2 = 5, F3 = 6, F4 = 7 | from the unit | chart: "Roll Type"; the unit sends 0 to 7 for what its display shows as 8, 3 4, 16, 32, F1, F2, F3 and F4 while ROLL is held and DATA turned (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); in brackets the manual's names: 4 roll types, then 4 fills |
| 74 | 4A | Roll | on / off | checked on the unit | chart: "Roll ON/OFF"; the unit did not send this CC when the control was used on the unit (seen on a UNO Drum, firmware 1.0.3, 2026-11-10), but it acts on it: 127 starts a roll and 0 ends it |
| 75 | 4B | Pad double velocity | on / off | checked on the unit | chart: "Pad Double Velocity ON/OFF"; when on, the upper half of each pad sends velocity 127 and the lower half 80 (seen on a real unit; the manual says 100); off is the default and a tap anywhere sends 127; the unit did not send this CC when the control was used on the unit (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 76 | 4C | Metronome | 3 choices: OFF, ON, PLY | unconfirmed (?) | chart: "Metronome ON/OFF/PLAY"; the unit did not send this CC when the control was used on the unit (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 77 | 4D | Pad note length | 0 to 127 | checked on the unit | chart: "Pad Note Length"; the unit did not send this CC when the control was used on the unit (seen on a UNO Drum, firmware 1.0.3, 2026-11-10) |
| 80 | 50 | Kick 1 sound | 1 to 5 | documented |  |
| 81 | 51 | Kick 2 sound | 1 to 5 | documented |  |
| 82 | 52 | Snare sound | 1 to 5 | documented |  |
| 83 | 53 | Clap sound | 1 to 5 | documented |  |
| 84 | 54 | Closed HH sound | 1 to 5 | documented |  |
| 85 | 55 | Open HH sound | 1 to 5 | documented |  |
| 86 | 56 | Rim sound | 1 to 5 | documented |  |
| 87 | 57 | Tom 1 sound | 1 to 5 | documented |  |
| 88 | 58 | Tom 2 sound | 1 to 5 | documented |  |
| 89 | 59 | Cowbell sound | 1 to 5 | documented |  |
| 90 | 5A | Ride sound | 1 to 5 | documented |  |
| 91 | 5B | Cymbal sound | 1 to 5 | documented |  |

55 element controls and 14 global controls, 69 Control Change numbers in all: the chart's 68, and CC 36, which the chart does not list (see "Seen on a real unit"). CC 123 (All Notes Off) is separate.

### PCM sounds on analog elements

Sounds 2 to 5 of an analog element are PCM samples, which have Level, Tune and Decay (manual section 3.1). The chart lists one CC per name per element, so the editor assumes that Level, Tune and Decay of a PCM sound use the same CCs as the analog version of that element, and shows them with a **?** while a PCM sound is selected, except where a real unit was seen doing it:

- Kick 1 Tune (CC 21): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Kick 1 Decay (CC 23): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Kick 2 Tune (CC 28): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Kick 2 Decay (CC 30): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Snare Tune (CC 32): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Snare Decay (CC 34): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Closed HH Tune (CC 40): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Closed HH Decay (CC 41): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Open HH Tune (CC 43): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Open HH Decay (CC 44): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Clap Level (CC 36): with a PCM sound the unit sends CC 36 too (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Clap Decay (CC 38): with a PCM sound the unit sends 0 to 127 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- Clap Tune (CC 37): only with a PCM sound; the chart calls CC 37 "Clap Level"; the unit uses it for the Tune of a PCM clap sound: it sends 0 to 127 when that knob is turned with a PCM sound (with the analog sound the knob does nothing), and changes the pitch when the editor sends it (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); during a stutter of type 7 (Tune UP) the unit sent it, 0 to 127, with the analog sound too, and the analog clap's pitch did not change.

The CCs of the top-row elements are not affected: all five of their sounds are PCM and the chart lists exactly Level, Tune and Decay for them.

A value stays while a sound that does not use it is selected, and the kit keeps it: on the unit the Clap Tune set with sound 2 was still there after switching to An and then to sound 3 (2026-11-10). The analog and PCM sounds of an element share one Tune and one Decay byte in the kit, so the value carries over both ways: a hi-hat Tune set to step 4 with the analog sound (96) started at 96 when it was turned after switching to a PCM sound, and a Clap Decay of 16 set with a PCM sound went on to step 2 when the knob was turned clockwise after switching to An (16 is step 1). So a kit can hold a value set with a PCM sound (0 to 127) while the analog sound is selected, which uses only a few steps. The editor shows such a value on the step below it, with "(not a step)" and the raw value beside it. That is what the unit does with the Clap Decay: a Decay of 0-15 set with a PCM sound is step 0 once the analog sound is chosen, 16-31 step 1, 32-47 step 2, and so on (seen on a UNO Drum, firmware 1.0.3, 2026-11-10). The hi-hat Tune (steps of 32) sounded the same: during a Tune stutter, which sends every value from 0 to 127, the pitch went through the 4 steps in bands of 32: 0-31 step 1, 32-63 step 2, 64-95 step 3, 96-127 step 4 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10, as far as could be heard; the stutter moves in steps of 8, so the exact edges were not measured).

### Placeholder encoding of choices

A choice whose values the unit was seen sending (listed with "=" in the table) is sent with exactly that value. A value received between two of them (a kit can hold one) is shown on the last choice it reaches, with the raw value beside it.

For a choice whose values are not known (Metronome) the editor sends the middle of the n-th equal band of 0 to 127: `round((index + 0.5) * 128 / n)`, and reads a received value back as `floor(value * n / 128)`. For 3 choices that is 21, 64, 107. It is a placeholder, shown with its raw value next to the control.

### Pad velocity

With Pad double velocity (CC 75) off, which the manual says is the default, a pad sends Note On velocity **127** wherever it is tapped. With it on, every pad is split in two by a thin line: the upper half sends **127** and the lower half **80**. The 80 was seen on a real unit (firmware 1.0.3, 2026-11-09: `99 26 50` for a tap on the lower half of the Snare pad, `99 26 7F` for the upper half). The manual says the lower half sends 100, so the manual and the unit disagree and the editor follows the unit. The editor's own pads behave the same way; there is no velocity slider.

## Seen on a real unit

The user turned every control on their UNO Drum (firmware 1.0.3, 2026-11-10) with the editor's MIDI monitor open. Where that showed
something the chart does not say, the editor follows the unit:

- CC 36, Clap Level: the chart lists Clap Level as CC 37; the unit sends it on CC 36, with every sound, and changes the clap's volume when the editor sends it (seen on a UNO Drum, firmware 1.0.3, 2026-11-10).
- CC 37, Clap Tune: the chart calls CC 37 "Clap Level"; the unit uses it for the Tune of a PCM clap sound: it sends 0 to 127 when that knob is turned with a PCM sound (with the analog sound the knob does nothing), and changes the pitch when the editor sends it (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); during a stutter of type 7 (Tune UP) the unit sent it, 0 to 127, with the analog sound too, and the analog clap's pitch did not change.
- The value encodings marked "from the unit" in the table above.
- These CCs were not sent by the unit when their control was used on it: 72 (Stutter), 74 (Roll), 75 (Pad double velocity), 76 (Metronome), 77 (Pad note length). The editor still sends them as the chart says.
- CC 72, Stutter: the unit acts on it all the same; 127 from the editor turned the stutter on and 0 turned it off (seen on a UNO Drum, firmware 1.0.3, 2026-11-10). While a stutter runs the unit sends the Tune values it changes. With type 7 (Tune UP) and amount 12 the Tune knobs of all 12 elements in the editor climbed from 0 to 127 over 8 pattern steps, and so twice in a 16-step pattern. With type 8 (Tune DOWN) the unit sent the Tune CC of all 12 elements (21, 28, 32, 37, 40, 43, 46, 49, 52, 55, 58, 61), all with the same value, about every 60 ms (twice per pattern step), going down in steps of 8 (25, 16, 8, 0 in the log), which covers 0 to 127 in 8 pattern steps. Both include CC 37, 40 and 43 while the Clap and hi-hats had their analog sound. After the 0, within 10 ms, it sent each element a value of its own (Tom 1 127, Tom 2 127, Rim 39, Cowbell 64, Ride 119, Cymbal 64, Kick 1 50, Kick 2 56, Snare 82, Closed HH 96, Open HH 64, Clap 127): apparently the kit's values put back as the stutter ended (Tom 1 Tune got 127 at the end of an earlier stutter too). The editor follows all of these, so its Tune knobs move during a stutter and end on those values. Whether a value other than 127 also counts as on is not checked.
- CC 74, Roll: the unit acts on it all the same; when the editor sent 127 the unit played the Cymbal (note 49) about every 120 ms until the editor sent 0 (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); why the Cymbal, and whether a value other than 127 also counts as on, is not checked.
- CC 75, Pad double velocity: the unit acts on it all the same; CC 75 = 127 from the editor switched it on and 0 switched it off: the unit then answered 22 00 0E with 01 and 00 (the user's monitor, 2026-11-15). The unit stores it as setup parameter 0E (00 / 01) and reports a change made on it with 27 00 0E vv, not with CC 75. Whether a value other than 127 also counts as on is not checked.
- CC 77, Pad note length: the unit acts on it all the same; with a pattern playing, CC 77 = 1, 32, 64, 96 and 127 from the editor made the unit send each Note Off about 1, 32, 64, 99 and 125 ms after its Note On (120 BPM), and 64 gave the same at 60 BPM: a fixed time, about 1 ms per step; 0 holds each note until that note plays again (the user's monitor, 2026-11-15).
- Whether the unit acts on the others when the editor sends them is not checked yet: 76 (Metronome).
- Humanize: goes 0 to 127 on the unit but sends no CC (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); the chart does not list it. The editor has no control for it.
- PAGE (>): on a pattern longer than 16 steps, shows steps 17 to 32, 33 to 48 and 49 to 64 on pages 2 to 4 of the 16 step buttons; it sends no MIDI (seen on a UNO Drum, firmware 1.0.3, 2026-11-10); the chart does not list it. The editor has no control for it.

## System Exclusive

Every message starts `F0 00 21 1A 02 02` and ends `F7`.

| Message | Bytes | Status |
|---|---|---|
| Version query | `F0 00 21 1A 02 02 12 F7` | read-only; the reply on firmware 1.0.3 was `F0 00 21 1A 02 02 00 12 01 "01.03 ##.## ##.##" 00 F7` (shown by the editor exactly as received). The editor works only with firmware 1.0.3: if the first word of the reply is not `01.03`, it sends nothing else to the unit (no reads, settings, notes or CCs) until a unit with 1.0.3 is connected |
| Enter Setup Mode | `F0 00 21 1A 02 02 11 01 7F F7` | documented; must be sent before any setting below; a real unit acknowledges it with `00 11`, and each setting with `00 21` |
| Enter Setup Mode, 05 | `F0 00 21 1A 02 02 11 01 05 F7` | not in the manual; what IK's editor sends before each tempo write (USB capture, 2026-11-14); acknowledged with `00 11` |
| Program Change receive OFF / ON | `F0 00 21 1A 02 02 21 00 06 00 F7` / `F0 00 21 1A 02 02 21 00 06 01 F7` | documented, and IK's editor writes the same setting; default ON; what the unit shows or does is not described |
| Program Change send OFF / ON | `F0 00 21 1A 02 02 21 00 08 00 F7` / `F0 00 21 1A 02 02 21 00 08 01 F7` | documented, and IK's editor writes the same setting; default ON; what the unit shows or does is not described |
| MIDI Soft Thru OFF / ON | `F0 00 21 1A 02 02 21 00 02 00 F7` / `F0 00 21 1A 02 02 21 00 02 01 F7` | from IK's editor, not the manual (the manual says `21 00 07`): the manual's table says setting 07, but IK's own editor writes setting 02 for its MIDI SOFT THRU switch and reads 02 when it starts; on the unit they are separate settings: setting 07 to off, and later to on, did not change what IK's editor showed (firmware 1.0.3, 2026-11-11). The editor follows IK's editor. Whether either one switches the thru itself (MIDI IN socket to MIDI OUT) has not been checked |
| MIDI Interface Mode OFF / ON | `F0 00 21 1A 02 02 21 00 0B 00 F7` / `F0 00 21 1A 02 02 21 00 0B 01 F7` | documented, and IK's editor writes the same setting; default ON; what the unit shows or does is not described |
| Sync mode INTERNAL / USB / EXTERNAL | `F0 00 21 1A 02 02 21 00 0C 00 F7` / `F0 00 21 1A 02 02 21 00 0C 01 F7` / `F0 00 21 1A 02 02 21 00 0C 02 F7` | not in the manual's SysEx list (on the unit: hold ALT, press the CYMBAL pad, turn the data encoder). IK's editor reads it as setup parameter 0C when it starts; the unit's display shows 1 INT, 2 USB and 3 EXT (the 2.5 mm TRS MIDI sockets) for 00, 01 and 02 (the user, 2026-11-11; it fits both USB captures); the editor writes it the same way as the settings above (the user's decision, 2026-11-14) |
| Tempo 30 to 299 BPM | `F0 00 21 1A 02 02 21 20 18 hi lo F7` (e.g. 123 = `00 7B`), after Enter Setup Mode 05 | not in the manual's SysEx list; IK's own editor writes it this way (after 11 01 05) when its tempo is dragged, and the unit reports a turn of its Tempo knob as 27 20 18 hi lo (BPM = hi × 128 + lo). Not stored in patterns; value = hi × 128 + lo; the editor writes it as IK's editor does (the user's decision, 2026-11-14) |
| Tempo knob lock OFF / ON | `F0 00 21 1A 02 02 21 00 14 00 F7` / `F0 00 21 1A 02 02 21 00 14 01 F7` | not in the manual's SysEx list (on the unit: hold ALT and press TAP TEMPO; when locked the knob shows LCK and works only while TAP TEMPO is held). The unit reports it with 27 00 14 vv; writing it with 21 00 14 vv is not seen in IK's editor; the editor writes it the same way as the settings above (the user's decision, 2026-11-14) |
| Unit listens on channel 1 / 2 / 3 / 4 / 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 13 / 14 / 15 / 16 | `F0 00 21 1A 02 02 21 00 03 00 F7` / `F0 00 21 1A 02 02 21 00 03 01 F7` / `F0 00 21 1A 02 02 21 00 03 02 F7` / `F0 00 21 1A 02 02 21 00 03 03 F7` / `F0 00 21 1A 02 02 21 00 03 04 F7` / `F0 00 21 1A 02 02 21 00 03 05 F7` / `F0 00 21 1A 02 02 21 00 03 06 F7` / `F0 00 21 1A 02 02 21 00 03 07 F7` / `F0 00 21 1A 02 02 21 00 03 08 F7` / `F0 00 21 1A 02 02 21 00 03 09 F7` / `F0 00 21 1A 02 02 21 00 03 0A F7` / `F0 00 21 1A 02 02 21 00 03 0B F7` / `F0 00 21 1A 02 02 21 00 03 0C F7` / `F0 00 21 1A 02 02 21 00 03 0D F7` / `F0 00 21 1A 02 02 21 00 03 0E F7` / `F0 00 21 1A 02 02 21 00 03 0F F7` | the unit's MIDI IN channel (on the unit: ALT + RIDE, “i”), counted from 0; the unit sends 27 00 03 vv when it is changed on it. Writing it with 21 00 03 vv is not seen in IK's editor, but the unit takes it (checked on a unit, 2026-11-14); the unit's answer to 22 00 03 is not the channel (7B), so it cannot be read; the editor writes it the same way as the settings above (the user's decision, 2026-11-14) |
| Unit sends on channel 1 / 2 / 3 / 4 / 5 / 6 / 7 / 8 / 9 / 10 / 11 / 12 / 13 / 14 / 15 / 16 | `F0 00 21 1A 02 02 21 00 04 00 F7` / `F0 00 21 1A 02 02 21 00 04 01 F7` / `F0 00 21 1A 02 02 21 00 04 02 F7` / `F0 00 21 1A 02 02 21 00 04 03 F7` / `F0 00 21 1A 02 02 21 00 04 04 F7` / `F0 00 21 1A 02 02 21 00 04 05 F7` / `F0 00 21 1A 02 02 21 00 04 06 F7` / `F0 00 21 1A 02 02 21 00 04 07 F7` / `F0 00 21 1A 02 02 21 00 04 08 F7` / `F0 00 21 1A 02 02 21 00 04 09 F7` / `F0 00 21 1A 02 02 21 00 04 0A F7` / `F0 00 21 1A 02 02 21 00 04 0B F7` / `F0 00 21 1A 02 02 21 00 04 0C F7` / `F0 00 21 1A 02 02 21 00 04 0D F7` / `F0 00 21 1A 02 02 21 00 04 0E F7` / `F0 00 21 1A 02 02 21 00 04 0F F7` | the unit's MIDI OUT channel (on the unit: ALT + RIDE, “o”), counted from 0; the unit sends 27 00 04 vv when it is changed on it. Writing it with 21 00 04 vv is not seen in IK's editor, but the unit takes it (checked on a unit, 2026-11-14); the unit's answer to 22 00 04 is not the channel (00 on a unit sending on 10), so it cannot be read; the editor writes it the same way as the settings above (the user's decision, 2026-11-14) |
| Read a setting (06, 08, 02, 0B, 0C, 14, 18, 0E, 0D, 0F or 13) | `F0 00 21 1A 02 02 22 00 pp F7` | not in the manual; IK's editor reads all five this way when it starts, without Enter Setup Mode; read-only; reply `00 22 00 pp vv` (00 = OFF, 01 = ON; for Sync mode the option), and for the tempo (18) `00 22 20 18 hi lo` (as uno-drum-utils lists it). The editor reads them on Connect and after each change; 0E is Pad double velocity, 0D the Metronome (00 OFF, 01 ON, 02 PLY) and 0F the Pad note length (0 to 127), as uno-drum-utils lists them; the editor writes those three with their CCs (75, 76 and 77, as the chart says) and then reads them back. 13 is the sequencer's Division (00 to 03 = 3 4, 6 8, 16, 32, as CC 12), as uno-drum-utils lists it: global, not stored in a pattern; the editor reads it on Connect for the pattern grid's beat lines and changes it only with CC 12. The unit keeps them when switched off (checked by the user, 2026-11-14), except the tempo, which it keeps only while the Tempo knob lock is ON |
| Setting changed (from the unit) | `F0 00 21 1A 02 02 27 00 pp vv F7`, or for the tempo `27 20 18 hi lo` | not in the manual; seen for song mode (`27 00 15 01`), Sync mode, the MIDI channels, the Tempo knob lock, and the Tempo knob (2026-11-12 to 2026-11-14); the editor follows them |
| Current kit and pattern | `F0 00 21 1A 02 02 14 F7` | not in the manual; IK's editor uses it; read-only; see below |
| Current kit | `F0 00 21 1A 02 02 37 00 00 F7` | not in the manual; IK's editor uses it; read-only; see below |
| Name of kit kk (1 to 100) | `F0 00 21 1A 02 02 29 01 kk 00 F7` | not in the manual; IK's editor uses it; read-only; see below |
| Name of pattern pp (1 to 100) | `F0 00 21 1A 02 02 29 02 pp 00 F7` | not in the manual; IK's editor uses it; read-only; see below |
| Store the pattern into slot pp (1 to 100) | `F0 00 21 1A 02 02 11 01 0A F7`, then `F0 00 21 1A 02 02 28 03 pp xx ... F7` for each part and `F0 00 21 1A 02 02 28 02 pp 00 name F7` | not in the manual; IK's editor uses it (STORE); writes to the unit's memory; sent only from the STORE dialog; see below |
| Store the current kit into slot kk (1 to 100) | `F0 00 21 1A 02 02 11 01 0A F7`, then `F0 00 21 1A 02 02 28 00 kk 00` + the 74 kit bytes as read + `F7` and `F0 00 21 1A 02 02 28 01 kk 00 name F7` | not in the manual; IK's editor uses it (USB capture, 2026-11-19): see below |
| Set the length and swing of the pattern being edited | `F0 00 21 1A 02 02 36 03 10 LL SS F7` | not in the manual; IK's editor sends it for CLEAR PATTERN (16 and 50; USB capture, 2026-11-19) |
| Change instrument ii (01 to 0C) of the pattern being edited | `F0 00 21 1A 02 02 36 03 1i ... F7` (1i = 10 + ii, then every block of that instrument) | not in the manual; IK's editor uses it; changes the pattern being edited, not the stored one; see below |
| Selected pattern, part ii (00, or instrument 01 to 0C) | `F0 00 21 1A 02 02 37 03 ii F7` | not in the manual; IK's editor uses it; read-only; see below |
| Select pattern pp (1 to 100) | `F0 00 21 1A 02 02 35 00 pp F7` | not in the manual; IK's editor uses it; changes the selected pattern, not the memory; see below |
| Select kit kk (1 to 100) | `F0 00 21 1A 02 02 33 kk F7` | not in the manual (its way is a Program Change); IK's editor uses it; changes the selected kit, not the memory; see below |

Nothing related to firmware update is implemented, and a test guards that.

## Reading kits (not in the manual; as IK's editor does it)

IK's manuals document no way to read a kit, but these are the requests IK's own editor makes: USB captures of it starting up
(firmware 1.0.3, 2026-11-11) show it sending exactly these three, the name request for kits 1 to 101. So this is how IK does it.
The requests and the layout of the reply were first described by the community project
**[uno-drum-utils](https://github.com/mungewell/uno-drum-utils)** (its README.md and decode_kit.py), which worked them out by reverse engineering. The replies were checked
against a capture from a real unit (firmware 1.0.3, 2026-11-09) made while IK's own editor started up: the kit reply had
exactly this layout, with every byte that must be 00 in its place. That capture shows only what the unit sent. All three only
read; nothing on the unit is changed.

The same unit then answered all three when this editor sent them (2026-11-09). With the unit on kit 3, the current-kit reply said
kit 3, the kit reply had this layout, and the name was the one IK's editor had read for kit 3 (on 2026-11-10, with the unit on kit 10
and pattern 10, the reply said kit 10, pattern 10). After knobs were turned on the unit,
the next kit reply held the new values (the kit as it is at that moment, not only as stored), and only the bytes of those knobs had
changed. A byte marked "yes" under "Confirmed on a unit" below held exactly the value the unit had just sent for its control. The
meaning of every other byte is still uno-drum-utils' alone.

- The editor reads the kit after connecting, after a kit change (if the unit answered before, or acknowledged the change) and
  when "Read the kit again" (MIDI panel) is pressed: first the current kit and pattern, then the kit, then that kit's name.
- When connecting, after the current kit, the editor reads the names of kits 1 to 100 with the name request, in turn, and then
  those of patterns 1 to 100 with `29 02 pp 00`, as IK's editor does when it starts. Like it, it waits for each reply and sends
  the next request about 10 ms later (in the capture the unit took about 30 ms to answer each, so each list takes about 4
  seconds). IK's editor then also asks for a kit 101 and a pattern 101, which the unit refuses (status `01`); this editor asks
  for 1 to 100 only. IK's editor reads no names when the kit or the pattern changes, and neither does this editor (apart from
  the current kit's, with every kit read). A refusal or a missing reply stops that list there. The names are kept for the
  session only.
- Choosing a pattern sends `35 00 pp` (pattern 1 to 100), as IK's editor does to select one; uno-drum-utils lists it too. In a USB
  capture of IK's editor changing pattern three times (2 -> 3 -> 1, firmware 1.0.3, 2026-11-12) the unit answered `00 35` within
  about 1 ms and, about 220 ms later each time, sent `34 00 pp pp` with the new pattern; when the pattern was already selected
  (2026-11-11) there was no `34`. In song mode the unit sent `34 00 pp 62` at the start of every pattern of the song (pp = that
  pattern, `62` = 98 = the pattern selected before throughout). For a pattern change made on the unit itself (3 -> 2, this
  editor's monitor, 2026-11-13) it sent `34 00 03 02` at once and `34 00 02 02` about 200 ms later. The editor follows a `34`
  whose two numbers are the same.
- Choosing a kit sends `33 kk` (kit 1 to 100), as IK's editor does to select one; it sends no Program Change. uno-drum-utils lists
  it too. In USB captures of IK's editor (firmware 1.0.3; four kit changes on 2026-11-11, one on 2026-11-12) the unit answered
  `00 33` within about 1 ms, with `32 kk kk` (the kit now selected) in the same USB transfer, also when that kit was already
  selected; IK's editor then read the kit 10 to 15 ms later. uno-drum-utils also saw a `32` for the kit selected before, ahead
  of the `00 33`; that has not been seen here. The editor reads the kit 50 ms after the `00 33` or a `32`, so that quick steps
  through the list end in one reading, and follows a `32` whose two numbers are the same, also one it did not cause.
- Tried with this editor on a UNO Drum with firmware 1.0.3 (2026-11-13), with Program Change send and receive off: `33` still
  selected the kit (`00 33`, `32 kk kk`, and the `14` read then gave that kit), and when the kit was changed on the unit itself
  the unit sent `32 kk kk` for each step (3, 4, 5, 6) and nothing else, no Program Change. IK's editor, open on the same port,
  read the kit (`37 00 00`) right after each of those notices: that is how it follows kit changes made on the unit.
- Replies start with the header, then `00` (status), the command and its arguments echoed back. A reply with status `01`
  (seen in the capture) is taken as a refusal.
- Current kit and pattern: reply data `02 00 pp 02 kk`: pattern `pp`, kit `kk`, both 1 to 100 as on the unit's display.
- Name: reply data `01 kk 01` (kit `kk`) or `02 pp 01` (pattern `pp`) and 32 bytes of ASCII padded with `00` (all `00` when
  it has no name).
- Kit: the reply data is 74 bytes, laid out as below. A reply of another length, or with any of the 15 bytes marked "always 00" not 00, is shown on the MIDI panel but not used.
  Sound bytes: the six top-row elements store 1 to 5; the six analog elements store 0 to 4, where 0 is the analog generator, so
  the editor's sound number (the CC value) is the byte plus one. Every other byte is used as the CC value of its control.

| Byte | Meaning (uno-drum-utils) | Used as | Confirmed on a unit |
|---|---|---|---|
| 0 | Tom 1 sound (1-5) | CC 87 | yes (firmware 1.0.3, 2026-11-09) |
| 1 | Tom 2 sound (1-5) | CC 88 |  |
| 2 | Rim sound (1-5) | CC 86 |  |
| 3 | Cowbell sound (1-5) | CC 89 |  |
| 4 | Ride sound (1-5) | CC 90 |  |
| 5 | Cymbal sound (1-5) | CC 91 |  |
| 6 | Kick 1 sound (0 = analog, 1-4 = sounds 2-5) | CC 80 (byte + 1) |  |
| 7 | Kick 2 sound (0 = analog, 1-4 = sounds 2-5) | CC 81 (byte + 1) |  |
| 8 | Snare sound (0 = analog, 1-4 = sounds 2-5) | CC 82 (byte + 1) |  |
| 9 | Closed HH sound (0 = analog, 1-4 = sounds 2-5) | CC 84 (byte + 1) |  |
| 10 | Open HH sound (0 = analog, 1-4 = sounds 2-5) | CC 85 (byte + 1) |  |
| 11 | Clap sound (0 = analog, 1-4 = sounds 2-5) | CC 83 (byte + 1) |  |
| 12 | always 00 |  |  |
| 13 | always 00 |  |  |
| 14 | Tom 1 Level | CC 48 | yes (firmware 1.0.3, 2026-11-09) |
| 15 | Tom 1 Tune | CC 49 | yes (firmware 1.0.3, 2026-11-09) |
| 16 | Tom 1 Decay | CC 50 | yes (firmware 1.0.3, 2026-11-09) |
| 17 | always 00 |  |  |
| 18 | Tom 2 Level | CC 51 |  |
| 19 | Tom 2 Tune | CC 52 |  |
| 20 | Tom 2 Decay | CC 53 |  |
| 21 | always 00 |  |  |
| 22 | Rim Level | CC 45 |  |
| 23 | Rim Tune | CC 46 |  |
| 24 | Rim Decay | CC 47 |  |
| 25 | always 00 |  |  |
| 26 | Cowbell Level | CC 54 |  |
| 27 | Cowbell Tune | CC 55 |  |
| 28 | Cowbell Decay | CC 56 |  |
| 29 | always 00 |  |  |
| 30 | Ride Level | CC 57 |  |
| 31 | Ride Tune | CC 58 |  |
| 32 | Ride Decay | CC 59 |  |
| 33 | always 00 |  |  |
| 34 | Cymbal Level | CC 60 |  |
| 35 | Cymbal Tune | CC 61 |  |
| 36 | Cymbal Decay | CC 62 |  |
| 37 | always 00 |  |  |
| 38 | Kick 1 Level | CC 20 | yes (firmware 1.0.3, 2026-11-09) |
| 39 | Kick 1 Tune | CC 21 | yes (firmware 1.0.3, 2026-11-09) |
| 40 | Kick 1 Snap | CC 22 | yes (firmware 1.0.3, 2026-11-09) |
| 41 | Kick 1 Decay | CC 23 | yes (firmware 1.0.3, 2026-11-09) |
| 42 | Kick 1 FM Tune | CC 24 |  |
| 43 | Kick 1 FM Amount | CC 25 |  |
| 44 | Kick 1 Sweep Time | CC 26 |  |
| 45 | always 00 |  |  |
| 46 | Kick 2 Level | CC 27 |  |
| 47 | Kick 2 Tune | CC 28 |  |
| 48 | Kick 2 Snap | CC 29 |  |
| 49 | Kick 2 Decay | CC 30 |  |
| 50 | always 00 |  |  |
| 51 | Snare Level | CC 31 |  |
| 52 | Snare Tune | CC 32 |  |
| 53 | Snare Snap | CC 33 |  |
| 54 | Snare Decay | CC 34 |  |
| 55 | Snare LPF | CC 35 |  |
| 56 | always 00 |  |  |
| 57 | Closed HH Level | CC 39 |  |
| 58 | Closed HH Tune | CC 40 |  |
| 59 | Closed HH Decay | CC 41 |  |
| 60 | always 00 |  |  |
| 61 | Open HH Level | CC 42 |  |
| 62 | Open HH Tune | CC 43 |  |
| 63 | Open HH Decay | CC 44 |  |
| 64 | always 00 |  |  |
| 65 | Clap Level | CC 36 |  |
| 66 | Clap Tune | CC 37 |  |
| 67 | Clap Decay | CC 38 |  |
| 68 | Compressor | CC 17 |  |
| 69 | Drive | CC 18 |  |
| 70 | always 00 |  |  |
| 71 | always 00 |  |  |
| 72 | unknown (64 in uno-drum-utils) |  |  |
| 73 | unknown (5F in uno-drum-utils) |  |  |

On the MIDI panel the editor shows every byte of the last reply, and compares a byte with the value of its control if the editor
already knew that value (because the unit sent it, or the editor did). That comparison is how the meaning of each byte gets
confirmed on a real unit.

## Reading patterns (not in the manual; as IK's editor does it)

In USB captures (firmware 1.0.3, 2026-11-11 and 2026-11-12) IK's editor read the selected pattern about 8 ms after each pattern
notice: `37 03 00`, then `37 03 ii` for each instrument the first reply lists as having steps, in turn. The layout of the replies
is the one **[uno-drum-utils](https://github.com/mungewell/uno-drum-utils)** describes; it was checked against patterns 98, 3 (64
steps) and 5 (automation on every parameter of the Cowbell and Kick 1) on a unit (2026-11-15): every byte of every part fitted.
Changing a pattern: in USB captures (2026-11-16) IK's editor sends, for each click in its step grid, `36 03 (10 + ii)`
and every block of instrument ii in the layout below (without the instrument list m1 m2); a row's delete sends all blocks `00`,
also for an empty row. Nothing goes before it (no setup mode) and nothing is read back; the unit answers `00 36 03` within about
1 ms. It changes the pattern being edited only: changing pattern loses it unless the pattern is stored (checked on a unit,
2026-11-17). This editor sends the same for each click in its pattern grid (the user's decision, 2026-11-17), with the other
blocks (automation) as read.

Storing a pattern: in a USB capture (2026-11-17) IK's editor's STORE sent `11 01 0A` (the unit answers `00 11`), then `28 03 pp xx`
+ the blocks for each part, xx = 40 + part, from the Clap (`4C`, sent as `6C`: 20 is added to the first) down to `41`, then
`28 03 pp 40` + length and swing (no instrument list), and `28 02 pp 00` + the name in ASCII (not padded). They go two at a
time; after each pair the unit answers `00 28 03 pp 01` (about 230 ms), after the last pair `00 28 02 pp 01`. Then IK's
editor selects the pattern (`35 00 pp`) and reads it. In that order the unit stores 16 steps and swing 50 whatever part 00 says
(this editor, patterns 57, 54 and 37, 2026-11-23/24; IK's editor stored pattern 98 with swing 52, read later as 50; IK's editor
loses them too, the user, 2026-11-24); storing on the unit itself keeps them. Also losing them (one store each, the user,
2026-11-24): part 00 as the unit sends it when read (`28 03 pp 40 m1 m2 LL SS`), LL counted from 0, and `36 03 10 LL SS` sent
just before `11 01 0A`. Keeping them (the user, 2026-11-24: pattern 53 stored with 32 steps; pattern 54 with 64 steps
and swing 60, shown so on the unit and read back so after switching patterns):
part 00 sent first, with 20 added (`28 03 pp 60 LL SS`), then the Clap without it (`4C`) down to `41`, then the name.

But **the unit does not keep the part sent in the same pair as the name** (the user's tests, 2026-11-25). In that order it was
Tom 1: a RESTORE lost Tom 1 in all 36 patterns that had it, and pattern 53 read back without Tom 1 after switching patterns, both
with all 13 parts and with only 5. In IK's order that part is part 00, which is why length and swing are lost. A store starts
the slot empty, so a part lost this way ends up blank (pattern 5 had no Tom 1 afterwards). So this editor sends (the user's
decisions, 2026-11-25; pattern 53 with Kick 1, Kick 2, Snare and Tom 1, length 8, swing 70, all kept, IK SAVE identical before
and after):

- `28 03 pp 60 LL SS`: part 00, first, flagged;
- the instruments that have steps, from the Clap (`4C`) down to Tom 1 (`41`); instruments with no steps are not sent, as the
  slot starts empty;
- `28 03 pp 40 LL SS` (part 00 again, unflagged, as IK's editor sends it there) in the same pair as `28 02 pp 00` + the name;
- to keep the messages in pairs (the unit was only seen answering pairs), the highest-numbered instrument with no steps when
  the count would be odd, or part 00 once more when all 12 have steps.

This editor's STORE button (Patterns tab) and RESTORE send that, still two at a time, read
the name back, and stores names of up to 17 ASCII characters, as IK's editor (the user, 2026-11-19), or an empty one (the user, 2026-11-24). After
selecting the pattern it reads part 00; if Length or Swing is not what was stored it sends `36 03 10 LL SS` again and asks for
the pattern to be stored on the unit.
When a pattern is stored on the unit itself (hold PATTERN, then tap it) the unit sends `34 03 01 01` by itself (2026-11-17;
what `01 01` means is not known yet).

Storing a kit: in a USB capture (2026-11-19) IK's editor's STORE on its kit page read the current kit (`37 00 00`), sent `11 01 0A`
(`00 11`), then `28 00 kk 00` + the 74 data bytes exactly as just read (the unit answers `00 28 00 kk 01`) and `28 01 kk 00` + the name
(`00 28 01 kk 01`), then selected the kit (`33 kk`), read it and read its name back. This editor's STORE on the Kits tab sends the same
(the user's request, 2026-11-19), so what is stored is the kit as the unit has it, including Levels set to 0 by the pattern grid's M and S.

CLEAR PATTERN: in a USB capture (2026-11-19) IK's editor sent `36 03 10 10 32` (length 16, swing 50), then `36 03 11` to `36 03 1C` with every
block empty, one at a time after each `00 36 03`, and read `37 03 00` back. This editor's CLEAR PATTERN (Patterns tab) sends the same writes.

- The editor reads the pattern when connecting (after the settings, before the lists of names), after each pattern notice `34 00 pp pp`, and when "Read the pattern again"
  (MIDI panel) is pressed. It also shows the parts the unit sent without being asked (seen in this editor's monitor,
  2026-11-15). For now the pattern is only shown, on the MIDI panel.
- Every reply starts `00 37 03 ii m1 m2`. m1 m2 list the instruments with steps, 7 bits each, lowest first: m1 bits 0 to 5 are
  instruments 7 to 12 (Kick 1, Kick 2, Snare, Closed HH, Open HH, Clap), m2 bits 1 to 6 instruments 1 to 6 (Tom 1, Tom 2, Rim,
  Cowbell, Ride, Cymbal). This was worked out here: IK's editor read exactly the instruments listed, and the unit sent exactly
  those. With all 12 instruments in a pattern (2026-11-16) m1 bit 6 and m2 bit 0 stayed 0.
- Part 00: `m1 m2 LL SS`, the length LL (1 to 64 steps) and the swing SS (50 to 70).
- Parts 01 to 0C: one block per parameter, in this order: Velocity, Level, Tune, Decay, and then Snap, FM Tune, FM Amount and
  Sweep Time for Kick 1, Snap for Kick 2, Snap and LPF for the Snare. A block is the last step L that has a value (1 to 64;
  `00` = no steps, and the block is that one byte), ceil(L / 7) bitfield bytes (7 steps each, lowest bit first), a second
  bitfield of the same length, one value for each step set in the second bitfield, then one value for each step set in
  either. Velocity: 127 for a HIGH trig and 80 for a LOW one, other values too. Seen on a unit: blocks 1 to 4 (Velocity, Level, Tune, Decay), blocks 5 to 8 of Kick 1 (they matched its automation in IK's editor, by eye), Snap for Kick 2 and the Snare, and the Snare's LPF: every block of every instrument.
- The second bitfield (worked out here from recordings and playback logs on a unit, 2026-11-23; uno-drum-utils takes it for
  padding): a step can play twice. The first bitfield is a hit on the step itself (where swing puts it), the second a hit
  later in the step, (v + 1) / 12 of a step after the step's own hit, v being its value in the first list. The unit
  stores any of `00` to `0A` but plays only quarters and thirds of a step: `02 03 05 07 08` = 1/4, 1/3, 1/2, 2/3, 3/4 (timed
  at 30 BPM, 2026-11-24). `00 01 04 06 09` are not played; `0A` plays two hits on odd steps, about 3/8 and 1/2 of a step later (one at 1/2 on even steps). Swing moves
  the step, not the later hit within it. A step can have the later hit only. Both hits have the step's one velocity. Recording a held
  ROLL writes these (Roll type 32: 05; 3 4: 03 and 07). Seen only in the Velocity block. IK's editor ignores the second bitfield.
  The editor writes it back as read, and sets it step by step (right-click on a step); the unit plays what it writes (pattern 37
  Snare step 10 moved from 03 to 05 with 36 03 19: heard 6/12 of a step after the step, 2026-11-23), and STORE keeps it
  (28 03 pp 49 with the same blocks; the pattern selected again played the same). A `36 03 1i` write never takes a later hit
  away, though: the unit adds the later hits it is sent to the ones it has (read back and heard, 2026-11-23), and its reply then
  has one velocity fewer than its steps. Writing the row empty first clears them, so the editor does that when an edit takes a
  later hit away (two writes for that click).
- The second bitfield in an automation block (blocks 2 and on) has no values of its own: the values that follow are one for each
  step in either bitfield, as in block 1, but there are no later-hit values first. Seen once (pattern 21, the user, 2026-11-24):
  Cowbell Tune automation on steps 1, 2 and 11 to 16, the same steps in both bitfields, then 8 values, then an empty Decay block;
  read as later hits it did not fit. What the bit means there is not known yet; the editor keeps it and writes it back as read.
- Editing automation (IK's editor, USB capture, Kick 2 Tune in pattern 60, 2026-11-24): every change is the whole part in
  `36 03 1i`, one write for each value change while dragging (316 in about a second, each after the unit's `00 36 03`). A value
  dragged to the bottom is 0 and the step stays in the block; only removing it (X) takes it out. IK's editor writes the automation
  blocks' second bitfield as 00. This editor's automation view sends the same writes (the latest state after each answer) and
  clears the second bitfield only for the steps changed in it.

## IK's editor's files (.unodrp, .unodrpt)

Not MIDI, but the same data: IK's editor saves kits as `.unodrp` and patterns as `.unodrpt` files, and this editor's IK SAVE
and IK LOAD buttons read and write them (the user's request, 2026-11-24). Worked out from the five kit and four pattern files in
IK's editor's Presets folders and JUCE's file formats (IK's editor is built with JUCE); uno-drum-utils read the pattern files' bytes
first. Every one of those pattern files is rebuilt byte for byte from what this editor reads out of it. Neither format holds a
name: IK's editor puts the number and the name in the file name ("001 My First Kit.unodrp").

- `.unodrp`: the 74 kit bytes, exactly as the unit sends them after `00 37 00 00`. IK LOAD sends them to the unit as CCs (sounds
  first, as RESET): every byte but the two always 00 and the last two (`64 5F` in every file) has one.
- `.unodrpt`: a JUCE ValueTree, "UNODrumPattern" with 13 string properties "0" to "12". Each is JUCE MemoryBlock base64: the
  number of bytes in decimal, ".", then 6 bits a character from `.ABC…Zabc…z0…9+`, lowest bits first. "0" holds `LL SS` (2 bytes,
  no instrument list); "1" to "12" the blocks of that instrument exactly as in `36 03 1i` (later hits too), or nothing ("0.") when
  it has no steps. IK LOAD sends them as `36 03 10 LL SS` and `36 03 1i`, as CLEAR PATTERN does.

## This editor's archives (.unodrkits, .unodrpatterns)

ARCHIVE and RESTORE (the user's design, 2026-11-25) put all 100 kits, or all 100 patterns, in one JSON file:
`{ "format": "uno-drum-editor archive", "version": 1, "kind": "kits" | "patterns", "created", "firmware", "items": [...] }`,
with 100 items `{ "slot", "name", "file", "data" }`. "data" is the slot's IK file (above) in standard base64, and "file" the name IK
SAVE gives it, so an item can be taken out as an IK file. A pattern's parts are kept exactly as the unit sent them. Neither IK file
holds the name; the archive does. RESTORE needs all 100 items, checks every one first, restores only onto the firmware the archive
was made from ("firmware", the first word of the version reply; the layouts were worked out on 01.03 only), and stores them as STORE does.
A pattern whose parts do not all read as this document describes (seen once: a second-hand unit's pattern 78, a Cowbell part with
a byte too many, 2026-11-25) is still archived, exactly as the unit sent it, with `"problems": [...]` (what did not fit) on its item;
RESTORE does not store or check such a slot, and leaves the unit's pattern there as it is. Items read in full have no "problems".

- ARCHIVE: for each slot, select it (`33 kk` / `35 00 pp`), wait until `14` says the unit is on it, then read it (`37 00 00`, or
  `37 03 00` and the instruments it lists) and its name (`29 01 kk 00` / `29 02 pp 00`). A read or select the unit does not answer
  within 400 ms is sent again, up to 3 times, and the run says how many were. (Seen 2026-11-25 with IK's editor open at the same
  time: it asked the unit for the kit too, and requests from both went unanswered now and then. Close it during ARCHIVE or RESTORE.)
- RESTORE: for each slot, `11 01 0A`, then `28 00 kk 00` + data and `28 01 kk 00` + name, or the pattern's `28 03` parts (part 00
  first) and `28 02 pp 00` + name. These carry the data, so the unit does not switch slots. Check reads all 100 back afterwards.
- Meanwhile the unit must not play: a pattern chosen while it plays changes only at the end of the pattern playing, and with Sync
  INTERNAL the unit ignores a MIDI Stop (the user's tests, 2026-11-25). So the Sync mode is set to USB (`21 00 0C 01`; the unit
  pauses, and its ▶ then only lights up) and Stop (`FC`) is sent, which it obeys on USB; at the end Stop again, and the Sync mode
  back. Switching back to INTERNAL after that Stop does not start it again.

## The song (not in the manual; as IK's editor does it)

The unit has one song: up to 64 cells, each a pattern or empty, played in order and then from the start again; an empty cell
is skipped. Worked out from IK's editor's USB capture (2026-11-11) and the user's captures (2026-11-26); built on the user's decision
(2026-11-26). The SONG tab reads it when it is opened, and again when the unit says the song was changed there. The tab is the song
mode switch: opening it sends song mode ON, leaving it OFF, and the unit's SONG button moves the tab (the user's design). In song mode
the unit refuses a pattern change (`35 00 pp` is answered `01 35 06`); it keeps playing when song mode is switched, changing at the
end of the pattern playing. The unit takes a song with song mode OFF too, and keeps every change at once, also over a power cycle:
there is no STORE for the song (the user's tests, 2026-11-26).

| Message | Bytes | Notes |
|---|---|---|
| Song mode ON / OFF | `F0 00 21 1A 02 02 11 04 01 F7` / `F0 00 21 1A 02 02 11 04 00 F7` | as IK's SONG MODE button; the unit answers `00 11`, then its notice `27 00 15 vv` |
| Read song mode | `F0 00 21 1A 02 02 22 00 15 F7` | setup parameter 15, as IK's editor reads it when it starts; reply `00 22 00 15 vv` |
| Read the song | `F0 00 21 1A 02 02 37 04 00 F7` | reply `00 37 04 00` + the song |
| Write the song | `F0 00 21 1A 02 02 36 04 00` + the song `F7` | the whole song each time, as IK's editor does on every change; reply `00 36 04` |
| Song changed on the unit | `F0 00 21 1A 02 02 34 02 01 F7` | the unit's notice (seen when its LENGTH was changed on the unit); the editor reads the song again |

The song's bytes, the same in a write and in a read's reply: `LL` (the length, 1-64), then a mask of the cells that are set, 7
cells a byte (ceil(LL / 7) bytes, bit 0 = cell 1), then `LL` bytes, one a cell: the pattern counting from 0 (`61` = pattern 98). An
empty cell's byte is whatever was there before; IK's editor sends 00. IK's last write in its capture, patterns 98 98 96 97 and an empty
fifth cell: `F0 00 21 1A 02 02 36 04 00 05 0F 61 61 5F 60 00 F7`. Confirmed on a unit with a 16-cell song built cell by cell, read
back each time: masks `03 00 00` to `7F 7F 03` (cell 8 is bit 0 of the second byte, cell 15 of the third).
IK's editor's Length dial moves the length in twos (its writes go 15, 13, 11 … 1); this editor's moves in ones. A shorter length
empties the cells past it, as IK's editor does. After each change the editor reads the song back, to show what the unit kept.

## Not covered, because the manuals do not document it

- Reading any kit or pattern other than the selected one (those are read with the requests above).
- Kit names other than when storing a kit (selecting, changing and storing kits and patterns, and the song, are covered above).
- How the unit encodes the metronome (see "unconfirmed" above): the unit does not send CC 76, so it cannot be read off it, but the editor now reads the setting back after sending CC 76 (setup parameter 0D), which will show whether the unit takes the values. It can also be checked by watching what the unit does, as was done for Stutter, Roll, Pad double velocity and Pad note length.
