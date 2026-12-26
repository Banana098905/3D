// 使い方: node studio/tools/sync-engine.mjs <展開したエンジンのフォルダ> [元zip]   /  --check
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const V = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../vendor'), REC = path.join(V, 'ENGINE_SYNC.json');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (d, b = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name), b) : [path.relative(b, path.join(d, e.name)).replaceAll('\\', '/')]).sort();
const [from, zip] = process.argv.slice(2);
if (from === '--check') {
  const rec = JSON.parse(fs.readFileSync(REC)).files;
  const have = walk(V).filter(f => f !== 'ENGINE_SYNC.json' && !f.endsWith('VENDORED.md'));
  const bad = [...new Set([...have, ...Object.keys(rec)])].filter(f => !have.includes(f) || sha(path.join(V, f)) !== rec[f]);
  console.log('files', have.length, 'mismatch', bad.length, bad.join(' ')); process.exit(bad.length ? 1 : 0);
}
if (!from || !fs.existsSync(path.join(from, 'src/index.js'))) { console.error('src/index.js のあるフォルダを指定してください'); process.exit(1); }
const version = fs.readFileSync(path.join(from, 'VERSION'), 'utf8').trim();
if (!version.startsWith('3.')) { console.error('3.x ではありません: ' + version); process.exit(1); }
const S = path.join(V, 'massive-engine-src'), D = path.join(V, 'massive-engine-dist');
const note = fs.readFileSync(path.join(S, 'VENDORED.md'), 'utf8');
fs.rmSync(S, { recursive: true, force: true }); fs.rmSync(D, { recursive: true, force: true });
fs.cpSync(path.join(from, 'src'), S, { recursive: true }); fs.writeFileSync(path.join(S, 'VENDORED.md'), note);
fs.cpSync(path.join(from, 'dist'), path.join(D, 'dist'), { recursive: true });
for (const f of ['massive-engine.js', 'massive-engine.mjs', 'index.d.ts']) fs.copyFileSync(path.join(from, f), path.join(D, f));
const files = {}; for (const f of walk(V)) if (f !== 'ENGINE_SYNC.json' && !f.endsWith('VENDORED.md')) files[f] = sha(path.join(V, f));
const old = fs.existsSync(REC) ? JSON.parse(fs.readFileSync(REC)) : {};
const sourceZipSha256 = zip ? sha(zip) : null;
const syncedAt = old.sourceZipSha256 === sourceZipSha256 && JSON.stringify(old.files) === JSON.stringify(files) ? old.syncedAt : new Date().toISOString().slice(0, 10);
fs.writeFileSync(REC, JSON.stringify({ engineVersion: version, stage: 'P8', sourceZip: zip ? path.basename(zip) : null, sourceZipSha256, syncedAt, files }, null, 1) + '\n');
console.log('synced', version, Object.keys(files).length, 'files');
