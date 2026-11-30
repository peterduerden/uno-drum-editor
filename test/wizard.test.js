// Tests for js/wizard.js (the pattern wizard). Run: node --test test/wizard.test.js
const test = require('node:test');
const assert = require('node:assert');
const W = require('../js/wizard.js');
const P = require('../js/protocol.js');

const seeds = { lanes: { chh: 1, ohh: 2, snare: 3, kick1: 4, clap: 5, rim: 6 }, fill: 7, perc: 8 };
const all = fn => { for (const s of W.STYLES) for (let bars = 1; bars <= W.maxBars(s); bars++) for (const fill of ['none', 'end', 'every2']) for (const fillLength of ['short', 'long']) fn(s, W.generate({ style: s.id, bars, form: 'ab', variation: 'lot', density: 'busy', fill, fillLength, crash: true, perc: true }), { bars, fill, fillLength }); };
const flat = g => [...g.rows].map(([ii, m]) => [ii, [...m]]);

test('the instrument numbers are the protocol\'s', () => {
  assert.deepStrictEqual(Object.keys(W.INST).map(l => P.ELEMENTS[W.INST[l] - 1].name), ['Tom 1', 'Tom 2', 'Rim', 'Cowbell', 'Ride', 'Cymbal', 'Kick 1', 'Kick 2', 'Snare', 'Closed HH', 'Open HH', 'Clap']);
});

test('the same seeds give the same pattern', () => {
  for (const s of W.STYLES) {
    const o = { style: s.id, bars: 2, form: 'ab', variation: 'lot', density: 'normal', fill: 'end', crash: true, perc: true, seeds };
    assert.deepStrictEqual(flat(W.generate(o)), flat(W.generate(o)), s.id);
  }
});

test('every pattern fits the unit: up to 64 steps, velocities 1-127, steps inside the length, length and swing in range', () => {
  all((s, g, o) => {
    assert.strictEqual(g.length, o.bars * s.steps);
    assert.ok(g.length >= 1 && g.length <= 64);
    assert.ok(g.swing >= 50 && g.swing <= 75);
    assert.deepStrictEqual([...g.rows.keys()].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const m of g.rows.values()) for (const [st, v] of m) { assert.ok(Number.isInteger(st) && st >= 1 && st <= g.length); assert.ok(Number.isInteger(v) && v >= 1 && v <= 127); }
  });
});

test('the open hi-hat chokes the closed one: never both on a step', () => {
  all((s, g) => { for (const st of g.rows.get(W.INST.ohh).keys()) assert.ok(!g.rows.get(W.INST.chh).has(st), s.id + ' step ' + st); });
});

test('the groove stays: the always notes of each template are in every bar outside the fills', () => {
  all((s, g, o) => {
    const fills = new Set(o.fill === 'none' ? [] : o.fill === 'end' ? [o.bars - 1] : [...Array(o.bars).keys()].filter(b => b % 2 === 1 || o.bars === 1));
    const n = o.fillLength === 'long' ? s.steps / 2 : s.steps / 4;
    for (const [lane, t] of Object.entries(s.lanes)) for (let b = 0; b < o.bars; b++) for (let i = 0; i < t.length; i++) {
      if (!'Xx'.includes(t[i]) || (fills.has(b) && i >= s.steps - n)) continue;
      if (lane === 'chh' && g.rows.get(W.INST.ohh).has(b * s.steps + i + 1)) continue; // choked
      assert.ok(g.rows.get(W.INST[lane]).has(b * s.steps + i + 1), s.id + ' ' + lane + ' bar ' + (b + 1) + ' step ' + (i + 1));
    }
  });
});

test('no fill: nothing outside the templates and the percussion layer; a fill only changes its own steps', () => {
  for (const s of W.STYLES) {
    const base = { style: s.id, bars: 2, form: 'repeat', variation: 'none', density: 'normal', crash: false, perc: false, seeds };
    const plain = W.generate({ ...base, fill: 'none' }), filled = W.generate({ ...base, fill: 'end', fillLength: 'short' });
    for (const [ii, m] of plain.rows) {
      const lane = Object.keys(W.INST).find(l => W.INST[l] === ii);
      if (!s.lanes[lane]) assert.strictEqual(m.size, 0, s.id + ' ' + lane);
      for (const [st, v] of m) if (st <= 2 * s.steps - s.steps / 4) assert.strictEqual(filled.rows.get(ii).get(st), v, s.id + ' ' + lane + ' ' + st);
    }
    assert.ok(filled.fillType && s.fills.includes(filled.fillType));
    assert.strictEqual(plain.fillType, null);
  }
});

