# UNO Drum Editor (unofficial)

A browser-based editor for the IK Multimedia UNO Drum. Like IK's own Windows editor it makes no sound itself: it
only sends and receives **MIDI**, using Web MIDI in Chrome or Edge. There is nothing to install, and nothing to flash
(for building and flashing sample packs see the separate *UNO Drum Sound Pack Builder*).

Unofficial; not affiliated with IK Multimedia.

> **Status: preview.** Everything here follows IK's published *MIDI Implementation Chart* (UNO Drum User Manual,
> chart version 1.0.1). It has been exercised against a mocked unit. On a real UNO Drum (firmware 1.0.3) these have
> been tried so far: connecting and the firmware version query, playing the pads, turning the knobs, choosing
> sounds, reading the current kit and the kit and pattern names, and selecting a kit or a pattern. **Everything else is not yet
> checked on hardware.** The chart leaves some value
> encodings open; those controls carry a **?** (see below). Reading the current kit uses requests that are **not in
> IK's manual** (see "Reading the current kit"); the unit answers them, but only some of the kit's bytes have had their
> meaning confirmed.

## What it does

- **Kits panel.** All 12 elements in one view, as 12 coloured sections in two rows of six, laid out like the pads on
  the unit (top row: Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal; bottom row: Kick 1, Kick 2, Snare, Closed HH, Open HH,
  Clap). Each section has a menu for the element's sound (5 sounds are assumed for every element; on the six
  bottom-row elements sound 1 is the analog generator, shown as "An") and the knobs that go with that sound (Tune, Snap,
  Decay, LPF and so on; Kick 1 also has FM Tune, FM Amount and Sweep Time). Levels are not in the sections: the 12-channel
  mixer below them is where they are set. The number of sounds per element is one constant in `js/app.js`
  (`SOUND_COUNT`), so it can later come from the sound bank in the unit.
  Below the sections the mixer and the 12 **pads** each run in a single row, in the same order, so every pad sits above
  its mixer strip: Kick 1, Kick 2, Snare, Closed HH, Open HH, Clap, then Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal (each
  element keeps its colour). A click on a pad sends Note On at velocity 127 and Note Off when you let go. When **Pad
  double velocity** (Performance panel) is on, each pad shows a thin dividing line like the unit's: the upper half sends
  velocity 127 and the lower half 80. Those are the values a real unit sent (firmware 1.0.3; the manual says 100 for the
  lower half). When it is off, or not known yet (off is the default), a click anywhere sends 127. There is no velocity
  slider. From the keyboard, Space or Enter plays a focused pad's upper half, and Shift with either plays the lower half.
- **Performance panel.** Output level, compressor, drive; swing, division, pattern length; stutter and roll
  (momentary buttons, like the unit's); pad double velocity, pad note length, metronome; and a MIDI clock transport
  (Start, Continue, Stop at a tempo you choose).
- **Kit selection.** Choosing a kit from the Kit list on the Kits panel selects it on the unit (1 to 100) with `33 kk`, as
  IK's own editor does: USB captures of it (firmware 1.0.3, 2026-11-11 and 2026-11-12) show it sending that, and never a Program
  Change, which is the manual's way. It changes the selected kit, not the memory. Unlike a Program Change it has no MIDI channel,
  and the unit answers it: `00 33` within a millisecond, with the kit notice `32 kk kk` in the same USB transfer (also for the
  kit already selected). The editor then reads the new kit 50 ms later (IK's reads after 10 ms; the extra time lets quick steps
  through the list end in one reading), and says so if the unit does not answer. The list also follows a kit notice the unit sends
  by itself and a Program Change from the unit (Program Change send). Tried on a UNO Drum with firmware 1.0.3 (2026-11-13), with
  Program Change send and receive off: `33` still selected the kit, and the unit sent `32 kk kk` for every kit change made on the
  unit itself too (and nothing else), so the list followed those. IK's editor, open on the same port, read the kit after each of
  those notices, which is how it follows the unit. The unit's display keeps showing the previous number until it shows another page and comes back (press PATTERN,
  then KIT); the kit itself has changed. IK's own editor has the same effect (firmware 1.0.3), so it is the unit's behaviour,
  not the editor's.
- **Reading the current kit.** After connecting, after every kit change and on **Read the kit again** (MIDI panel), the
  editor asks the unit which kit it has selected, what is in it (every element's sound, level and knobs, plus compressor
  and drive) and the kit's name, and shows that on the Kits and Patterns panels (and the selected pattern on the Patterns panel), much as IK's editor does when it starts.
