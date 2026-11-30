// Tests for js/protocol.js. Run: node --test test/protocol.test.js
const test = require('node:test');
const assert = require('node:assert');
const P = require('../js/protocol.js');
const chart = require('./chart-cc.json'); // CC rows extracted from the manual's MIDI Implementation Chart (pages 2-3)

const norm = s => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/on\/off(\/play)?/g, '').replace(/hh/g, 'hat').replace(/[^a-z0-9]/g, '');

test('every CC the chart lists as sent and received is in the table, and nothing else is, except where the unit differs', () => {
  const chartCcs = chart.rows.map(r => r.cc).sort((a, b) => a - b);
  const ours = [...Array(128).keys()].filter(cc => P.paramFor(cc));
  assert.strictEqual(chartCcs.length, 68);
  assert.deepStrictEqual(chartCcs.filter(cc => !ours.includes(cc)), [], 'every CC of the chart is in the table');
  const extra = ours.filter(cc => !chartCcs.includes(cc));
  assert.deepStrictEqual(extra, [36], 'the one CC the chart does not list: Clap Level, as the unit sends it');
  assert.ok(extra.every(cc => /the unit sends/.test(P.paramFor(cc).chartDiffers)), 'and it says why');
});

test('our labels agree with the chart remarks for every CC', () => {
  const differ = [];
  for (const row of chart.rows) {
    const p = P.paramFor(row.cc);
    const ours = p.label === 'Cymbal sound' ? 'cymbalsound' : norm(p.label);
    const theirs = row.cc === 91 ? 'cymbalsound' : norm(row.remark);
    if (theirs.includes(ours) || ours.includes(theirs)) continue;
    assert.ok(p.chartDiffers && p.chartDiffers.includes(row.remark), 'CC ' + row.cc + ': chart "' + row.remark + '" vs ours "' + p.label + '", and no reason is given');
    differ.push(row.cc + ' ' + p.label);
  }
  assert.deepStrictEqual(differ, ['37 Clap Tune'], 'only CC 37 is named differently, because the unit uses it for the Clap Tune');
});

test('what the unit was seen doing (2026-11-10) where the chart is silent or wrong', () => {
  const p = cc => P.paramFor(cc);
  assert.deepStrictEqual([p(36).label, p(37).label, p(38).label], ['Clap Level', 'Clap Tune', 'Clap Decay']);
  assert.deepStrictEqual(P.ELEMENTS.find(e => e.id === 'clap').params[0].cc, 36, 'the Clap mixer strip sends CC 36');
  assert.ok([36, 37].every(cc => /when the editor sends it/.test(p(cc).chartDiffers)), 'the unit acts on CC 36 (volume) and CC 37 (pitch) from the editor');
  assert.strictEqual(P.paramsFor(P.ELEMENTS.find(e => e.id === 'clap'), 3)[0].encoding, 'unit', 'Clap Level was seen on CC 36 with a PCM sound too');
  assert.deepStrictEqual(p(38).values, [0, 16, 32, 48, 64, 80, 96, 112]);
  assert.deepStrictEqual(p(38).options, ['0', '1', '2', '3', '4', '5', '6', '7'], 'as the unit shows them');
  assert.deepStrictEqual([p(40).values, p(43).values], [[0, 32, 64, 96], [0, 32, 64, 96]]);
  assert.deepStrictEqual([p(40).options, p(43).options], [['1', '2', '3', '4'], ['1', '2', '3', '4']], 'as the unit shows them');
  assert.deepStrictEqual([p(9).min, p(9).max, p(7).min, p(7).max], [50, 70, 0, 100]);
  // Stutter amount: 1-12 with stutter types 1-8 (CC 70 = 0-7), 50-100 with types 9 and 10 (CC 70 = 8, 9)
  const amount = (type, value) => { const r = P.rangeOf(p(71), type, value); return r.min + '-' + r.max; };
  assert.deepStrictEqual([0, 7, 8, 9].map(t => amount(t, null)), ['1-12', '1-12', '50-100', '50-100']);
  assert.deepStrictEqual([amount(null, null), amount(null, 6), amount(null, 75), amount(3, 75)], ['1-12', '1-12', '50-100', '1-12'],
    'type not known: the range that holds the amount, else 1-12; a known type wins');
  assert.deepStrictEqual([p(71).min, p(71).max], [1, 100], 'the outer limits (a snapshot may hold either range)');
  assert.deepStrictEqual(P.rangeOf(p(9), 3, 60), { min: 50, max: 70, label: '' }, 'other controls have one range');
  assert.deepStrictEqual([p(12).values, p(70).values, p(73).values], [[0, 1, 2, 3], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [0, 1, 2, 3, 4, 5, 6, 7]]);
  assert.deepStrictEqual(p(12).options.map(o => o.split(' (')[0]), ['3 4', '6 8', '16', '32'], "Division: the unit's display text");
  assert.deepStrictEqual(p(73).options, ['8', '3/4', '16', '32', 'F1', 'F2', 'F3', 'F4'], "Roll type: the unit's display text, with 3/4 for its 3 4 (the user's labels, 2026-11-17)");
  for (const cc of [7, 9, 12, 38, 40, 43, 70, 71, 73]) assert.strictEqual(p(cc).encoding, 'unit', 'CC ' + cc);
  assert.deepStrictEqual([...Array(128).keys()].filter(cc => p(cc) && p(cc).notSent), [72, 74, 75, 76, 77]);
  assert.deepStrictEqual([...Array(128).keys()].filter(cc => p(cc) && p(cc).encoding === 'unconfirmed'), [76], 'what is still "?": the controls the unit does not send');
  assert.deepStrictEqual(P.UNIT_ONLY.map(u => u.label), ['Humanize', 'PAGE (>)']);
  // Roll (2026-11-10): the unit does not send CC 74 but acted on 127 (a roll started) and 0 from the editor
  // Stutter (2026-11-10): the same, as the user reported it
  assert.deepStrictEqual([...Array(128).keys()].filter(cc => p(cc) && p(cc).encoding === 'acted'), [72, 74, 75, 77]); // Pad note length (2026-11-15): CC 77 = n gave a gate of about n ms // Pad double velocity (2026-11-15): CC 75 = 127 / 0 switched it, read back as 0E = 01 / 00
  assert.ok(p(72).notSent && p(72).momentary && /127/.test(p(72).actedOn), 'Stutter: acted on');
  // a Tune stutter (type 7, amount 12): the unit sent the Tune of all 12 elements, then their own values (2026-11-10)
  assert.ok(/all 12 elements/.test(p(72).actedOn) && /Tom 1 127/.test(p(72).actedOn) && /goes through the 4 steps/.test(p(40).note) && /goes through the 4 steps/.test(p(43).note) && /pitch did not change/.test(p(37).chartDiffers));
  // stutter types and what the amount means with them (the user's findings, 2026-11-10)
  assert.deepStrictEqual(p(70).options.map(o => o.replace(/^\d+: /, '')), ['Loop 8', 'Loop 4', 'Loop triplets 1', 'Loop triplets 2', 'Fill style 1', 'Fill style 2', 'Tune UP', 'Tune DOWN', 'Madness 1', 'Madness 2']);
  assert.deepStrictEqual(p(70).options.map(o => o.split(':')[0]), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], 'the numbers the unit shows');
  assert.ok(/how many sounds/.test(P.rangeOf(p(71), 0).means) && /random velocity, decay and tune/.test(P.rangeOf(p(71), 9).means));
  assert.ok(p(74).notSent && p(74).momentary && /127/.test(p(74).actedOn) && /not checked/.test(p(74).actedOn), 'Roll: acted on, with what is not checked');
  // Pattern length (2026-11-10): the unit sent every value 0 to 63, never 64, and shows them as 1 to 64 steps
  { const len = p(13); assert.ok(len.min === 0 && len.max === 63 && len.displayOffset === 1 && len.encoding === 'unit' && !len.notSent, 'Pattern length CC 13: 0-63, shown as 1-64'); }
});

test('"selections" noted in the chart match the number of options we offer', () => {
  const counts = { 38: 8, 40: 4, 43: 4, 70: 10 };
  for (const [cc, n] of Object.entries(counts)) assert.strictEqual(P.paramFor(+cc).options.length, n, 'CC ' + cc);
  assert.strictEqual(P.paramFor(76).options.length, 3); // OFF / ON / PLAY
  assert.strictEqual(P.paramFor(73).options.length, 8); // 4 roll types + 4 fills (manual 4.5)
});

test('default element notes are the ones in the manual (7.10)', () => {
  const expected = { kick1: 36, kick2: 35, snare: 38, clap: 39, rim: 37, chh: 42, ohh: 46, tom1: 41, tom2: 43, cymbal: 49, ride: 51, cowbell: 56 };
  assert.strictEqual(P.ELEMENTS.length, 12);
  for (const e of P.ELEMENTS) assert.strictEqual(e.note, expected[e.id], e.id);
  assert.deepStrictEqual(P.ELEMENTS.find(e => e.id === 'snare').extraNotes, [40]);
  assert.strictEqual(P.elementForNote(40).id, 'snare');
  assert.strictEqual(P.noteName(36), 'C2'); // the manual calls note 36 "C2"
});

test('six analog elements, in the order of the unit; PCM-only elements have level/tune/decay', () => {
  assert.deepStrictEqual(P.ELEMENTS.filter(e => e.analog).map(e => e.id), ['kick1', 'kick2', 'snare', 'chh', 'ohh', 'clap']);
  for (const e of P.ELEMENTS.filter(e => !e.analog)) assert.deepStrictEqual(e.params.map(p => p.id), ['level', 'tune', 'decay']);
});

test('paramsFor: analog sound shows all controls; a PCM sound shows level/tune/decay as continuous', () => {
  const kick1 = P.ELEMENTS.find(e => e.id === 'kick1');
  assert.strictEqual(P.paramsFor(kick1, 1).length, 7);
  assert.deepStrictEqual(P.paramsFor(kick1, 3).map(p => p.id), ['level', 'tune', 'decay']);
  const chh = P.ELEMENTS.find(e => e.id === 'chh');
  assert.strictEqual(P.paramsFor(chh, 1).find(p => p.id === 'tune').kind, 'select');
  assert.strictEqual(P.paramsFor(chh, 2).find(p => p.id === 'tune').kind, 'range');
  const clap = P.ELEMENTS.find(e => e.id === 'clap');
  assert.deepStrictEqual(P.paramsFor(clap, 1).map(p => p.cc + ':' + p.id + ':' + p.kind), ['36:level:range', '38:decay:select'], 'the analog clap has no Tune');
  assert.deepStrictEqual(P.paramsFor(clap, 4).map(p => p.cc + ':' + p.id + ':' + p.kind), ['36:level:range', '37:tune:range', '38:decay:range'], 'a PCM clap has Tune on CC 37');
  // where the unit was seen sending 0-127 for a PCM sound the control is plain; elsewhere it carries the "?"
  const enc = (e, id) => P.paramsFor(e, 2).find(p => p.id === id).encoding;
  assert.deepStrictEqual([enc(chh, 'tune'), enc(clap, 'decay'), enc(chh, 'decay'), enc(kick1, 'tune')], ['unit', 'unit', 'unit', 'unit']);
  // every Tune and Decay a PCM sound has on a bottom-row element was seen on the unit (2026-11-10): none carries a "?"
  for (const e of P.ELEMENTS.filter(x => x.analog)) for (const s of [2, 3, 4, 5]) for (const q of P.paramsFor(e, s).filter(x => x.id !== 'level')) assert.notStrictEqual(q.encoding, 'unconfirmed', e.name + ' sound ' + s + ' ' + q.label);
  const tom = P.ELEMENTS.find(e => e.id === 'tom1');
  assert.strictEqual(P.paramsFor(tom, 3), tom.params);
});

test('channel messages', () => {
  assert.deepStrictEqual(P.msg.cc(10, 21, 64), [0xB9, 21, 64]);
  assert.deepStrictEqual(P.msg.cc(1, 127, 0), [0xB0, 127, 0]);
  assert.deepStrictEqual(P.msg.noteOn(10, 36, 127), [0x99, 36, 127]);
  assert.deepStrictEqual(P.msg.noteOff(16, 36), [0x8F, 36, 0]);
  assert.deepStrictEqual(P.msg.programChange(10, 1), [0xC9, 0]);   // Program Change 0 recalls kit 1 (manual 7.12)
  assert.deepStrictEqual(P.msg.programChange(10, 100), [0xC9, 99]);
  assert.deepStrictEqual(P.msg.allNotesOff(10), [0xB9, 123, 0]);
  assert.deepStrictEqual([P.msg.clock(), P.msg.start(), P.msg.continue(), P.msg.stop()], [[0xF8], [0xFA], [0xFB], [0xFC]]);
});

