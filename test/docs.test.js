// The checked-in MIDI implementation document must match what tools/make-docs.js builds from js/protocol.js.
// Fix a failure with: node tools/make-docs.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { build } = require('../tools/make-docs.js');

test('docs/MIDI_IMPLEMENTATION.md is up to date with js/protocol.js', () => {
  const file = path.join(__dirname, '..', 'docs', 'MIDI_IMPLEMENTATION.md');
  assert.ok(fs.existsSync(file), 'run: node tools/make-docs.js');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), build(), 'out of date; run: node tools/make-docs.js');
});

test('the generated document lists every CC once and states what is not covered', () => {
  const md = build();
  const rows = md.split('\n').filter(l => /^\| \d+ \| [0-9A-F]{2} \|/.test(l));
  assert.strictEqual(rows.length, 69); // the chart's 68, and CC 36 (Clap Level as the unit sends it)
  assert.strictEqual(new Set(rows.map(r => r.split('|')[1].trim())).size, 69);
  assert.match(md, /## Seen on a real unit/);
  assert.match(md, /Not covered, because the manuals do not document it/);
  assert.doesNotMatch(md, /BOOT/);
});