- **Names, read on Connect.** After the current kit, Connect reads the names of kits 1 to 100 and then of patterns 1 to 100
  with the name requests (`29 01 kk 00`, `29 02 pp 00`), one after another, as IK's editor does when it starts (it waits for
  each reply and asks for the next about 10 ms later; about 8 seconds in all). Meanwhile the Connect button is a progress
  bar. The lists show them as "4: AWESOME KIT", or "4:" for a slot without a name; a plain number means the name has not
  been read. IK's editor reads no names when the kit or the pattern changes, and neither does this editor (apart from the
  current kit's, with every kit read): press Connect again to read them again. On a UNO Drum with firmware 1.0.3 reading the
  kit names worked while a pattern was playing, with no audible effect on it. The names are kept for the session only, one
  record per slot (`unitKits` and `unitPatterns` in `js/app.js`, ready for storing kits and patterns later), and are
  dropped when the unit's MIDI port goes away or another port is chosen: there is no way to tell whether it is the same unit,
  or whether slots were renamed in the meantime. A refusal or a missing reply stops that list there, keeping the names read
  so far. If the unit does not answer the request for the current kit, it is not asked for names.
- **Patterns panel.** The first step towards a pattern editor: a Pattern list of the unit's 100 slots, with the names read
  on Connect. Choosing a pattern selects it on the unit with `35 00 pp`: not in the manual, but how IK's own editor does it
  (USB capture of three pattern changes, firmware 1.0.3, 2026-11-12). It changes the selected pattern, not the memory. The unit
  answers `00 35` at once and, if the pattern changed, sends `34 00 pp pp` about 220 ms later. For a pattern change made on
  the unit itself it sends notices too: for 3 -> 2 (2026-11-13), `34 00 03 02` at once and `34 00 02 02` about 200 ms later.
  The list follows a notice whose two numbers are the same, and the pattern reported with each kit read.