test('invalid values are refused instead of being sent', () => {
  assert.throws(() => P.msg.cc(0, 1, 1), /channel/);
  assert.throws(() => P.msg.cc(17, 1, 1), /channel/);
  assert.throws(() => P.msg.cc(10, 128, 1), /CC number/);
  assert.throws(() => P.msg.cc(10, 1, 128), /CC value/);
  assert.throws(() => P.msg.cc(10, 1, -1), /CC value/);
  assert.throws(() => P.msg.cc(10, 1, 1.5), /CC value/);
  assert.throws(() => P.msg.programChange(10, 0), /Kit/);
  assert.throws(() => P.msg.programChange(10, 101), /Kit/);
  assert.throws(() => P.msg.noteOn(10, 36, 200), /velocity/);
});

test('SysEx messages are exactly the ones printed in the manual (chart page 4)', () => {
  const hex = a => P.hex(a);
  assert.strictEqual(hex(P.sysex.enterSetupMode()), 'F0 00 21 1A 02 02 11 01 7F F7');
  assert.strictEqual(hex(P.sysex.setting('programChangeReceive', false)), 'F0 00 21 1A 02 02 21 00 06 00 F7');
  assert.strictEqual(hex(P.sysex.setting('programChangeReceive', true)), 'F0 00 21 1A 02 02 21 00 06 01 F7');
  assert.strictEqual(hex(P.sysex.setting('programChangeSend', false)), 'F0 00 21 1A 02 02 21 00 08 00 F7');
  assert.strictEqual(hex(P.sysex.setting('programChangeSend', true)), 'F0 00 21 1A 02 02 21 00 08 01 F7');
  // MIDI Soft Thru: IK's editor writes setting 02; the manual's 07 is a separate setting on the unit (2026-11-11)
  assert.strictEqual(hex(P.sysex.setting('softThru', false)), 'F0 00 21 1A 02 02 21 00 02 00 F7');
  assert.strictEqual(hex(P.sysex.setting('softThru', true)), 'F0 00 21 1A 02 02 21 00 02 01 F7');
  { const st = P.SETTINGS.find(x => x.id === 'softThru'); assert.ok(st.manualCode === 0x07 && /separate settings/.test(st.note) && /not been checked/.test(st.note)); }
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x21, 0, 0x07, 0, 0xF7]), /the manual's code for MIDI Soft Thru, not the setting IK's editor uses/);
  assert.strictEqual(hex(P.sysex.setting('interfaceMode', false)), 'F0 00 21 1A 02 02 21 00 0B 00 F7');
  assert.strictEqual(hex(P.sysex.setting('interfaceMode', true)), 'F0 00 21 1A 02 02 21 00 0B 01 F7');
  assert.strictEqual(hex(P.sysex.getVersion()), 'F0 00 21 1A 02 02 12 F7');
  assert.throws(() => P.sysex.setting('nope', true));
  // Sync mode (setup parameter 0C): 00 INTERNAL, 01 USB, 02 EXTERNAL, as the unit's display shows them
  assert.strictEqual(hex(P.sysex.setting('syncMode', 0)), 'F0 00 21 1A 02 02 21 00 0C 00 F7');
  assert.strictEqual(hex(P.sysex.setting('syncMode', 2)), 'F0 00 21 1A 02 02 21 00 0C 02 F7');
  assert.throws(() => P.sysex.setting('syncMode', 3));
  assert.throws(() => P.sysex.setting('softThru', 2));
  assert.strictEqual(hex(P.sysex.readSetting('syncMode')), 'F0 00 21 1A 02 02 22 00 0C F7');
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x00, 0x0C, 0x01, 0xF7]), /reply: Sync mode USB/);
  assert.match(P.describe(P.sysex.setting('syncMode', 2)), /Sync mode EXTERNAL/);
  // reading them, as IK's editor does when it starts: 22 00 pp, reply 00 22 00 pp vv
  assert.strictEqual(hex(P.sysex.readSetting('programChangeReceive')), 'F0 00 21 1A 02 02 22 00 06 F7');
  assert.strictEqual(hex(P.sysex.readSetting('softThru')), 'F0 00 21 1A 02 02 22 00 02 F7');
  assert.throws(() => P.sysex.readSetting('nope'));
  assert.deepStrictEqual(P.parseSetting([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x00, 0x02, 0x01, 0xF7]), { code: 2, value: 1 });
  assert.strictEqual(P.parseSetting([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0xF7]), null); // the empty reply a real unit sent for 01
  assert.deepStrictEqual(P.parseSettingNotice([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x15, 0x01, 0xF7]), { code: 0x15, value: 1 }); // song mode on (seen)
  assert.match(P.describe(P.sysex.readSetting('interfaceMode')), /asks for the MIDI Interface Mode setting/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x00, 0x08, 0x00, 0xF7]), /reply: Program Change send OFF/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x15, 0x01, 0xF7]), /notice: Song mode ON/); // setup parameter 15
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x21, 0xF7]), /reply: setting acknowledged/);
  // the unit's channels, changed on the unit (ALT + RIDE): 27 00 03 vv (MIDI IN) and 27 00 04 vv (MIDI OUT), 0-based (seen, 2026-11-14)
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x03, 0x08, 0xF7]), /notice: Unit listens on channel 9\)$/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x04, 0x09, 0xF7]), /notice: Unit sends on channel 10\)$/);
  assert.strictEqual(hex(P.sysex.setting('unitInChannel', 10)), 'F0 00 21 1A 02 02 21 00 03 0A F7'); // channel 11
  // the Tempo knob lock (ALT + TAP TEMPO) and the tempo knob, as the unit reported them (2026-11-14)
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x14, 0x00, 0xF7]), /notice: Tempo knob lock OFF\)$/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x14, 0x01, 0xF7]), /notice: Tempo knob lock ON \(locked: the knob shows LCK\)\)$/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x20, 0x18, 0x00, 0x7B, 0xF7]), /notice: Tempo 123 BPM\)$/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x20, 0x18, 0x00, 0x1E, 0xF7]), /notice: Tempo 30 BPM\)$/);   // the knob's minimum
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x20, 0x18, 0x02, 0x2B, 0xF7]), /notice: Tempo 299 BPM\)$/);  // and maximum: 2 * 128 + 43
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x20, 0x18, 0x01, 0x08, 0xF7]), /reply: Tempo 136 BPM\)$/); // the README's read reply
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x27, 0x00, 0x15, 0x01, 0xF7]), /notice: Song mode ON\)$/);
  // what a unit on channels 10 / 10 answered to 22 00 03 and 22 00 04: not the channels
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x00, 0x03, 0x7B, 0xF7]), /reply: setup parameter 03 = 7B \(not the unit's MIDI IN channel\)\)$/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x22, 0x00, 0x04, 0x00, 0xF7]), /reply: setup parameter 04 = 00 \(not the unit's MIDI OUT channel\)\)$/);
  assert.throws(() => P.sysex.setting('unitOutChannel', 16));
  assert.match(P.describe(P.sysex.readSetting('unitOutChannel')), /asks for the Unit sends on channel setting/);
  assert.match(P.describe([0xF0, 0, 0x21, 0x1A, 2, 2, 0x00, 0x11, 0xF7]), /reply: acknowledged \(command 11: Enter Setup Mode, song mode or starting a store\)/);
});

