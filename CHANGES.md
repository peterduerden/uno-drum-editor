# UNO Drum Editor: changes

The version is in the title bar. Each release moves it on by 0.1.

## 0.5
Released Dec 14, 2026

### REPEAT a pattern to a longer length
A REPEAT menu above the grid: ×2, ×3, ×4 … (up to 64 steps), and “to 64”, each with its length in bars or beats for the Division. The pattern's steps, with their automation, are copied one after another and the length is set, so a 16-step pattern repeated ×2 is two bars of 32, and a 12-step one ×4 is 48.

### Copy and paste steps, and copy a row
Select steps by their numbers above the grid (click, drag, Shift-click), then COPY and PASTE (Ctrl+C, Ctrl+V): all 12 instruments, with velocities, later hits and automation, replacing what the steps had. The copy stays when you change pattern. Each instrument row has a copy button too: press it, then the paste button of the row it goes to.

### UNDO
Takes back the last REPEAT, paste, row paste, CLEAR PATTERN, R, ✕, ◀ or ▶ (Ctrl+Z), and sends the pattern as it was to the unit.

### Exclude An for RANDOMISE
A switch before RANDOMISE on the Kits tab. On, RANDOMISE (and R in a section) never picks An for Kick 1, Kick 2, Snare, Closed HH, Open HH and Clap: they get a random PCM sound (2 to 5) instead, so every element plays a PCM sound. It is off at first and remembered in the browser.

## 0.4
Released Nov 28, 2026

### Change history in the Help
The end of the Help now lists what changed in each version, newest first.

## 0.3
Released Nov 26, 2026

### SONG tab
Build the UNO Drum's song: up to 64 cells, each one a pattern chosen from a 10 × 10 number grid. A timeline shows how long the song takes, and the cell playing lights up. Opening the tab switches the unit's song mode on, and leaving it switches song mode off. Pressing SONG on the unit opens the tab.

### Pattern WIZARD
Make a starter pattern in a style: Rock, Pop, Funk, Disco, House, Techno, Reggae, Bossa nova, Shuffle, Blues or Waltz. Choose the number of bars, the variation, how busy it is, and fills (snare runs, toms, build-ups, paradiddles, stops and linear fills). Roll the dice until you like it, lock the instruments you want to keep, then load it into the grid.

### Automation
Click an instrument's name in the pattern grid to see and draw its automation, step by step: Level, Tune, Decay and the other knobs that the unit records with REC on.

### Hits in a step
Right-click a step to place a second hit later in the step, as the unit's ROLL records it. You can choose exactly where it falls, which neither the unit nor IK's editor lets you do.

### IK SAVE / IK LOAD
Export and import individual kits and patterns. The files use the same format as IK Multimedia's official UNO Drum Editor.

### ARCHIVE / RESTORE
Back up all 100 kits or all 100 patterns, with their names, to one file. Put them all back later.

### Instrument colours in the pattern grid
Each instrument's steps are shown in its own colour, the same as on its pad and mixer strip.

### Pattern grid order
The grid now runs from Cymbal at the top to Kick 1 at the bottom.

### Previous / next buttons
◀ and ▶ either side of the Kit and Pattern lists step through the kits and patterns one at a time.

### STORE keeps every part of a pattern
Stored patterns now keep their length, swing and all their instruments.

### Empty names
A kit or pattern can now be stored without a name.

### Firmware check
The editor works with UNO Drum firmware 1.0.3. If it finds another version, it shows that version on the Connect button and sends nothing to the unit.

### One UNO in the title
The logo is now the first word of the title, which reads “UNO Drum Editor 0.3”, with the version number.

## 0.2
Released Nov 20, 2026

### KITS > Store
Use the Kit STORE button to save Kit edits to the selected slot (default current slot). You can also name Kits with up to 17 characters. Names are not displayed on the device, but are displayed in this editor and are compatible with the IKM UNO Drum Editor app.

### KITS > Randomise
Use the Kit RANDOMISE to generate random sound parameter values for all 12 instruments. Affects selected sound (AN/1, 2, 3, 4 or 5), Tune, Decay, and the unique params for AN instruments. Does not affect the mixer LEVELs. Changes are sent to the device, but not saved.

### KITS > Reset
The RESET button sets all 12 instruments back to "sensible" defaults. Sounds are set to AN or 1, Tune to 64, Decay to 127, and AN params to min, mid or max values as appropriate, e.g., FM Amount on KICK 1 is set to zero. Also sets all mixer LEVELs to max (127). Changes are sent to the device, but not saved.

### KITS > Mute, Solo and Random
Each instrument has 3 new small buttons: M, S and R:
- M: MUTE When enabled set mixer LEVEL on that instrument to 0.
- S: SOLO When enabled set mixer LEVEL on all other instruments to 0.
- R: RANDOM Randomise instrument parameters only on that instrument.
MUTE and SOLO can both be enabled on an instrument, and across multiple instruments, with SOLO taking precedence over MUTE, just like a classic mixing desk. These controls are also mirrored in the PATTERNS tab.

### KITS > PAD Flashes
PADs now flash at the VELOCITY level at which they were triggered instead of the whole pad, a bit like VU level meter. Each flash is 50ms, matching the LED pulses on the device. Clicking the upper or lower half still sends a manual trig at either HIGH (127) or LOW (80) velocity.

### PATTERNS > Clear pattern
The CLEAR PATTERN button in the top-right corner of the Pattern grid removes all trigs from the current pattern. Changes are sent to the device, but not saved.

### PATTERNS > Mute, Solo, Random and Shift
Each instrument has 5 small buttons: M, S, R, ◀️ and ▶️:
- M: MUTE When enabled set mixer LEVEL on that instrument to 0.
- S: SOLO When enabled set mixer LEVEL on all other instruments to 0.
- R: RANDOM Clear existing trigs then insert randomised HIGH trigs.
- ◀️: SHIFT LEFT Move all trigs one step to the left.
- ▶️: SHIFT RIGHT Move all trigs one step to the right.


### PATTERNS > Running lights
The Step Numbers are now indicators that pulse in time with the beat. In my editor there is no "paging" of patterns in 16-step blocks - all steps in a pattern are displayed controlled by the Pattern Length.

## 0.1
Released Nov 17, 2026

### Initial release
Online KIT and PATTERN editor for the IK Multimedia UNO Drum. Needs to use Chrome or Edge browser so it can use WebMIDI, but other than that, nothing to download or install. Other than export/import of kit/pattern files it almost has feature-parity with the official IKM UNO Drum Editor, but offers new features like Mute, Solo, Random and Shift, which nudges trigs one step to the left or right, with pattern wrap-around. Click'n'drag vertically on the trigs to change velocity (LEVEL). Also, click on an empty step and it enters a HIGH trig (Vel=127), click again to drop it to a LOW trig (Vel-80) and click again to delete the trig.