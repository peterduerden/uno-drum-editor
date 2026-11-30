// Builds deploy/uno-drum-editor-v<version>.zip (for instance uno-drum-editor-v0.1.zip): just the files a web host needs (no tests, tools, server or docs).
// Extract it inside the folder you want the site in (for example public_html/uno/drum/editor on cPanel hosting).
// Self-contained on purpose (no dependency on the other UNO Drum tools).
// Usage: node tools/make-deploy-zip.js            pack the version in index.html, then move index.html on to the next one
//        node tools/make-deploy-zip.js --same     pack again without moving the version on (a fix to the zip just made)
//        node tools/make-deploy-zip.js --version 1.0   pack as this version (for instance the first official release)
// Versioning (the user's rule, 2026-11-27): the title shows the version ("UNO Drum Editor 0.3"); each zip packed moves it on by 0.1
// (0.3 > 0.4 > 0.5 …), so the version in index.html is always the one the next zip will have. CHANGES.md lists what each one brings.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const outPath = v => path.join(ROOT, 'deploy', 'uno-drum-editor-v' + v + '.zip'); // the version in the name: uno-drum-editor-v0.1.zip

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const dosTime = d => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
const dosDate = d => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;

/** Minimal ZIP writer: deflate, UTF-8 names, no zip64 (the site is a few hundred KB). */
function makeZip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = f.data, packed = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = packed.length < raw.length, body = useDeflate ? packed : raw, method = useDeflate ? 8 : 0;
    const crc = crc32(raw), t = dosTime(f.mtime), d = dosDate(f.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt16LE(t, 10); local.writeUInt16LE(d, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(t, 12); cen.writeUInt16LE(d, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + body.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}

// the version: in the title bar (<span class="version">) and the page title
const INDEX = path.join(ROOT, 'index.html');
const VERSION_SPAN = /(<span class="version">)(\d+)\.(\d+)(<\/span>)/, VERSION_TITLE = /(<title>UNO Drum Editor )(\d+)\.(\d+)( )/;
const args = process.argv.slice(2), at = args.indexOf('--version');
let html = fs.readFileSync(INDEX, 'utf8');
const m = VERSION_SPAN.exec(html), t = VERSION_TITLE.exec(html);
if (!m || !t) throw new Error('index.html: no version in the title bar or the page title');
if (m[2] + '.' + m[3] !== t[2] + '.' + t[3]) throw new Error('index.html: the title bar says ' + m[2] + '.' + m[3] + ', the page title ' + t[2] + '.' + t[3]);
const setVersion = v => { const [a, b] = v.split('.'); html = html.replace(VERSION_SPAN, '$1' + a + '.' + b + '$4').replace(VERSION_TITLE, '$1' + a + '.' + b + '$4'); fs.writeFileSync(INDEX, html); };
let version = m[2] + '.' + m[3];
if (at >= 0) { const v = args[at + 1]; if (!/^\d+\.\d+$/.test(v || '')) throw new Error('--version needs a number such as 1.0'); version = v; setVersion(v); }
const changes = path.join(ROOT, 'CHANGES.md');
if (!fs.existsSync(changes) || !new RegExp('^## ' + version.replace('.', '\\.') + '\\b', 'm').test(fs.readFileSync(changes, 'utf8'))) console.warn('note: CHANGES.md has no "## ' + version + '" section');

const files = [];
const add = (rel, abs) => {
  const p = abs || path.join(ROOT, rel);
  files.push({ name: rel.split(path.sep).join('/'), data: fs.readFileSync(p), mtime: fs.statSync(p).mtime });
};
const addDir = (rel, ext) => {
  const dir = path.join(ROOT, rel);
  if (fs.existsSync(dir)) fs.readdirSync(dir).sort().filter(n => ext.test(n)).forEach(n => add(path.join(rel, n)));
};

add('index.html');
add('favicon.ico');
add('CHANGES.md'); // shown in the Help (Change history)
addDir('css', /\.css$/);
addDir('js', /\.js$/);
addDir(path.join('img', 'help'), /\.png$/);
add('.htaccess', path.join(ROOT, 'deploy', '.htaccess'));

fs.mkdirSync(path.dirname(outPath(version)), { recursive: true });
const zip = makeZip(files);
fs.writeFileSync(outPath(version), zip);
const total = files.reduce((a, f) => a + f.data.length, 0);
console.log('wrote', outPath(version), '(' + zip.length + ' bytes)');
console.log(files.length + ' files, ' + (total / 1024).toFixed(0) + ' KB uncompressed:');
files.forEach(f => console.log('  ' + f.name));
console.log('version ' + version + ' packed');
if (!args.includes('--same')) {
  const [a, b] = version.split('.').map(Number), next = a + '.' + (b + 1);
  setVersion(next);
  console.log('index.html moved on to ' + next + ' (the next zip)');
}