test('BOUNDARY: this editor never builds a firmware / update-mode message', () => {
  // The update-mode command is `11 00 "BOOT UNO" 00`. Nothing here may produce a command byte 0x11 other than the
  // documented Enter Setup Mode (11 01 7F) and the 11 01 05 IK's editor sends before the tempo, and no message may contain the text BOOT.
  const all = [P.sysex.getVersion(), P.sysex.enterSetupMode(), P.sysex.enterSetupMode(0x05), P.sysex.readCurrent(), P.sysex.readKit()];
  for (const bad of [0x00, 0x0A, 0x01, 0x7E]) assert.throws(() => P.sysex.enterSetupMode(bad), /7F or 05/);
  for (const s of P.SETTINGS) { if (s.cc != null) { assert.throws(() => P.sysex.setting(s.id, 1), /CC/); all.push(P.sysex.readSetting(s.id)); continue; } for (let v = s.range ? s.range[0] : 0; v <= (s.range ? s.range[1] : s.options ? s.options.length - 1 : 1); v++) all.push(P.sysex.setting(s.id, v)); all.push(P.sysex.readSetting(s.id)); }
  for (let k = 1; k <= 100; k++) all.push(P.sysex.readKitName(k), P.sysex.readPatternName(k), P.sysex.selectPattern(k), P.sysex.selectKit(k));
  for (let i = 0; i <= 12; i++) all.push(P.sysex.readPattern(i));
  for (let i = 1; i <= 12; i++) all.push(P.sysex.writePatternPart(i, []), P.sysex.writePatternPart(i, [Array.from({ length: 64 }, (_, k) => ({ step: k + 1, value: 127 }))]));
  for (const bad of [0, 13, 0x17]) assert.throws(() => P.sysex.writePatternPart(bad, []), /1-12/);
  all.push(P.sysex.startStore());
  all.push(P.sysex.songMode(true), P.sysex.songMode(false), P.sysex.readSongMode(), P.sysex.readSong(), P.sysex.writeSong({ length: 1, cells: [] }), P.sysex.writeSong({ length: 64, cells: Array.from({ length: 64 }, (_, i) => i % 3 ? i + 1 : null) }));
  for (const bad of [{ length: 0 }, { length: 65 }, { length: 2, cells: [101] }, { length: 2, cells: [0] }]) assert.throws(() => P.sysex.writeSong(bad), /song|Pattern/i);
  all.push(P.sysex.writePatternLengthSwing({ length: 16, swing: 50 }), P.sysex.writePatternLengthSwing({ length: 64, swing: 70 }));
  for (const bad of [{ length: 0, swing: 50 }, { length: 65, swing: 50 }, { length: 16, swing: 128 }]) assert.throws(() => P.sysex.writePatternLengthSwing(bad), /length|swing/i);
  const kitData = Array.from({ length: P.KIT_LAYOUT.length }, (_, i) => i & 0x7F);
  for (const k of [1, 50, 100]) all.push(P.sysex.storeKit(k, kitData), P.sysex.storeKitName(k, 'X'.repeat(P.PATTERN_NAME_MAX)), P.sysex.storeKitName(k, ''), P.sysex.storePatternName(k, '')); // empty names: the user's decision, 2026-11-24
  for (const bad of [0, 101]) assert.throws(() => P.sysex.storeKit(bad, kitData), /Kit/);
  for (const bad of [[], kitData.slice(1), kitData.concat(0), kitData.map((b, i) => i ? b : 0x80)]) assert.throws(() => P.sysex.storeKit(1, bad), /data bytes/);
  for (const bad of ['X'.repeat(P.PATTERN_NAME_MAX + 1), 'café']) assert.throws(() => P.sysex.storeKitName(1, bad), /name/i);
  for (const p of [1, 50, 100]) all.push(...P.storePatternMessages(p, { length: 64, swing: 70, name: 'X'.repeat(P.PATTERN_NAME_MAX), parts: { 1: [Array.from({ length: 64 }, (_, k) => ({ step: k + 1, value: 127 }))] } }));
  for (const bad of [0, 101]) assert.throws(() => P.sysex.storePatternPart(bad, 1, []), /Pattern/);
  for (const bad of [-1, 13, 0x20]) assert.throws(() => P.sysex.storePatternPart(1, bad, []), /1-12/);
  for (const bad of ['X'.repeat(P.PATTERN_NAME_MAX + 1), 'caf\u00e9', 'a\u0000b', 'tab\t']) assert.throws(() => P.sysex.storePatternName(1, bad), /name/i);
  for (const bad of [-1, 13, 0x13, 0x17, 1.5]) assert.throws(() => P.sysex.readPattern(bad), /0-12/); // 37 03 only reads; 36 03 1x (writePatternPart) is the write
  for (const m of all) {
    const text = String.fromCharCode(...m.filter(b => b >= 32 && b < 127));
    assert.ok(!/BOOT|UNO/.test(text.replace(/\s/g, '')), 'unexpected text in ' + P.hex(m));
    if (m[6] === 0x11) assert.ok(['11 01 7F F7', '11 01 05 F7', '11 01 0A F7', '11 04 01 F7', '11 04 00 F7'].includes(P.hex(m.slice(6))), 'setup mode, store or song mode: ' + P.hex(m));
  }
  assert.deepStrictEqual(Object.keys(P.sysex).sort(), ['enterSetupMode', 'getVersion', 'readCurrent', 'readKit', 'readKitName', 'readPattern', 'readPatternName', 'readSetting', 'readSong', 'readSongMode', 'selectKit', 'selectPattern', 'setting', 'songMode', 'startStore', 'storeKit', 'storeKitName', 'storePatternName', 'storePatternPart', 'writePatternLengthSwing', 'writePatternPart', 'writeSong']);
  // The kit and pattern requests only read: uno-drum-utils lists 28 (write a name), 36 (write pattern data), 21 (write a setup
  // parameter), 33/35 (switch kit/pattern) and 11 01 0A (start writing) as the ones that change the unit. Of these only 35 00 pp
  // and 33 kk (select a pattern or a kit, as IK's editor does; the user's decisions, 2026-11-12 and 2026-11-13) are built: they
  // change what is selected, not what is stored.
  for (const m of all) assert.ok([0x12, 0x11, 0x21, 0x22, 0x14, 0x37, 0x29, 0x35, 0x33, 0x36, 0x28].includes(m[6]), 'unexpected command in ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x22)) assert.ok(m.length === 10 && m[7] === 0x00 && (P.SETTINGS.some(st => st.code === m[8]) || m[8] === 0x15), 'only the settings on the MIDI panel, and song mode (15), are read: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x35)) assert.ok(m.length === 10 && m[7] === 0x00 && m[8] >= 1 && m[8] <= 100 && m[9] === 0xF7, 'select pattern is exactly 35 00 pp: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x37)) assert.ok(m.length === 10 && (m[7] === 0x00 && m[8] === 0x00 || m[7] === 0x03 && m[8] <= 12 || m[7] === 0x04 && m[8] === 0x00) && m[9] === 0xF7, 'the only 37 requests are 37 00 00 (kit), 37 03 ii (pattern part) and 37 04 00 (song): ' + P.hex(m));
  // 36 03 (10 + ii): changing the pattern being edited, as IK's editor does (the user's decision, 2026-11-17). Not stored: storing
  // (11 01 0A, then 28 03 pp ...) is not built.
  // 36 03 10 LL SS: the length and swing, as IK's editor's CLEAR PATTERN sends them (the user's request, 2026-11-19)
  for (const m of all.filter(x => x[6] === 0x36 && x[7] === 0x03 && x[8] === 0x10)) assert.ok(m.length === 12 && m[7] === 0x03 && m[9] >= 1 && m[9] <= 64 && m[10] <= 0x7F, 'a length and swing write is exactly 36 03 10 LL SS: ' + P.hex(m));
  // 36 04 00 + the song: writing the song, as IK's editor does (the user's decision, 2026-11-26)
  for (const m of all.filter(x => x[6] === 0x36 && x[7] === 0x04)) assert.ok(m[8] === 0x00 && m[9] >= 1 && m[9] <= 64 && m.length === 11 + Math.ceil(m[9] / 7) + m[9] && P.decodeSong([...m.slice(0, 6), 0x00, 0x37, 0x04, 0x00, ...m.slice(9)]).ok, 'a song write is exactly 36 04 00 and a song: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x36 && x[7] === 0x03 && x[8] !== 0x10)) assert.ok(m[7] === 0x03 && m[8] >= 0x11 && m[8] <= 0x1C && P.decodePatternPart([...m.slice(0, 6), 0x00, 0x37, 0x03, m[8] - 0x10, 0, 0, ...m.slice(9)]).ok, 'a pattern write is exactly 36 03 1x and an instrument part: ' + P.hex(m));
  // 28 03 pp xx / 28 02 pp 00: storing a pattern, as IK's editor's STORE does (the user's decision, 2026-11-17). Pattern slots only:
  // no kit is ever stored (28 01, 28 00 in uno-drum-utils). 60: part 00 sent first, which keeps Length and Swing (the user, 2026-11-24).
  // 28 00 kk 00 + the kit's data / 28 01 kk 00 + name: storing a kit, as IK's editor's kit STORE does (the user's request, 2026-11-19)
  for (const m of all.filter(x => x[6] === 0x28 && x[7] <= 0x01)) assert.ok(m[8] >= 1 && m[8] <= 100 && m[9] === 0x00 && (m[7] === 0x00 ? m.length === 11 + P.KIT_LAYOUT.length : m.length <= 11 + P.PATTERN_NAME_MAX), 'a kit store message is 28 00 kk 00 + the kit or 28 01 kk 00 + name: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x28 && x[7] > 0x01)) assert.ok(m[8] >= 1 && m[8] <= 100 && (m[7] === 0x03 && [0x40, ...Array.from({ length: 12 }, (_, i) => 0x41 + i), 0x6C, 0x60].includes(m[9]) || m[7] === 0x02 && m[9] === 0x00 && m.length <= 11 + P.PATTERN_NAME_MAX), 'a store message is 28 03 pp (40 + part) or 28 02 pp 00 + name: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x33)) assert.ok(m.length === 9 && m[7] >= 1 && m[7] <= 100 && m[8] === 0xF7, 'select kit is exactly 33 kk: ' + P.hex(m));
  for (const m of all.filter(x => x[6] === 0x21)) {
    const st = P.SETTINGS.find(x => x.code === m[8]), v = st && st.wide ? m[9] * 128 + m[10] : m[9];
    assert.ok(st && m[7] === (st.wide ? 0x20 : 0x00) && m.length === (st.wide ? 12 : 11) && P.settingValueText(st, v) != null, 'only the settings on the MIDI panel are written, with their own values: ' + P.hex(m));
  }
  assert.ok(all.filter(x => x[6] === 0x21 && x[7] === 0x20).every(m => m[8] === 0x18), 'the only two-byte write is the tempo');
});

// Replies captured from a real unit (firmware 1.0.3, 2026-11-09) while IK's editor started up.
const H = s => s.trim().split(/\s+/).map(x => parseInt(x, 16));
const KIT_REPLY = H('F0 00 21 1A 02 02 00 37 00 00 04 04 01 04 03 04 03 00 00 00 00 00 00 00 62 52 7F 00 62 41 7F 00 7F 0A 7F 00 7F 25 7F 00 7F 41 7F 00 7F 77 43 00 78 40 50 7E 14 55 45 00 7F 1E 3C 17 00 7F 28 3C 4D 7F 00 78 38 42 00 7F 00 7F 00 68 7F 7F 28 0F 00 00 64 5F F7');
const CURRENT_REPLY = H('F0 00 21 1A 02 02 00 14 02 00 08 02 1D F7');
const NAME_KIT1 = H('F0 00 21 1A 02 02 00 29 01 01 01 4D 79 20 46 69 72 73 74 20 4B 69 74' + ' 00'.repeat(20) + ' F7');
const NAME_KIT4 = H('F0 00 21 1A 02 02 00 29 01 04 01' + ' 00'.repeat(32) + ' F7');
const NAME_PATTERN3 = H('F0 00 21 1A 02 02 00 29 02 03 01 34 2D 42 41 52 20 48 52 44 46 4C 52' + ' 00'.repeat(19) + ' 28 F7'); // note the 28 at the very end

test('read requests (IK\'s editor makes them; first described by uno-drum-utils): bytes, kit numbers 1-100', () => {
  assert.strictEqual(P.hex(P.sysex.readCurrent()), 'F0 00 21 1A 02 02 14 F7');
  assert.strictEqual(P.hex(P.sysex.readKit()), 'F0 00 21 1A 02 02 37 00 00 F7');
  assert.strictEqual(P.hex(P.sysex.readKitName(29)), 'F0 00 21 1A 02 02 29 01 1D 00 F7');
  assert.strictEqual(P.hex(P.sysex.readKitName(100)), 'F0 00 21 1A 02 02 29 01 64 00 F7');
  for (const bad of [0, 101, 1.5, -1]) assert.throws(() => P.sysex.readKitName(bad), /Kit/);
  // pattern names: the request IK's editor makes for patterns 1 to 100 (USB capture, 2026-11-11), and the start of its reply
  assert.strictEqual(P.hex(P.sysex.readPatternName(1)), 'F0 00 21 1A 02 02 29 02 01 00 F7');
  assert.strictEqual(P.hex(P.sysex.readPatternName(100)), 'F0 00 21 1A 02 02 29 02 64 00 F7');
  for (const bad of [0, 101, 1.5, -1]) assert.throws(() => P.sysex.readPatternName(bad), /Pattern/);
  assert.deepStrictEqual(P.REPLY.patternName(3), [0x00, 0x29, 0x02, 3]);
  // selecting a pattern: the bytes IK's editor sent for patterns 2, 3 and 1 (USB capture, 2026-11-12), and what the unit answered
  assert.strictEqual(P.hex(P.sysex.selectPattern(2)), 'F0 00 21 1A 02 02 35 00 02 F7');
  assert.strictEqual(P.hex(P.sysex.selectPattern(100)), 'F0 00 21 1A 02 02 35 00 64 F7');
  for (const bad of [0, 101, 1.5, -1]) assert.throws(() => P.sysex.selectPattern(bad), /Pattern/);
  assert.deepStrictEqual(P.REPLY.selectPattern, [0x00, 0x35]);
  const HDR = [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02];
  assert.deepStrictEqual(P.parsePatternNotice([...HDR, 0x34, 0x00, 0x02, 0x02, 0xF7]), { pattern: 2, second: 2 });
  assert.deepStrictEqual(P.parsePatternNotice([...HDR, 0x34, 0x00, 0x60, 0x62, 0xF7]), { pattern: 96, second: 98 }); // song mode, 2026-11-11
  assert.strictEqual(P.parsePatternNotice([...HDR, 0x00, 0x35, 0xF7]), null);
  assert.strictEqual(P.parsePatternNotice([...HDR, 0x34, 0x00, 0x00, 0x00, 0xF7]), null);
  assert.match(P.describe(P.sysex.selectPattern(3)), /\(selects pattern 3\)$/);
  assert.match(P.describe([...HDR, 0x00, 0x35, 0xF7]), /\(reply: pattern selected\)$/);
  assert.match(P.describe([...HDR, 0x34, 0x00, 0x03, 0x03, 0xF7]), /\(notice: pattern 3\)$/);
  assert.match(P.describe([...HDR, 0x34, 0x00, 0x60, 0x62, 0xF7]), /\(notice: pattern 96 \(second byte 98\)\)$/);
  assert.deepStrictEqual(P.REPLY.kitName(29), [0x00, 0x29, 0x01, 29]);
  // selecting a kit: the bytes IK's editor sent for kits 3, 2 and 4 (USB captures, 2026-11-11 and 2026-11-12), and what the unit answered
  assert.strictEqual(P.hex(P.sysex.selectKit(4)), 'F0 00 21 1A 02 02 33 04 F7');
  assert.strictEqual(P.hex(P.sysex.selectKit(1)), 'F0 00 21 1A 02 02 33 01 F7');
  assert.strictEqual(P.hex(P.sysex.selectKit(100)), 'F0 00 21 1A 02 02 33 64 F7');
  for (const bad of [0, 101, 1.5, -1]) assert.throws(() => P.sysex.selectKit(bad), /Kit/);
  assert.deepStrictEqual(P.REPLY.selectKit, [0x00, 0x33]);
  assert.deepStrictEqual(P.parseKitNotice([...HDR, 0x32, 0x04, 0x04, 0xF7]), { kit: 4, second: 4 });
  assert.deepStrictEqual(P.parseKitNotice([...HDR, 0x32, 0x63, 0x64, 0xF7]), { kit: 99, second: 100 });
  assert.strictEqual(P.parseKitNotice([...HDR, 0x00, 0x33, 0xF7]), null);
  assert.strictEqual(P.parseKitNotice([...HDR, 0x32, 0x00, 0x00, 0xF7]), null);
  assert.strictEqual(P.parseKitNotice([...HDR, 0x32, 0x04, 0xF7]), null);
  assert.strictEqual(P.parsePatternNotice([...HDR, 0x32, 0x04, 0x04, 0xF7]), null);
  assert.match(P.describe(P.sysex.selectKit(4)), /\(selects kit 4\)$/);
  assert.match(P.describe([...HDR, 0x00, 0x33, 0xF7]), /\(reply: kit selected\)$/);
  assert.match(P.describe([...HDR, 0x32, 0x04, 0x04, 0xF7]), /\(notice: kit 4\)$/);
  assert.match(P.describe([...HDR, 0x32, 0x63, 0x64, 0xF7]), /\(notice: kit 99 \(second byte 100\)\)$/);
});