- **MIDI panel.** Port and channel choice (default 10, remembered), the four SysEx settings the manual lists (Program Change
  receive/send, MIDI Soft Thru, MIDI interface mode; for Soft Thru the editor uses setting 02, as IK's own editor does,
  not the manual's 07, which is a separate setting on the unit) as switches: Connect reads them with `22 00 pp`, the request
  IK's own editor makes when it starts, and a press sends only that setting (Enter Setup Mode, then `21 00 pp vv`) and reads it
  back, save/load/send a snapshot of the values the editor knows, a live
  **monitor** of every message in hex with its meaning, a **"What the unit has sent"** table, and the last kit reply
  byte by byte.
- The editor follows the unit: turn a knob on the unit and the knob on screen moves (nothing is echoed back).
- Built-in help (the **?** button), tooltips, light and dark themes (the choice is shared with the pack builder
  when both are hosted on the same site).

## What it does not do

The manuals document **no** way to read a kit out of the unit (see the next section for how IK's own editor does it), to store
into a kit slot, to name kits, or to edit patterns and songs. The editor does none of these writes and does not guess
them. Store kits on the unit itself (hold KIT for 1.5 s, choose a slot, press KIT).

## Reading the current kit (as IK's editor does it)

The manual does not document them, but the three requests (`14` current kit and pattern, `37 00 00` the kit, `29 01 kk 00`
the kit's name) are the ones IK's own editor makes: USB captures of it starting up (firmware 1.0.3, 2026-11-11) show it
sending exactly these, and asking for every kit's name this way. So this is how IK does it, and the editor follows it.
The requests and the layout of the 74-byte kit reply were first described by the community project **[uno-drum-utils](https://github.com/mungewell/uno-drum-utils)** (README.md and `decode_kit.py`), which worked them out
by reverse engineering. They only read. The replies a real unit (firmware 1.0.3) sent while IK's own editor started up have
exactly that layout: all 15 bytes that must be 00 are 00, and every value is in range. The same unit then answered all
three requests from this editor: the current-kit reply gave the kit number shown on the unit's display, and after knobs
were turned on the unit the next kit reply held their new values (the kit as it is now, not only as stored), with no other
byte changed. So far 8 bytes have had their meaning confirmed that way: Tom 1's sound, level, tune and decay, and Kick 1's
level, tune, snap and decay (`KIT_CONFIRMED` in `js/protocol.js`). The other bytes are still uno-drum-utils' reading. A reply
with a different layout is shown but not used. After a kit change the controls are grey ("stale") until the new kit has been read; if the unit does not answer,
the editor says so once and does not keep asking: "Read the kit again" on the MIDI panel still works, and so does a kit change the unit acknowledges.

To confirm what each byte means: turn a control on the unit, so the editor knows its value from the unit itself, then read
the kit again. The **Check** column of the byte table on the MIDI panel says whether the kit holds the same value, and the
bytes already confirmed are marked "confirmed on a unit".
[docs/MIDI_IMPLEMENTATION.md](docs/MIDI_IMPLEMENTATION.md) lists the whole layout.

Nothing related to firmware update is implemented, and a test guards that.

## The **?** marks and the evidence workflow

For a number of controls the chart gives a CC number but not the encoding of its values: which CC value picks which
stutter type, what "on" is, how swing 50 to 70 maps onto 0 to 127, and so on. To settle each one from your unit: open
the **MIDI** panel, turn the control on the unit through its range, and read the **What the unit has sent** table
(lowest, highest, every value seen; it keeps the first 64 different values of each CC); **Copy as JSON** copies the tally.
A stutter that changes the Tune (type 7, Tune UP, or type 8, Tune DOWN) sends Tune values too, 0 to 127 even for the hi-hats and the
Clap with their analog sound, so clear the tally after one if you are checking a control's range.

That was done on a real unit (firmware 1.0.3) on 2026-11-10, and the editor now follows what it sent (status "from the
unit", or "checked on the unit" where the unit acted on what the editor sent, in [docs/MIDI_IMPLEMENTATION.md](docs/MIDI_IMPLEMENTATION.md)):

- Clap Level is **CC 36**, not 37 as the chart says; CC 37 is the Tune of a PCM Clap sound (the analog clap has no Tune). The
  unit acts on both when the editor sends them, and sends CC 36 with every sound.
- The unit keeps a value while a sound that does not use it is selected (the Clap Tune survives a switch to An and back), and
  so does the kit. A kit can therefore hold, for the analog sound, a Tune or Decay set with a PCM sound; the editor marks such a
  value "(not a step)" and puts it on the step below, which is what the unit does with the Clap Decay (0-15 is step 0, 16-31 step
  1, 32-47 step 2 …). The hi-hat Tune sounded the same during a Tune stutter, which sends it every value from 0 to 127: 0-31
  step 1, 32-63 step 2, 64-95 step 3, 96-127 step 4, as far as could be heard (the exact edges were not measured).
- With the analog sound, Clap Decay sends 0, 16, 32 … 112 (shown as 0 to 7 on the unit) and the hi-hat Tune 0, 32, 64,
  96 (shown as 1 to 4); with a PCM sound both send 0 to 127, starting from where the analog sound left them (hi-hat Tune
  step 4 continues from 96).
- With a PCM sound, the Tune and Decay of Kick 1, Kick 2, Snare and the hi-hats use the same CCs as with the analog sound
  and send 0 to 127.
- Division, stutter type and roll type send 0, 1, 2 … in the order the unit shows them; the menus use the unit's display
  text (for example Division "3 4", "6 8", "16", "32"), with the manual's names in brackets.
- Pattern length sends 0 to 63 for the 1 to 64 steps the unit shows; the knob shows the steps, as the unit does.
- Swing sends 50 to 70 and Output level (the VOLUME knob) 0 to 100. Stutter amount sends 1 to 12 with stutter types 1 to 8
  and 50 to 100 with types 9 and 10; the knob's range follows the stutter type (1 to 12 while the type is not known).
- The stutter type menu names the 10 types: Loop 8, Loop 4, Loop triplets 1 and 2, Fill style 1 and 2, Tune UP, Tune DOWN,
  Madness 1 and 2. With types 1 to 8 the stutter amount is how many sounds the stutter applies to (1 is Kick 1, 2 is Kick 1
  and Kick 2, 3 adds the Snare, and so on up to all 12); with types 9 and 10 it is the percentage of the steps that get a
  random velocity, decay and tune, independently of the loop. While a stutter that changes the Tune runs, the unit sends the
  changing Tune of every sound it applies to (so the editor's Tune knobs move with it), and their own values again when it
  ends. With the analog sound, the hi-hats' pitch then goes through their 4 steps and the Clap's does not change.
- Humanize sends nothing, and nor does PAGE (the step-page button), so the editor has no control for either.
- Stutter (CC 72) and Roll (CC 74) are not sent by the unit either, but the unit acts on them: the editor's buttons send 127
  when pressed, which starts the effect, and 0 when released, which ends it.

What is left with a **?** is what the unit does not send when you use it (pad note length, the metronome
and the pad double velocity switch).
For those a placeholder is used (the middle of equal 0 to 127 bands for choices; 127/0 for switches) and the raw CC value
that was sent is shown.

## Running it

You need [Node.js](https://nodejs.org) only to serve the page locally (Web MIDI needs `https://` or `http://localhost`).

```
node serve.js            # then open http://localhost:8081 in Chrome or Edge
node serve.js 8082       # use another port
```

Connect the UNO Drum over USB, switch it on, press **Connect** and allow MIDI **with SysEx** when the browser asks.
The button then shows the progress while the editor reads the firmware version, the current kit and the names of all kits
and patterns (about 8 seconds), and turns green: "Connected". It is the only connection status; when something is wrong it
says so instead ("No unit found", "No reply", "No MIDI access", ...), with the details in its tooltip. The firmware version,
exactly as the unit sends it, is on the MIDI panel.
Close other programs that hold the unit's MIDI port (IK's editor, a DAW).

## Tests

```
node --test test/protocol.test.js test/docs.test.js   # protocol table vs the manual's chart, messages, docs
node test/browser.e2e.js                              # drives the real page in headless Chrome/Edge with a mock unit
```

The browser test checks the exact bytes sent for knobs, sounds, pads, switches, kit and pattern selection, SysEx settings and the
MIDI clock (with its scheduling timestamps), that incoming bytes move the controls without being echoed, snapshots,
port changes, permission errors, the themes and Help. It checks the Kits panel's geometry (12 sections, 2 rows of 6
equal columns, no Level knob in them; 12 pads and 12 mixer strips in one row each, in the same order and columns, the
pads 144 px high, every element still in its own colour) and drives all 30 section controls and all 12 sound menus,
comparing the control change numbers with the manual's chart. The pads are clicked at the top, middle and bottom and
either side of the dividing line, with Pad double velocity unknown, off and on, and from the keyboard with and without
Shift (the bytes must be `99 26 7F` for the upper half and `99 26 50` for the lower half, as the real unit sent). For
reading the kit, the mock unit answers with the replies captured from a real unit; the test checks the requests and their
order, every value that lands on the Drum and Performance panels, the byte table and its comparisons, reading again after
kit changes (including several quick ones and one made on the unit), refusing replies with a wrong layout, a status-01 reply
and a unit that stops answering. Most other sections use a mock that does not answer the kit requests, so they start from
"nothing known". The settings switches are checked against a mock that acknowledges writes as a real unit did and reports the
settings back (including a unit that reports something else, does not report back, or does not acknowledge Enter Setup Mode).
The test also confirms that the only SysEx ever sent is the version query, Enter Setup Mode, the four documented settings
(written only when a switch is pressed, read with `22 00 pp`) and the read-only kit and name requests: nothing that writes to
the unit's memory. The only messages that do (storing a pattern with STORE: `11 01 0A`, `28 03`, `28 02`) are checked byte for
byte against a USB capture of IK's editor, and sent only from the STORE dialog.

The browser test and `tools/make-help-screenshots.js` start headless Chrome/Edge with flags that stop it throttling a
page it thinks is hidden. Without them, on some Windows sessions the page's timers run once a second and the timing
checks fail for no real reason.

`docs/MIDI_IMPLEMENTATION.md` is generated from `js/protocol.js` (`node tools/make-docs.js`); a test fails if it is stale.

## Putting it on a website

```
node tools/make-deploy-zip.js
```

builds `deploy/uno-drum-editor-v<version>.zip, e.g. uno-drum-editor-v0.1.zip` (the page, scripts, styles, icon and an optional `.htaccess`; no tests or
tools). Extract it into the folder that should serve the site, for example `public_html/uno/drum/editor` on cPanel
hosting. Web MIDI needs `https://`.

## Layout

| Path | What |
|---|---|
| `index.html`, `css/app.css` | the page and its two themes |
| `js/protocol.js` | every message and control the editor knows, with its source and status, and the kit layout (also runs in Node) |
| `js/midi.js` | the Web MIDI link: ports, sending, SysEx request/reply, lookahead MIDI clock |
| `js/app.js` | the user interface |
| `test/` | unit tests, the browser test and the chart's CC table extracted from the manual |
| `tools/` | favicon, docs and deploy-zip generators |
| `docs/MIDI_IMPLEMENTATION.md` | generated reference of what is sent and received |
| `serve.js` | tiny local web server |