test('variation none repeats bar A exactly; locks: a lane keeps its notes when the other seeds change', () => {
  const g = W.generate({ style: 'funk', bars: 4, form: 'repeat', variation: 'none', density: 'busy', fill: 'none', seeds });
  for (const m of g.rows.values()) for (const [st, v] of m) for (let b = 0; b < 4; b++) assert.strictEqual(m.get((st - 1) % 16 + 1 + b * 16), v);
  const other = { lanes: { ...seeds.lanes, chh: 99, kick1: 98 }, fill: 97, perc: 96 };
  const h = W.generate({ style: 'funk', bars: 4, form: 'ab', variation: 'lot', density: 'busy', fill: 'none', seeds });
  const k = W.generate({ style: 'funk', bars: 4, form: 'ab', variation: 'lot', density: 'busy', fill: 'none', seeds: other });
  assert.deepStrictEqual([...h.rows.get(W.INST.snare)], [...k.rows.get(W.INST.snare)]);
});

test('a crash on step 1 only with fills and the switch on; the percussion layer is Euclidean', () => {
  const o = { style: 'rock', bars: 2, form: 'repeat', variation: 'none', density: 'normal', seeds };
  assert.strictEqual(W.generate({ ...o, fill: 'end', crash: true }).rows.get(W.INST.cymbal).get(1), 127);
  assert.strictEqual(W.generate({ ...o, fill: 'none', crash: true }).rows.get(W.INST.cymbal).size, 0);
  assert.strictEqual(W.generate({ ...o, fill: 'end', crash: false }).rows.get(W.INST.cymbal).size, 0);
  assert.deepStrictEqual(W.euclid(3, 8).map(b => b ? 'x' : '-').join(''), 'x--x--x-');
  assert.strictEqual(W.euclid(4, 16, 2).map(b => b ? 'x' : '-').join(''), '--x---x---x---x-');
  assert.strictEqual(W.euclid(5, 16).filter(Boolean).length, 5);
  const g = W.generate({ ...o, fill: 'none', perc: true });
  assert.ok(g.percLayer);
  assert.strictEqual(g.rows.get(W.INST[g.percLayer.inst]).size, 2 * g.percLayer.k * 16 / g.percLayer.n);
});

test('the divisions: 16 steps a bar on 16th notes, 12 on triplets or a 3/4 bar', () => {
  for (const s of W.STYLES) {
    assert.ok([12, 16].includes(s.steps));
    if (s.division === 'eighthTriplet') assert.strictEqual(s.steps, 12);
    assert.ok(W.STYLES.filter(x => x.id === s.id).length === 1);
    assert.ok(/^[ -~]{1,17}$/.test(s.name), s.name + ' is a name the unit can store');
  }
  assert.strictEqual(W.generate({ style: 'blues', bars: 1, fill: 'none', seeds }).division, 0);
  assert.strictEqual(W.generate({ style: 'rock', bars: 1, fill: 'none', seeds }).division, 2);
});

test('every fill kind: only inside its steps, velocities 1-127; linear never two at once; stop is silent in the middle; build gets louder', () => {
  const kinds = Object.keys(W.FILL_NAMES);
  for (const s of W.STYLES) for (const k of s.fills) assert.ok(kinds.includes(k), s.id + ' ' + k);
  for (const s of W.STYLES) for (const type of kinds) for (const fillLength of ['short', 'long']) for (const fill of [3, 4, 99]) {
    const save = s.fills; s.fills = [type];
    const base = { style: s.id, bars: 1, form: 'repeat', variation: 'none', density: 'normal', crash: false, perc: false, fillLength, seeds: { ...seeds, fill } };
    let plain, g;
    try { plain = W.generate({ ...base, fill: 'none' }); g = W.generate({ ...base, fill: 'end' }); } finally { s.fills = save; }
    const n = fillLength === 'long' ? s.steps / 2 : s.steps / 4, from = s.steps - n + 1, at = s.id + ' ' + type + ' ' + fillLength;
    assert.strictEqual(g.fillType, type, at);
    const per = new Map();
    for (const [ii, m] of g.rows) for (const [st, v] of m) {
      assert.ok(v >= 1 && v <= 127, at);
      if (st < from) assert.strictEqual(plain.rows.get(ii).get(st), v, at + ' outside the fill ' + st);
      else per.set(st, (per.get(st) || []).concat(ii));
    }
    assert.ok(per.size > 0, at + ' writes something');
    if (type === 'linear') for (const [st, list] of per) assert.strictEqual(list.length, 1, at + ' step ' + st);
    if (type === 'stop') for (let st = from + 1; st < s.steps; st++) assert.ok(!per.has(st), at + ' silent at ' + st);
    if (type === 'build') { const v = [...g.rows.get(W.INST[s.fillVoice || 'snare'])].filter(([st]) => st >= from).sort((a, b) => a[0] - b[0]).map(x => x[1]); assert.ok(v.every((x, i) => !i || x > v[i - 1]), at + ' ' + v); }
  }
});