test('the captured kit reply has exactly the layout of uno-drum-utils\' decode_kit.py', () => {
  const k = P.decodeKit(KIT_REPLY);
  assert.strictEqual(P.KIT_LAYOUT.length, 74);
  assert.deepStrictEqual([k.ok, k.problems, k.notes, k.data.length], [true, [], [], 74]);
  assert.strictEqual(k.fields.filter(f => f.kind === 'fixed').length, 15);
  assert.ok(k.fields.filter(f => f.kind === 'fixed').every(f => f.value === 0));
  const cc = {}; for (const f of k.fields) if (f.cc != null) cc[f.cc] = f.ccValue;
  // sounds: the top-row elements as they are, the analog ones plus one (00 = An = CC value 1)
  assert.deepStrictEqual([87, 88, 86, 89, 90, 91].map(c => cc[c]), [4, 4, 1, 4, 3, 4]);       // Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal
  assert.deepStrictEqual([80, 81, 82, 84, 85, 83].map(c => cc[c]), [4, 1, 1, 1, 1, 1]);       // Kick 1 (byte 03), Kick 2, Snare, Closed HH, Open HH, Clap
  // levels, in the order of the elements
  assert.deepStrictEqual([48, 51, 45, 54, 57, 60, 20, 27, 31, 39, 42, 36].map(c => cc[c]), [98, 98, 127, 127, 127, 127, 120, 127, 127, 120, 127, 104]);
  assert.deepStrictEqual([21, 22, 23, 24, 25, 26].map(c => cc[c]), [64, 80, 126, 20, 85, 69]); // Kick 1 Tune, Snap, Decay, FM Tune, FM Amount, Sweep
  assert.deepStrictEqual([32, 33, 34, 35].map(c => cc[c]), [40, 60, 77, 127]);                 // Snare Tune, Snap, Decay, LPF
  assert.deepStrictEqual([40, 41, 43, 44, 38].map(c => cc[c]), [56, 66, 0, 127, 127]);         // HH Tune/Decay, Clap Decay
  assert.deepStrictEqual([cc[17], cc[18]], [40, 15]);                                           // Compressor, Drive
  assert.strictEqual(Object.keys(cc).length, 12 + 30 + 1 + 12 + 2);                             // 12 sounds, 30 section controls (analog sounds), Clap Tune, 12 levels, comp + drive
  assert.deepStrictEqual([k.fields[65].cc, k.fields[66].cc, k.fields[67].cc], [36, 37, 38], 'Clap Level, Tune and Decay, on the CCs the unit uses');
  assert.deepStrictEqual(k.fields.slice(72).map(f => f.value), [0x64, 0x5F]);
});

test('a kit reply that does not fit the layout is refused', () => {
  const sep = KIT_REPLY.slice(); sep[10 + 17] = 5;
  assert.deepStrictEqual([P.decodeKit(sep).ok, P.decodeKit(sep).problems], [false, ['byte 17 is 05, not 00']]);
  const short = KIT_REPLY.slice(0, -2).concat([0xF7]);
  assert.deepStrictEqual([P.decodeKit(short).ok, P.decodeKit(short).problems], [false, ['73 data bytes instead of 74']]);
  assert.strictEqual(P.decodeKit(CURRENT_REPLY).ok, false);
  const tail = KIT_REPLY.slice(); tail[10 + 73] = 0x11;
  assert.deepStrictEqual([P.decodeKit(tail).ok, P.decodeKit(tail).notes], [true, ['byte 73 is 11 (uno-drum-utils has 5F)']]); // unknown bytes are only noted
});

// Two replies to THIS editor's kit request from the same unit (2026-11-09, unit on kit 3): before and after Kick 1's
// and Tom 1's knobs and Tom 1's sound were changed on the unit. Each changed control's CC was received from the unit and
// matched its byte in the second reply (the editor's Check column, 8 agree, 0 differ).
const KIT3_BEFORE = H('F0 00 21 1A 02 02 00 37 00 00 05 05 01 04 03 03 00 00 00 00 01 00 00 00 7F 7F 7F 00 40 7F 59 00 7F 40 77 00 7F 40 7F 00 7F 77 17 00 7F 40 7F 00 78 32 50 2B 14 55 45 00 7F 38 51 55 00 62 52 7F 2B 4C 00 7F 60 7F 00 7F 40 4E 00 60 7F 50 28 0F 00 00 64 5F F7');
const KIT3_AFTER = H('F0 00 21 1A 02 02 00 37 00 00 01 05 01 04 03 03 00 00 00 00 01 00 00 00 7F 43 40 00 40 7F 59 00 7F 40 77 00 7F 40 7F 00 7F 77 17 00 7F 40 7F 00 7F 33 56 00 14 55 45 00 7F 38 51 55 00 62 52 7F 2B 4C 00 7F 60 7F 00 7F 40 4E 00 60 7F 50 28 0F 00 00 64 5F F7');
const KIT3_CHECKS = { 87: 1, 48: 127, 49: 67, 50: 64, 20: 127, 21: 51, 22: 86, 23: 0 }; // CC -> value the unit sent

test('the bytes marked confirmed are the ones a real unit confirmed, and the replies to this editor fit the layout', () => {
  const before = P.decodeKit(KIT3_BEFORE), after = P.decodeKit(KIT3_AFTER);
  assert.deepStrictEqual([before.ok, before.notes, after.ok, after.notes], [true, [], true, []]);
  const confirmed = after.fields.filter(f => f.confirmed);
  assert.deepStrictEqual(confirmed.map(f => f.offset), P.KIT_CONFIRMED.bytes);
  assert.deepStrictEqual(Object.fromEntries(confirmed.map(f => [f.cc, f.ccValue])), KIT3_CHECKS, 'each confirmed byte holds the value the unit sent for its CC');
  const changed = after.fields.filter((f, i) => f.value !== before.fields[i].value).map(f => f.offset);
  assert.deepStrictEqual(changed, [0, 15, 16, 38, 39, 40, 41], 'between the two reads only the bytes of the controls that were changed moved');
  assert.ok(changed.every(i => P.KIT_CONFIRMED.bytes.includes(i)));
  assert.ok(P.KIT_LAYOUT.every((f, i) => !f.confirmed === !P.KIT_CONFIRMED.bytes.includes(i)), 'no other byte is marked');
  assert.deepStrictEqual(P.parseCurrent(H('F0 00 21 1A 02 02 00 14 02 00 01 02 03 F7')), { pattern: 1, kit: 3, data: [2, 0, 1, 2, 3] }); // the unit showed kit 3
});

// The same unit, 2026-11-10, showing KIT 10 and PATTERN 10 (the editor read kit 10, pattern 10, no name). Clap sound 5 (PCM).
const KIT10 = H('F0 00 21 1A 02 02 00 37 00 00 01 01 01 05 05 01 00 00 00 00 04 04 00 00 01 7F 33 00 7E 7F 01 00 7F 43 0B 00 7F 7E 26 00 00 7F 01 00 7E 65 00 00 73 7F 00 7F 0D 7F 45 00 7F 00 3C 7F 00 7F 50 3C 0D 7F 00 49 00 7F 00 18 00 7E 00 4B 00 25 29 0F 00 00 64 5F F7');

test('a kit with a PCM clap: its Level, Tune and Decay bytes go to CC 36, 37 and 38', () => {
  const k = P.decodeKit(KIT10);
  assert.deepStrictEqual([k.ok, k.problems, k.notes], [true, [], []]);
  const cc = {}; for (const f of k.fields) if (f.cc != null) cc[f.cc] = f.ccValue;
  assert.deepStrictEqual([cc[83], cc[36], cc[37], cc[38]], [5, 75, 0, 37]); // 75 was also the last Clap Level (CC 36) in the user's log
  assert.deepStrictEqual([cc[84], cc[40], cc[85], cc[43]], [1, 0, 5, 0]);  // Closed HH An, Tune 0; Open HH sound 5, Tune 0
});

test('current kit and pattern, and names, from the captured replies', () => {
  assert.deepStrictEqual(P.parseCurrent(CURRENT_REPLY), { pattern: 8, kit: 29, data: [2, 0, 8, 2, 29] });
  assert.strictEqual(P.parseCurrent(H('F0 00 21 1A 02 02 00 14 02 00 03 02 63 F7')).kit, 99); // the README's example
  assert.strictEqual(P.parseCurrent(KIT_REPLY), null);
  assert.deepStrictEqual([P.parseName(NAME_KIT1).type, P.parseName(NAME_KIT1).number, P.parseName(NAME_KIT1).name], [1, 1, 'My First Kit']);
  assert.strictEqual(P.parseName(NAME_KIT4).name, '');
  assert.deepStrictEqual([P.parseName(NAME_PATTERN3).type, P.parseName(NAME_PATTERN3).name], [2, '4-BAR HRDFLR']); // stops at the first 00
  assert.strictEqual(P.parseName(H('F0 00 21 1A 02 02 01 29 03 F7')), null); // status 01, not a name
});

test('the monitor names the SysEx messages the editor sends and their replies', () => {
  const d = b => P.describe(b);
  assert.match(d(P.sysex.getVersion()), /\(firmware version query\)$/);
  assert.match(d(P.sysex.enterSetupMode()), /\(Enter Setup Mode\)$/);
  assert.match(d(P.sysex.setting('softThru', false)), /\(MIDI Soft Thru OFF\)$/);
  assert.match(d(P.sysex.readKit()), /\(asks for the current kit\)$/);
  assert.match(d(P.sysex.readKitName(29)), /\(asks for the name of kit 29\)$/);
  assert.match(d(P.sysex.readPatternName(8)), /\(asks for the name of pattern 8\)$/);
  assert.strictEqual(d(CURRENT_REPLY), 'SysEx (IK Multimedia UNO header) 12 data bytes  (reply: current kit 29, pattern 8)');
  assert.strictEqual(d(KIT_REPLY), 'SysEx (IK Multimedia UNO header) 83 data bytes  (reply: the current kit, 74 bytes)');
  assert.match(d(NAME_KIT1), /\(reply: name of kit 1: "My First Kit"\)$/);
  assert.match(d(NAME_PATTERN3), /\(reply: name of pattern 3: "4-BAR HRDFLR"\)$/);
  assert.match(d(H('F0 00 21 1A 02 02 00 22 00 05 01 F7')), /\(reply: setup parameter 05 = 01\)$/); // a setup parameter that is not one of the four
  assert.match(d(H('F0 00 21 1A 02 02 01 29 03 F7')), /\(status 01 for command 29\)$/);
  assert.strictEqual(d([0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7]), 'SysEx (other) 4 data bytes');
});

test('selections with the values the unit uses: those values are sent, and any value received lands on an option', () => {
  for (const cc of [12, 38, 40, 43, 70, 73]) {
    const p = P.paramFor(cc);
    p.values.forEach((v, i) => { assert.strictEqual(P.selectValue(p, i), v); assert.strictEqual(P.selectIndex(p, v), i, 'CC ' + cc + ' value ' + v); });
  }
  const decay = P.paramFor(38), tune = P.paramFor(40);
  assert.deepStrictEqual([0, 15, 16, 127].map(v => decay.options[P.selectIndex(decay, v)]), ['0', '0', '1', '7']); // 127: Clap Decay in kit 29
  // as the unit does (2026-11-10): a Clap Decay set with a PCM sound counts as the step below once An is chosen: 0-15 = 0, 16-31 = 1, 32-47 = 2 ...
  for (let v = 0; v < 128; v++) assert.strictEqual(P.selectIndex(decay, v), Math.floor(v / 16), 'Clap Decay ' + v);
  assert.ok(/16-31 step 1/.test(decay.stepBelowSeen), 'seen for the Clap Decay');
  // the hi-hat Tune: heard during a Tune stutter (2026-11-10), in bands of 32 = the step below, as selectIndex does it
  for (const cc of [40, 43]) {
    const hh = P.paramFor(cc);
    assert.ok(/0-31 step 1, 32-63 step 2, 64-95 step 3, 96-127 step 4/.test(hh.stepBelowSeen) && /not measured/.test(hh.stepBelowSeen), 'CC ' + cc + ': heard, and says the edges were not measured');
    for (let v = 0; v < 128; v++) assert.strictEqual(P.selectIndex(hh, v), Math.floor(v / 32), 'CC ' + cc + ' value ' + v);
  }
  assert.strictEqual(P.selectIndex(tune, 56), 1);                                                         // 56: Closed HH Tune in kit 29
  assert.strictEqual(P.selectValue(P.paramFor(76), 1), P.selectToValue(1, 3), 'the metronome still uses the placeholder');
});

test('selection encoding round-trips for every option count used', () => {
  for (const n of [3, 4, 8, 10]) {
    for (let i = 0; i < n; i++) {
      const v = P.selectToValue(i, n);
      assert.ok(v >= 0 && v <= 127);
      assert.strictEqual(P.valueToSelect(v, n), i, n + ' options, index ' + i);
    }
    assert.strictEqual(P.valueToSelect(127, n), n - 1);
    assert.strictEqual(P.valueToSelect(0, n), 0);
  }
});

test('parse / describe', () => {
  assert.deepStrictEqual(P.parse([0xB9, 21, 64]), { type: 'cc', channel: 10, cc: 21, value: 64 });
  assert.deepStrictEqual(P.parse([0x99, 36, 100]), { type: 'noteOn', channel: 10, note: 36, velocity: 100 });
  assert.deepStrictEqual(P.parse([0x99, 36, 0]), { type: 'noteOff', channel: 10, note: 36 });
  assert.deepStrictEqual(P.parse([0xC9, 4]), { type: 'programChange', channel: 10, program: 4, kit: 5 });
  assert.strictEqual(P.parse([0xF8]).type, 'clock');
  assert.strictEqual(P.parse([]).type, 'empty');
  assert.strictEqual(P.parse([0xF0, 0, 0x21, 0x1A, 2, 2, 0x12, 0xF7]).known, true);
  assert.strictEqual(P.parse([0xF0, 0x7E, 0xF7]).known, false);
  assert.match(P.describe([0xB9, 21, 64]), /CC 21 = 64 {2}\(Kick 1 Tune\)/);
  assert.match(P.describe([0xB9, 5, 1]), /not in the chart/);
  assert.match(P.describe([0xB9, 123, 0]), /All Notes Off/);
  assert.match(P.describe([0x99, 40, 127]), /Snare/);
  assert.match(P.describe([0xC9, 0]), /kit 1\b/);
  assert.doesNotThrow(() => P.describe([0xD0, 5]));
});

test('pad double velocity: the two halves of a pad, as seen on a real unit (the manual says 100, the unit sends 80)', () => {
  // Log from a real unit (firmware 1.0.3, 2026-11-09), Snare pad, option ON: a tap on the lower half, then on the upper half.
  assert.strictEqual(P.describe([0x99, 0x26, 0x50]), 'Note On 38 D2 vel 80  (Snare)  ch 10');
  assert.strictEqual(P.describe([0x89, 0x26, 0x00]), 'Note Off 38  ch 10');
  assert.strictEqual(P.describe([0x99, 0x26, 0x7F]), 'Note On 38 D2 vel 127  (Snare)  ch 10');
  assert.deepStrictEqual(P.PAD_VELOCITY, { high: 0x7F, low: 0x50 });
  assert.deepStrictEqual(P.msg.noteOn(10, 38, P.PAD_VELOCITY.low), [0x99, 0x26, 0x50]);
  assert.deepStrictEqual(P.msg.noteOn(10, 38, P.PAD_VELOCITY.high), [0x99, 0x26, 0x7F]);
  assert.deepStrictEqual(P.msg.noteOff(10, 38), [0x89, 0x26, 0x00]);
  const sw = P.paramFor(75);
  assert.strictEqual(sw.id, 'padDoubleVelocity');
  assert.match(sw.note, /80/);     // the note names the velocity seen on the unit ...
  assert.doesNotMatch(sw.note, /127 \(high\) or 100/); // ... not the manual's older claim
});

test('tempo: written as IK\'s editor does it (11 01 05, then 21 20 18 hi lo), read as 22 00 18, reply 00 22 20 18 hi lo', () => {
  // from IK's editor's USB capture (2026-11-14): 21 20 18 01 1F = 159, 21 20 18 00 42 = 66
  assert.strictEqual(P.hex(P.sysex.enterSetupMode(0x05)), 'F0 00 21 1A 02 02 11 01 05 F7');
  assert.strictEqual(P.hex(P.sysex.setting('tempo', 159)), 'F0 00 21 1A 02 02 21 20 18 01 1F F7');
  assert.strictEqual(P.hex(P.sysex.setting('tempo', 66)), 'F0 00 21 1A 02 02 21 20 18 00 42 F7');
  assert.strictEqual(P.hex(P.sysex.setting('tempo', 30)), 'F0 00 21 1A 02 02 21 20 18 00 1E F7');
  assert.strictEqual(P.hex(P.sysex.setting('tempo', 299)), 'F0 00 21 1A 02 02 21 20 18 02 2B F7');
  for (const bad of [29, 300, 120.5, true]) assert.throws(() => P.sysex.setting('tempo', bad), /Tempo/);
  assert.strictEqual(P.hex(P.sysex.readSetting('tempo')), 'F0 00 21 1A 02 02 22 00 18 F7');
  assert.deepStrictEqual(P.REPLY.setting(0x18), [0x00, 0x22, 0x20, 0x18]);
  assert.deepStrictEqual(P.parseSetting(H('F0 00 21 1A 02 02 00 22 20 18 01 08 F7')), { code: 0x18, value: 136 }); // uno-drum-utils' example
  assert.deepStrictEqual(P.parseSettingNotice(H('F0 00 21 1A 02 02 27 20 18 00 7B F7')), { code: 0x18, value: 123 });
  assert.strictEqual(P.settingValueText(P.SETTINGS.find(x => x.id === 'tempo'), 123), '123 BPM');
  assert.match(P.describe(P.sysex.setting('tempo', 159)), /Tempo 159 BPM/);
  assert.match(P.describe(P.sysex.enterSetupMode(0x05)), /Enter Setup Mode \(05/);
  // the knob lock: 21 00 14 vv (by analogy), read 22 00 14
  assert.strictEqual(P.hex(P.sysex.setting('tempoLock', true)), 'F0 00 21 1A 02 02 21 00 14 01 F7');
  assert.strictEqual(P.hex(P.sysex.readSetting('tempoLock')), 'F0 00 21 1A 02 02 22 00 14 F7');
  assert.match(P.describe(P.sysex.setting('tempoLock', false)), /Tempo knob lock OFF/);
});

test('Pad double velocity: read as setup parameter 0E, written only with CC 75', () => {
  assert.strictEqual(P.hex(P.sysex.readSetting('padDoubleVelocity')), 'F0 00 21 1A 02 02 22 00 0E F7');
  assert.throws(() => P.sysex.setting('padDoubleVelocity', 1), /CC 75/);
  assert.deepStrictEqual(P.parseSettingNotice(H('F0 00 21 1A 02 02 27 00 0E 01 F7')), { code: 0x0E, value: 1 }); // the user's monitor, 2026-11-15
  assert.match(P.describe(H('F0 00 21 1A 02 02 27 00 0E 00 F7')), /notice: Pad double velocity OFF/);
});

test('Metronome: read as setup parameter 0D (OFF, ON, PLY), written only with CC 76', () => {
  assert.strictEqual(P.hex(P.sysex.readSetting('metronome')), 'F0 00 21 1A 02 02 22 00 0D F7');
  assert.throws(() => P.sysex.setting('metronome', 2), /CC 76/);
  assert.deepStrictEqual(P.parseSettingNotice(H('F0 00 21 1A 02 02 27 00 0D 02 F7')), { code: 0x0D, value: 2 }); // the user's monitor, 2026-11-15
  assert.match(P.describe(H('F0 00 21 1A 02 02 27 00 0D 02 F7')), /notice: Metronome PLY/);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 22 00 0D 00 F7')), /reply: Metronome OFF/);
});

test('Pad note length: read as setup parameter 0F (0-127), written only with CC 77', () => {
  const s = P.SETTINGS.find(x => x.id === 'padNoteLength');
  assert.strictEqual(P.hex(P.sysex.readSetting('padNoteLength')), 'F0 00 21 1A 02 02 22 00 0F F7');
  assert.throws(() => P.sysex.setting('padNoteLength', 64), /CC 77/);
  assert.deepStrictEqual(P.parseSetting(H('F0 00 21 1A 02 02 00 22 00 0F 0A F7')), { code: 0x0F, value: 10 }); // uno-drum-utils' default
  assert.strictEqual(P.settingValueText(s, 64), '64 ms');
  assert.strictEqual(P.settingValueText(s, 0), '0 (held until the next note)');
  assert.strictEqual(P.settingValueText(s, 128), null);
});

// ---------------------------------------------------------------- reading patterns
const PATTERNS = require('./pattern-samples');

test('readPattern is 37 03 ii, and its reply starts 00 37 03 ii', () => {
  assert.strictEqual(P.hex(P.sysex.readPattern(0)), 'F0 00 21 1A 02 02 37 03 00 F7');
  assert.strictEqual(P.hex(P.sysex.readPattern(12)), 'F0 00 21 1A 02 02 37 03 0C F7');
  assert.deepStrictEqual(P.REPLY.patternPart(7), [0x00, 0x37, 0x03, 0x07]);
  assert.match(P.describe(P.sysex.readPattern(0)), /asks for the pattern's length and swing/);
  assert.match(P.describe(P.sysex.readPattern(7)), /asks for the pattern's Kick 1 steps/);
});

test('every part of the patterns a unit sent fits the layout, byte for byte', () => {
  for (const [p, list] of Object.entries(PATTERNS)) for (const m of list) {
    const d = P.decodePatternPart(m);
    assert.ok(d.ok, 'pattern ' + p + ' part ' + m[9] + ': ' + d.problems.join('; '));
    assert.deepStrictEqual(d.notes.filter(n => !((p === '21' || p === '60') && /second bitfield is set/.test(n))), [], 'pattern ' + p + ' part ' + m[9]); // pattern 21: the automation second bitfield, noted as not understood yet
    // the instrument list in every part names exactly the parts the unit sent
    assert.deepStrictEqual(d.instruments, list.map(x => x[9]).filter(x => x), 'pattern ' + p + ' part ' + m[9]);
    if (d.part) assert.strictEqual(d.blocks.length, P.ELEMENTS[d.part - 1].id === 'kick1' ? 8 : P.ELEMENTS[d.part - 1].id === 'kick2' ? 5 : P.ELEMENTS[d.part - 1].id === 'snare' ? 6 : 4);
  }
});

test('length and swing, steps and values', () => {
  const part = (p, ii) => P.decodePatternPart(PATTERNS[p].find(m => m[9] === ii));
  const steps = b => b.steps.map(s => s.step + '=' + s.value).join(' ');
  assert.deepStrictEqual([part(98, 0).length, part(98, 0).swing, part(3, 0).length, part(5, 0).swing], [16, 50, 64, 70]);
  assert.strictEqual(steps(part(98, 3).blocks[0]), '4=127 7=80 10=127 13=80 16=80'); // Rim, HIGH and LOW trigs
  assert.strictEqual(steps(part(98, 7).blocks[0]), '1=127 5=127 9=127 13=127');
  const hh = part(3, 10).blocks[0]; // 64 steps: last step 64, 10 bitfield bytes
  assert.deepStrictEqual([hh.last, hh.bitfield.length, hh.lateBits.length, hh.steps.length, hh.steps[hh.steps.length - 1].step], [64, 10, 10, 20, 64]);
  const cow = part(5, 4).blocks;
  assert.deepStrictEqual(cow.map(b => b.label), ['Velocity', 'Level', 'Tune', 'Decay']);
  assert.strictEqual(steps(cow[2]), '9=6 12=17 15=20');
  const kick = part(5, 7).blocks;
  assert.deepStrictEqual(kick.map(b => b.label), ['Velocity', 'Level', 'Tune', 'Decay', 'Snap', 'FM Tune', 'FM Amount', 'Sweep Time']);
  assert.ok(kick.every(b => b.steps.map(s => s.step).join() === '1,4,7,9'), 'each block has its own copy of the steps');
  assert.strictEqual(steps(kick[7]), '1=69 4=46 7=36 9=70');
  assert.ok(kick[0].confirmed && kick[2].confirmed && kick[3].confirmed && kick.slice(4).every(b => /by eye/.test(b.confirmed)));
  const snare = part(98, 9).blocks;
  assert.ok(snare[4].confirmed && snare[5].confirmed && part(98, 8).blocks[4].confirmed, 'Snap of Kick 2 and the Snare, and the Snare\'s LPF, are seen too');
  for (const m of PATTERNS[5]) for (const b of P.decodePatternPart(m).blocks || []) assert.ok(b.confirmed, 'every block is seen on a unit: ' + m[9] + '/' + (b.index + 1));
  assert.strictEqual(steps(part(5, 8).blocks[4]), '1=29 9=127'); // Kick 2 Snap
  assert.deepStrictEqual(part(5, 9).blocks.slice(4).map(steps), ['5=104 13=82', '5=0 13=127']); // Snare Snap, LPF
});

test('the instrument list: m1 bits 0-5 = instruments 7-12, m2 bits 1-6 = instruments 1-6', () => {
  assert.deepStrictEqual(P.patternMaskInstruments(0x1F, 0x08), [3, 7, 8, 9, 10, 11]);
  assert.deepStrictEqual(P.patternMaskInstruments(0x3E, 0x0C), [2, 3, 8, 9, 10, 11, 12]);
  assert.deepStrictEqual(P.patternMaskInstruments(0x3F, 0x16), [1, 2, 4, 7, 8, 9, 10, 11, 12]);
  assert.deepStrictEqual(P.patternMaskInstruments(0x39, 0x26), [1, 2, 5, 7, 10, 11, 12]); // IK's editor read exactly these (USB capture, 2026-11-12)
  assert.deepStrictEqual(P.patternMaskInstruments(0x00, 0x40), [6]);
  assert.deepStrictEqual(P.patternMaskInstruments(0x3F, 0x7E), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // all 12 (pattern 5, 2026-11-16)
  assert.match(P.decodePatternPart(H('F0 00 21 1A 02 02 00 37 03 00 40 01 10 32 F7')).notes.join(), /bits 6, 7 set, not seen before/);
});

test('a part that does not fit the layout is reported, not decoded', () => {
  const short = PATTERNS[98][6].slice(0, -2).concat([0xF7]);
  assert.match(P.decodePatternPart(short).problems.join(), /ends before block 4/);
  const extra = PATTERNS[98][6].slice(0, -1).concat([0x00, 0xF7]);
  assert.match(P.decodePatternPart(extra).problems.join(), /1 bytes after the last block/);
  const cut = PATTERNS[98][1].slice(0, 16).concat([0xF7]);
  assert.match(P.decodePatternPart(cut).problems.join(), /ends inside block 1/);
  assert.match(P.decodePatternPart(H('F0 00 21 1A 02 02 00 37 03 00 00 00 41 32 F7')).problems.join(), /length 65 is not 1-64/);
  assert.strictEqual(P.decodePatternPart(H('F0 00 21 1A 02 02 00 37 00 00 F7')).ok, false);
  const pad = PATTERNS[98][6].slice(); pad[16] = 0x01; // a later hit on step 1 (second bitfield): its value is then the 7F, above the 0A a later hit can have
  assert.match(P.decodePatternPart(pad).notes.join(), /later hit value 7F \(step 1\) above 0A, not seen before/);
  assert.match(P.describe(PATTERNS[5].find(m => m[9] === 7)), /reply: pattern Kick 1, 32 values/);
});

test('pattern grid: the trigger cycle and the row order', () => {
  assert.deepStrictEqual([P.nextTrig(undefined), P.nextTrig(127), P.nextTrig(80)], [127, 80, null]); // empty -> HIGH -> LOW -> empty
  assert.deepStrictEqual([127, 104, 103, 91, 80, 1].map(P.trigLevel), ['high', 'high', 'low', 'low', 'low', 'low']); // other velocities: the nearer of the two
  assert.deepStrictEqual([P.nextTrig(104), P.nextTrig(85)], [80, null]);
  assert.strictEqual(P.trigLevel(null), null);
  assert.deepStrictEqual(P.PATTERN_ROWS.map(i => P.ELEMENTS[i - 1].name), ['Kick 1', 'Kick 2', 'Snare', 'Closed HH', 'Open HH', 'Clap', 'Tom 1', 'Tom 2', 'Rim', 'Cowbell', 'Ride', 'Cymbal']);
});

test('later hits: the second bitfield, its values first, then one velocity per step in either bitfield (patterns 57 and 37)', () => {
  const part = (p, ii) => P.decodePatternPart(PATTERNS[p].find(m => m[9] === ii));
  const show = b => b.steps.map(s => s.step + (s.main ? '' : '(no hit on the step)') + (s.late != null ? '+' + s.late : '') + '=' + s.value).join(' ');
  assert.strictEqual(show(part(57, 4).blocks[0]), '13+5=127 14+5=127 25+5=127 26+5=127 27+5=127 28=127 29=127 30=127'); // Cowbell: 13 hits heard
  assert.strictEqual(show(part(57, 10).blocks[0]), '9+5=127 10+5=127 19+5=127 20+5=127');
  assert.strictEqual(show(part(37, 9).blocks[0]), '1=127 5=127 9=127 10(no hit on the step)+3=127 11(no hit on the step)+7=127 13=127 14(no hit on the step)+3=127');
  assert.match(P.describe(PATTERNS[37][1]), /Snare, 7 values, 3 later hits\)$/);
  // written back byte for byte
  for (const p of [57, 37]) for (const m of PATTERNS[p].filter(x => x[9])) {
    const d = P.decodePatternPart(m);
    assert.strictEqual(P.hex(P.sysex.writePatternPart(d.part, d.blocks.map(b => b.steps))), P.hex([...m.slice(0, 6), 0x36, 0x03, 0x10 + d.part, ...m.slice(12)]), 'pattern ' + p + ' part ' + d.part);
  }
  // the other recording of pattern 37 (Roll type 32): step 11 has the later hit only, 12 to 14 both
  const a = P.decodePatternPart([0xF0, 0, 0x21, 0x1A, 2, 2, 0, 0x37, 3, 9, 4, 0, 0x0E, 0x11, 0x72, 0x00, 0x78, 5, 5, 5, 5, 127, 127, 127, 127, 127, 127, 127, 0, 0, 0, 0, 0, 0xF7]);
  assert.ok(a.ok); assert.strictEqual(show(a.blocks[0]), '1=127 5=127 9=127 11(no hit on the step)+5=127 12+5=127 13+5=127 14+5=127');
  assert.strictEqual(P.hex(P.encodePatternBlocks(9, [[{ step: 2, value: 80, main: false, late: 0 }, { step: 1, value: 127, late: 10 }]])), '02 01 03 0A 00 7F 50 00 00 00 00 00');
  assert.throws(() => P.encodePatternBlocks(9, [[{ step: 2, value: 80, late: 11 }]]), /0-10/);
  assert.throws(() => P.encodePatternBlocks(9, [[{ step: 2, value: 80, main: false }]]), /no hit/);
});

test('writePatternPart: 36 03 (10 + ii) and the blocks, byte for byte as IK\'s editor sent them', () => {
  // from a USB capture of IK's editor entering a beat (2026-11-16)
  assert.strictEqual(P.hex(P.sysex.writePatternPart(7, [[{ step: 1, value: 127 }]])), 'F0 00 21 1A 02 02 36 03 17 01 01 00 7F 00 00 00 00 00 00 00 F7');
  assert.strictEqual(P.hex(P.sysex.writePatternPart(10, [[1, 2, 5, 6, 9, 10, 13, 14].map(step => ({ step, value: 127 }))])), 'F0 00 21 1A 02 02 36 03 1A 0E 33 66 00 00 7F 7F 7F 7F 7F 7F 7F 7F 00 00 00 F7');
  assert.strictEqual(P.hex(P.sysex.writePatternPart(11, [[3, 7, 11, 15].map(step => ({ step, value: 127 }))])), 'F0 00 21 1A 02 02 36 03 1B 0F 44 08 01 00 00 00 7F 7F 7F 7F 00 00 00 F7');
  assert.strictEqual(P.hex(P.sysex.writePatternPart(9, [])), 'F0 00 21 1A 02 02 36 03 19 00 00 00 00 00 00 F7'); // the row's X: every block empty
  assert.strictEqual(P.hex(P.sysex.writePatternPart(8, [[{ step: 13, value: 127 }, { step: 5, value: 127 }]])), 'F0 00 21 1A 02 02 36 03 18 0D 10 20 00 00 7F 7F 00 00 00 00 F7'); // any order
  // every instrument part the unit sent comes back exactly, automation included
  for (const list of Object.values(PATTERNS)) for (const m of list.filter(x => x[9])) {
    const d = P.decodePatternPart(m);
    assert.strictEqual(P.hex(P.sysex.writePatternPart(d.part, d.blocks.map(b => b.steps))), P.hex([...m.slice(0, 6), 0x36, 0x03, 0x10 + d.part, ...m.slice(12)]));
  }
  assert.throws(() => P.sysex.writePatternPart(1, [[{ step: 65, value: 127 }]]), /1-64/);
  assert.throws(() => P.sysex.writePatternPart(1, [[{ step: 1, value: 128 }]]), /0-127/);
  assert.throws(() => P.sysex.writePatternPart(1, [[{ step: 2, value: 1 }, { step: 2, value: 1 }]]), /twice/);
  assert.throws(() => P.sysex.writePatternPart(1, [[], [], [], [], []]), /4 blocks/);
  assert.match(P.describe(P.sysex.writePatternPart(9, [])), /changes the Snare steps of the pattern being edited \(not stored\)/);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 36 03 F7')), /reply: pattern changed/);
});

test('parseStoreNotice: 34 03 aa bb, as the unit sent after a store on the unit (2026-11-17)', () => {
  assert.deepStrictEqual(P.parseStoreNotice(H('F0 00 21 1A 02 02 34 03 01 01 F7')), { a: 1, b: 1 });
  assert.strictEqual(P.parseStoreNotice(H('F0 00 21 1A 02 02 34 00 01 01 F7')), null);
  assert.strictEqual(P.parsePatternNotice(H('F0 00 21 1A 02 02 34 03 01 01 F7')), null);
  assert.match(P.describe(H('F0 00 21 1A 02 02 34 03 01 01 F7')), /notice: a pattern was stored on the unit \(bytes 01 01, meaning not known yet\)/);
});

test('CLEAR PATTERN and storing a kit, byte for byte as IK\'s editor sent them (USB captures, 2026-11-19)', () => {
  assert.strictEqual(P.hex(P.sysex.writePatternLengthSwing({ length: 16, swing: 50 })), 'F0 00 21 1A 02 02 36 03 10 10 32 F7');
  const clear = ['11 00 00 00 00', '12 00 00 00 00', '13 00 00 00 00', '14 00 00 00 00', '15 00 00 00 00', '16 00 00 00 00', '17 00 00 00 00 00 00 00 00', '18 00 00 00 00 00', '19 00 00 00 00 00 00', '1A 00 00 00 00', '1B 00 00 00 00', '1C 00 00 00 00'];
  for (let ii = 1; ii <= 12; ii++) assert.strictEqual(P.hex(P.sysex.writePatternPart(ii, [])), 'F0 00 21 1A 02 02 36 03 ' + clear[ii - 1] + ' F7');
  assert.match(P.describe(P.sysex.writePatternLengthSwing({ length: 16, swing: 50 })), /sets the length .16 steps. and swing .50./);
  const read = H('F0 00 21 1A 02 02 00 37 00 00 01 02 03 05 04 01 01 01 01 04 01 01 00 00 7F 4C 7F 00 40 41 7F 00 7E 41 7F 00 7F 43 7F 00 34 45 0C 00 7F 40 7D 00 7F 41 6A 7F 01 00 4B 00 7F 41 3C 7E 00 7F 41 3C 7F 7F 00 7F 40 7E 00 7F 41 7D 00 7F 41 7F 32 14 00 00 64 5F F7');
  const kit = P.decodeKit(read);
  assert.ok(kit.ok);
  assert.strictEqual(P.hex(P.sysex.storeKit(97, kit.data)), 'F0 00 21 1A 02 02 28 00 61 00 ' + P.hex(read.slice(10, -1)) + ' F7');
  assert.strictEqual(P.hex(P.sysex.storeKitName(97, 'STORE KIT 97 TEST')), 'F0 00 21 1A 02 02 28 01 61 00 53 54 4F 52 45 20 4B 49 54 20 39 37 20 54 45 53 54 F7');
  assert.strictEqual(P.PATTERN_NAME_MAX, 17);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 28 00 61 01 F7')), /reply: kit 97 stored/);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 28 01 61 01 F7')), /reply: name of kit 97 stored/);
  assert.match(P.describe(P.sysex.storeKitName(97, 'STORE KIT 97 TEST')), /stores the name of kit 97: "STORE KIT 97 TEST"/);
});

test('storing a pattern: 11 01 0A, then 28 03 and 28 02 byte for byte as IK\'s editor stored "TEST SAVE 99" (USB capture, 2026-11-17)', () => {
  assert.strictEqual(P.hex(P.sysex.startStore()), 'F0 00 21 1A 02 02 11 01 0A F7');
  const parts = new Map([[7, [[1, 5, 9, 13].map(step => ({ step, value: 127 })), [], [], [], [], [], [], []]], [8, [[5, 13].map(step => ({ step, value: 127 }))]]]);
  const msgs = P.storePatternMessages(99, { length: 16, swing: 50, name: 'TEST SAVE 99', parts }, 'ik').map(P.hex);
  const E = s => 'F0 00 21 1A 02 02 ' + s + ' F7';
  assert.deepStrictEqual(msgs, [
    E('28 03 63 6C 00 00 00 00'), E('28 03 63 4B 00 00 00 00'), E('28 03 63 4A 00 00 00 00'), E('28 03 63 49 00 00 00 00 00 00'),
    E('28 03 63 48 0D 10 20 00 00 7F 7F 00 00 00 00'), E('28 03 63 47 0D 11 22 00 00 7F 7F 7F 7F 00 00 00 00 00 00 00'),
    E('28 03 63 46 00 00 00 00'), E('28 03 63 45 00 00 00 00'), E('28 03 63 44 00 00 00 00'), E('28 03 63 43 00 00 00 00'),
    E('28 03 63 42 00 00 00 00'), E('28 03 63 41 00 00 00 00'), E('28 03 63 40 10 32'), E('28 02 63 00 54 45 53 54 20 53 41 56 45 20 39 39')]);
  assert.throws(() => P.storePatternMessages(1, { length: 0, swing: 50, name: 'A', parts: {} }), /1-64/);
  // part 00 as the unit sends it when read: the instrument list (here Kick 1 and Kick 2: 03 00, as the unit read back after IK's store), length, swing
  assert.deepStrictEqual(P.patternMaskInstruments(...P.patternMaskBytes([1, 2, 7, 8, 9, 10, 11, 12])), [1, 2, 7, 8, 9, 10, 11, 12]);
  assert.deepStrictEqual(P.patternMaskBytes([1, 2, 7, 8, 9, 10, 11, 12]), [0x3F, 0x06]); // pattern 54's list
  assert.strictEqual(P.hex(P.sysex.storePatternPart(54, 0, { length: 32, swing: 50 })), 'F0 00 21 1A 02 02 28 03 36 40 20 32 F7'); // IK's two bytes
  // how this editor stores (the default): part 00 first, flagged (60), then the Clap unflagged (4C); the unit kept 32 steps (the user, 2026-11-24)
  const pat = { length: 32, swing: 60, name: 'T', parts };
  const f = P.storePatternMessages(54, pat).map(P.hex);
  // only the instruments with steps (Kick 2, Kick 1), the Clap (empty) to keep the messages in pairs, and part 00 again (40)
  // with the name: the unit does not keep the part sent with the name (2026-11-25)
  assert.deepStrictEqual(f, [E('28 03 36 60 20 3C'), E('28 03 36 4C 00 00 00 00'), E('28 03 36 48 0D 10 20 00 00 7F 7F 00 00 00 00'), E('28 03 36 47 0D 11 22 00 00 7F 7F 7F 7F 00 00 00 00 00 00 00'), E('28 03 36 40 20 3C'), E('28 02 36 00 54')]);
  const kinds = (parts, name = '') => P.storePatternMessages(54, { length: 8, swing: 70, name, parts }).map(h => h[7] === 0x02 ? 'name' : h[9]);
  const st = s => [[{ step: s, value: 127 }]];
  // pattern 53 as the user had it (Kick 1, Kick 2, Snare, Tom 1): the 4 of them and part 00, then part 00 + the name
  assert.deepStrictEqual(kinds(new Map([[1, st(1)], [7, st(1)], [8, st(5)], [9, st(5)]])), [0x60, 0x4C, 0x49, 0x48, 0x47, 0x41, 0x40, 'name']);
  assert.deepStrictEqual(kinds(new Map([[1, st(1)], [7, st(1)], [9, st(5)]])), [0x60, 0x49, 0x47, 0x41, 0x40, 'name'], 'an odd number of instruments: nothing added');
  assert.deepStrictEqual(kinds(new Map()), [0x60, 0x4C, 0x40, 'name'], 'no steps at all');
  const all12 = new Map(Array.from({ length: 12 }, (_, i) => [i + 1, st(1)]));
  assert.deepStrictEqual(kinds(all12), [0x60, 0x4C, 0x4B, 0x4A, 0x49, 0x48, 0x47, 0x46, 0x45, 0x44, 0x43, 0x42, 0x41, 0x40, 0x40, 'name'], 'all 12: part 00 once more for the pairs');
  for (const parts of [new Map(), all12, new Map([[1, st(1)]])]) {
    const m = P.storePatternMessages(54, { length: 8, swing: 70, name: 'X', parts });
    assert.strictEqual(m.length % 2, 0, 'always in pairs');
    assert.deepStrictEqual(m[m.length - 2], P.sysex.storePatternPart(54, 0, { length: 8, swing: 70 }), 'part 00 (unflagged) goes with the name');
  }
  assert.deepStrictEqual(P.storePatternMessages(54, pat, 'part0First').map(P.hex), f);
  assert.throws(() => P.storePatternMessages(54, pat, 'lengthFrom0'), /Unknown way/);
  assert.throws(() => P.storePatternMessages(54, pat, 'other'), /Unknown way/);
  assert.match(P.describe(H(msgs[0])), /stores the Clap steps into pattern 99 \(the first part\)/);
  assert.match(P.describe(H(msgs[12])), /stores the length and swing into pattern 99/);
  assert.match(P.describe(H(msgs[13])), /stores the name of pattern 99: "TEST SAVE 99"/);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 28 03 63 01 F7')), /reply: pattern 99 being stored/);
  assert.match(P.describe(H('F0 00 21 1A 02 02 00 28 02 63 01 F7')), /reply: name of pattern 99 stored/);
});

test('IK SAVE / IK LOAD: kit (.unodrp) and pattern (.unodrpt) files as IK\'s editor saved them, byte for byte both ways', () => {
  const F = require('./ik-files');
  const kd = P.decodeKitFile(F.KIT_097);
  assert.ok(kd.ok, kd.problems.join('; '));
  assert.deepStrictEqual(P.encodeKitFile(kd.data), F.KIT_097);
  assert.strictEqual(kd.fields.find(f => f.label === 'Tom 1 Level').value, 0x7F);
  assert.ok(!P.decodeKitFile(F.PATTERN_097).ok, 'a pattern file is not a kit');
  const d = P.decodePatternFile(F.PATTERN_097);
  assert.ok(d.ok, d.problems.join('; '));
  assert.deepStrictEqual([d.length, d.swing], [16, 50]);
  const steps = ii => d.parts.get(ii).blocks[0].steps.map(s => s.step + ':' + s.value).join(' ');
  assert.strictEqual(steps(1), '3:127 4:64 5:32 6:16 7:8 8:4'); // Tom 1
  assert.strictEqual(steps(7), '1:127 5:127 9:127 13:127'); // Kick 1
  assert.deepStrictEqual(d.parts.get(0).instruments, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const parts = new Map([...d.parts].filter(([ii]) => ii).map(([ii, p]) => [ii, p.blocks.map(b => b.steps)]));
  assert.deepStrictEqual(P.encodePatternFile({ length: 16, swing: 50, parts }), F.PATTERN_097);
  // later hits, 64 steps, an instrument with no steps ("0."), automation: back as they went in
  const mine = { length: 64, swing: 60, parts: new Map([[9, [[{ step: 1, value: 127 }, { step: 2, value: 80, late: 5 }, { step: 64, value: 127, main: false, late: 2 }], [], [{ step: 3, value: 10 }]]]]) };
  const back = P.decodePatternFile(P.encodePatternFile(mine));
  assert.ok(back.ok, back.problems.join('; '));
  assert.deepStrictEqual([back.length, back.swing, back.parts.get(0).instruments], [64, 60, [9]]);
  assert.deepStrictEqual(back.parts.get(9).blocks[0].steps, [{ step: 1, main: true, late: null, value: 127 }, { step: 2, main: true, late: 5, value: 80 }, { step: 64, main: false, late: 2, value: 127 }]);
  assert.strictEqual(back.parts.get(9).blocks[2].steps[0].value, 10);
  assert.ok(back.parts.get(1).ok && back.parts.get(1).blocks.every(b => !b.steps.length));
  assert.ok(String.fromCharCode(...P.encodePatternFile(mine)).includes('1\u0000\u0001\u0004\u00050.\u0000'), 'no steps: "0."');
  // not pattern files
  assert.match(P.decodePatternFile(F.KIT_097).problems.join(), /not a pattern file/);
  assert.match(P.decodePatternFile(F.PATTERN_097.slice(0, 100)).problems.join(), /./);
  // JUCE base64 and the file names
  assert.strictEqual(P.juceBase64([0x10, 0x32]), '2.PHC');
  assert.deepStrictEqual(P.fromJuceBase64('2.PHC'), [0x10, 0x32]);
  assert.strictEqual(P.ikFileName(97, 'Staticboy 1', 'pattern'), F.PATTERN_097_NAME);
  assert.strictEqual(P.ikFileName(97, 'Fudgey Bunkers', 'kit'), F.KIT_097_NAME);
  assert.strictEqual(P.ikFileName(5, '', 'kit'), '005.unodrp');
  assert.strictEqual(P.ikFileName(42, 'A/B:C', 'pattern'), '042 A_B_C.unodrpt');
  assert.strictEqual(P.ikFileNameName(F.PATTERN_097_NAME, 'pattern'), 'Staticboy 1');
  assert.strictEqual(P.ikFileNameName('097 Staticboy 1 (2).unodrpt', 'pattern'), 'Staticboy 1');
  assert.strictEqual(P.ikFileNameName('005.unodrp', 'kit'), null);
  assert.strictEqual(P.ikFileNameName('KIT 001.unodrp', 'kit'), null);
  assert.strictEqual(P.ikFileNameName(F.KIT_097_NAME, 'pattern'), null);
});

test('ARCHIVE: a pattern file made from the unit\'s replies holds every part byte for byte, and RESTORE stores those bytes again', () => {
  for (const [p, list] of Object.entries(PATTERNS)) {
    const replies = new Map(list.map(m => [m[9], m]));
    const bytes = P.patternFileFromReplies(replies), d = P.decodePatternFile(bytes);
    assert.ok(d.ok, 'pattern ' + p + ': ' + d.problems.join('; '));
    const head = P.decodePatternPart(replies.get(0));
    for (let ii = 0; ii <= 12; ii++) {
      const want = replies.has(ii) && (ii === 0 || head.instruments.includes(ii)) ? replies.get(ii).slice(12, -1) : [];
      assert.deepStrictEqual(d.raw.get(String(ii)), want, 'pattern ' + p + ' part ' + ii);
    }
    // as IK SAVE makes it from the grid: the same file
    const parts = new Map([...d.parts].filter(([ii]) => ii).map(([ii, x]) => [ii, x.blocks.map(b => b.steps)]));
    assert.deepStrictEqual(P.encodePatternFile({ length: d.length, swing: d.swing, parts }), bytes, 'pattern ' + p + ': IK SAVE gives the same file');
    // RESTORE: the store messages carry each instrument's bytes as the unit sent them
    const msgs = P.storePatternMessages(+p, { length: d.length, swing: d.swing, name: '', parts });
    for (const ii of head.instruments) {
      const m = msgs.find(x => x[6] === 0x28 && x[7] === 0x03 && (x[9] & 0x1F) === ii);
      assert.deepStrictEqual(m.slice(10, -1), replies.get(ii).slice(12, -1), 'pattern ' + p + ' ' + P.ELEMENTS[ii - 1].name + ' stored as read');
    }
    assert.deepStrictEqual(msgs[0].slice(10, -1), replies.get(0).slice(12, -1), 'pattern ' + p + ': length and swing');
  }
  assert.throws(() => P.patternFileFromReplies(new Map([[0, PATTERNS[3][0]]])), /was not read/);
});

test('ARCHIVE / RESTORE: the archive file (JSON, 100 IK files in base64 with their slots and names) and its checks', () => {
  const IKF = require('./ik-files');
  const items = Array.from({ length: 100 }, (_, i) => ({ slot: i + 1, name: i === 0 ? 'My First Kit' : i === 4 ? '' : 'KIT ' + (i + 1), bytes: IKF.KIT_097 }));
  const text = P.encodeArchive('kit', items, { created: '2026-11-25T10:00:00.000Z', firmware: '01.03' });
  const j = JSON.parse(text);
  assert.deepStrictEqual([j.format, j.version, j.kind, j.created, j.firmware, j.items.length], ['uno-drum-editor archive', 1, 'kits', '2026-11-25T10:00:00.000Z', '01.03', 100]);
  assert.deepStrictEqual(j.items[0], { slot: 1, name: 'My First Kit', file: '001 My First Kit.unodrp', data: Buffer.from(IKF.KIT_097).toString('base64') });
  assert.strictEqual(j.items[4].file, '005.unodrp');
  const back = P.decodeArchive(text, 'kit');
  assert.ok(back.ok, back.problems.join('; '));
  assert.deepStrictEqual(back.items.map(it => it.slot), items.map(it => it.slot));
  assert.deepStrictEqual(back.items[0].bytes, IKF.KIT_097);
  assert.deepStrictEqual(back.items[0].decoded.data, IKF.KIT_097);
  assert.strictEqual(back.items[4].name, '');
  // what RESTORE refuses
  const bad = f => { const k = JSON.parse(text); f(k); return P.decodeArchive(JSON.stringify(k), 'kit').problems.join(' | '); };
  assert.match(P.decodeArchive(text, 'pattern').problems.join(), /an archive of kits, not of patterns/);
  assert.match(P.decodeArchive('{', 'kit').problems.join(), /not JSON/);
  assert.match(P.decodeArchive('{"format":"x"}', 'kit').problems.join(), /not an archive made by this editor/);
  assert.match(bad(k => { k.version = 2; }), /version 2/);
  assert.match(bad(k => { k.items.pop(); }), /99 items, not 100/);
  assert.match(bad(k => { k.items[9].slot = 9; }), /kit 9: twice/);
  assert.match(bad(k => { k.items[9].slot = 101; }), /no slot 1-100/);
  assert.match(bad(k => { k.items[2].name = 'X'.repeat(18); }), /kit 3: the name is not up to 17/);
  assert.match(bad(k => { k.items[2].data = '!!!!'; }), /kit 3: its data is not base64/);
  assert.match(bad(k => { k.items[2].data = Buffer.from(IKF.KIT_097.slice(1)).toString('base64'); }), /kit 3: not a kit file \(73 bytes, not 74\)/);
  assert.ok(!P.decodeArchive(JSON.stringify(Object.assign(JSON.parse(text), { items: j.items.slice(0, 99).concat([Object.assign({}, j.items[0])]) })), 'kit').ok, 'a slot missing, another twice');
  // a pattern archive
  const pitems = Array.from({ length: 100 }, (_, i) => ({ slot: i + 1, name: 'P' + (i + 1), bytes: i === 59 ? P.patternFileFromReplies(new Map(PATTERNS[60].map(m => [m[9], m]))) : IKF.PATTERN_097 }));
  const pb = P.decodeArchive(P.encodeArchive('pattern', pitems), 'pattern');
  assert.ok(pb.ok, pb.problems.join('; '));
  assert.strictEqual(JSON.parse(P.encodeArchive('pattern', pitems)).items[59].file, '060 P60.unodrpt');
  // a slot the editor could not read all of (pattern 78 on a second-hand unit, 2026-11-25): kept as the unit sent it, marked, skipped
  const mask = P.patternMaskBytes([4]), H = [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x00, 0x37, 0x03];
  const odd = P.patternFileFromReplies(new Map([[0, [...H, 0, ...mask, 0x10, 0x32, 0xF7]], [4, [...H, 4, ...mask, 0x10, 0x01, 0x00, 0x00, 0x22, 0x44, 0x00, 0x03, 0x03, 0x03, 0x03, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x00, 0x00, 0x00, 0x00, 0xF7]]]));
  assert.deepStrictEqual(P.decodePatternFile(odd).problems, ['Cowbell: 1 bytes after the last block']);
  const oitems = pitems.map(it => it.slot === 78 ? { slot: 78, name: 'ODD', bytes: odd, problems: ['Cowbell: 1 bytes after the last block'] } : it);
  const otext = P.encodeArchive('pattern', oitems), oj = JSON.parse(otext), ob = P.decodeArchive(otext, 'pattern');
  assert.deepStrictEqual(oj.items[77].problems, ['Cowbell: 1 bytes after the last block']);
  assert.ok(!('problems' in oj.items[76]), 'a slot read in full has no problems');
  assert.ok(ob.ok, ob.problems.join('; '));
  assert.deepStrictEqual([ob.items[77].skip, ob.items[76].skip, ob.items.filter(it => it.skip).length], [['Cowbell: 1 bytes after the last block'], null, 1]);
  assert.deepStrictEqual(Array.from(ob.items[77].bytes), Array.from(odd), 'kept byte for byte');
  const unmarked = JSON.parse(otext); delete unmarked.items[77].problems;
  assert.match(P.decodeArchive(JSON.stringify(unmarked), 'pattern').problems.join(), /pattern 78: not a pattern file \(Cowbell: 1 bytes after the last block\)/, 'the same bytes without the mark are refused');
  const badMark = JSON.parse(otext); badMark.items[77].problems = [];
  assert.match(P.decodeArchive(JSON.stringify(badMark), 'pattern').problems.join(), /pattern 78: its problems are not a list of texts/);
  assert.match(P.decodeArchive(P.encodeArchive('kit', items), 'pattern').problems.join(), /not of patterns/);
  assert.throws(() => P.encodeArchive('kit', items.slice(1)), /slots 1 to 100/);
  // the file name: the local date and time
  assert.strictEqual(P.archiveFileName(new Date(2026, 10, 25, 10, 0, 5), 'kit'), '2026-11-25_10-00-05.unodrkits');
  assert.strictEqual(P.archiveFileName(new Date(2026, 0, 2, 3, 4, 5), 'pattern'), '2026-01-02_03-04-05.unodrpatterns');
});

test('the second bitfield in an automation block: no values of its own, kept and written back (pattern 21, Cowbell Tune, 2026-11-24)', () => {
  const reply = H('F0 00 21 1A 02 02 00 37 03 04 1F 36 0D 10 20 00 00 7F 7F 00 10 03 78 03 03 78 03 36 31 01 01 01 2A 75 7C 00 F7');
  const d = P.decodePatternPart(reply);
  assert.ok(d.ok, d.problems.join('; '));
  assert.deepStrictEqual(d.blocks.map(b => b.steps.length), [2, 0, 8, 0]);
  const tune = d.blocks[2];
  assert.deepStrictEqual(tune.steps.map(s => [s.step, s.value, s.main, s.late, !!s.second]), [[1, 54, true, null, true], [2, 49, true, null, true], [11, 1, true, null, true], [12, 1, true, null, true], [13, 1, true, null, true], [14, 42, true, null, true], [15, 117, true, null, true], [16, 124, true, null, true]]);
  assert.match(d.notes.join(), /block 3: the second bitfield is set \(steps 1, 2, 11, 12, 13, 14, 15, 16\); in an automation block its meaning is not known/);
  assert.deepStrictEqual(P.encodePatternBlocks(4, d.blocks.map(b => b.steps)), [...reply.slice(12, -1)], 'written back byte for byte');
  assert.throws(() => P.encodePatternBlocks(4, [[{ step: 1, value: 127, second: true }]]), /block 1 has later hits/);
  assert.throws(() => P.encodePatternBlocks(4, [[], [{ step: 1, value: 1, late: 3 }]]), /later hit in an automation block/);
  assert.deepStrictEqual(P.encodePatternBlocks(4, [[], [{ step: 2, value: 9, main: false, second: true }]]), [0, 2, 0, 2, 9, 0, 0]);
});

test('the song: written and read as IK\'s editor and the unit do (36 04 00 / 00 37 04 00: length, mask of the set cells, one byte a cell)', () => {
  const H = [0xF0, 0, 0x21, 0x1A, 2, 2];
  // IK's editor's last write in its USB capture (2026-11-11): patterns 98 98 96 97 and an empty fifth cell
  assert.strictEqual(P.hex(P.sysex.writeSong({ length: 5, cells: [98, 98, 96, 97, null] })), 'F0 00 21 1A 02 02 36 04 00 05 0F 61 61 5F 60 00 F7');
  assert.strictEqual(P.hex(P.sysex.writeSong({ length: 3, cells: [98] })), 'F0 00 21 1A 02 02 36 04 00 03 01 61 00 00 F7'); // IK: 03 01 61 00 00
  assert.strictEqual(P.hex(P.sysex.writeSong({ length: 15, cells: [] })), 'F0 00 21 1A 02 02 36 04 00 0F 00 00 00 ' + Array(15).fill('00').join(' ') + ' F7'); // IK: 0F + 18 zeros
  // the user's unit (2026-11-26): lengths 8 and 7 of the song 1 1 2 3
  const r8 = P.decodeSong([...H, 0, 0x37, 4, 0, 8, 0x0F, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0xF7]), r7 = P.decodeSong([...H, 0, 0x37, 4, 0, 7, 0x0F, 0, 0, 1, 2, 0, 0, 0, 0xF7]);
  assert.deepStrictEqual([r8.length, r8.cells], [8, [1, 1, 2, 3, null, null, null, null]]);
  assert.deepStrictEqual([r7.length, r7.cells], [7, [1, 1, 2, 3, null, null, null]]);
  // the start-up read in IK's capture: 16 cells, none set (the bytes of the empty cells are left-overs)
  const r16 = P.decodeSong([...H, 0, 0x37, 4, 0, 0x10, 0, 0, 0, 0, 1, 0, 2, ...Array(12).fill(0), 0xF7]);
  assert.ok(r16.ok && r16.length === 16 && r16.cells.every(p => p === null));
  // the user's unit (2026-11-26): a 16-cell song built cell by cell, the last read: three mask bytes, 7F 7F 03
  const r16u = P.decodeSong([...H, 0, 0x37, 4, 0, 0x10, 0x7F, 0x7F, 0x03, 6, 6, 6, 7, 6, 6, 6, 7, 6, 6, 6, 7, 6, 7, 7, 9, 0xF7]);
  assert.deepStrictEqual(r16u.cells, [7, 7, 7, 8, 7, 7, 7, 8, 7, 7, 7, 8, 7, 8, 8, 10]);
  assert.strictEqual(P.hex(P.sysex.writeSong({ length: 16, cells: r16u.cells })), 'F0 00 21 1A 02 02 36 04 00 10 7F 7F 03 06 06 06 07 06 06 06 07 06 06 06 07 06 07 07 09 F7'); // as sent then
  // round trip over all three mask bytes
  const cells = Array.from({ length: 64 }, (_, i) => i % 5 ? (i * 7) % 100 + 1 : null), w = P.sysex.writeSong({ length: 64, cells });
  assert.deepStrictEqual(P.decodeSong([...H, 0, 0x37, 4, 0, ...w.slice(9)]).cells, cells);
  assert.strictEqual(P.hex(P.sysex.writeSong({ length: 8, cells: [null, null, null, null, null, null, null, 5] }).slice(10, 12)), '00 01'); // the two mask bytes
  assert.ok(!P.decodeSong([...H, 0, 0x37, 4, 0, 8, 0x0F, 0, 0, 0xF7]).ok);
  assert.deepStrictEqual(P.decodeSong([...H, 0, 0x37, 4, 0, 1, 0x01, 0x70, 0xF7]).odd, [1]);
  assert.deepStrictEqual(P.parseSongNotice([...H, 0x34, 0x02, 0x01, 0xF7]), { a: 1 });
  assert.match(P.describe(P.sysex.writeSong({ length: 5, cells: [98, 98, 96, 97, null] })), /sets the song, 5 cells: 98 98 96 97 ---/);
  assert.match(P.describe(P.sysex.songMode(true)), /song mode ON/);
});
