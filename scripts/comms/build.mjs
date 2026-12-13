// Communications audio build (Phase 2.3c-5).
//   node scripts/comms/build.mjs [library]          (default: harrow)
//
// For every clip in src/data/comms/<library>.js:
//   * a placeholder (Stage B) is synthesised here: a short two-tone radio chirp, no voice;
//   * a recording (later stages) is read from comms-src/<library>/<key>.wav (or .flac).
// Each clip is loudness-normalised and encoded twice, Opus in WebM (24 kb/s mono) and AAC in MP4
// (48 kb/s mono). Files are named <key>.<hash8>.<ext> under public/comms/<library>/, and
// manifest.json lists duration, bytes and SHA-256 per format so the game can refuse a damaged or
// partial download. Files from older builds are removed. Needs ffmpeg with libopus.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const lib = process.argv[2] || 'harrow';
const { CLIPS, LIBRARY } = await import(pathToFileURL(path.join(ROOT, `src/data/comms/${lib}.js`)).href);
const OUT = path.join(ROOT, 'public/comms', LIBRARY);
const SRC = path.join(ROOT, 'comms-src', LIBRARY);
const TMP = path.join(tmpdir(), 'cd-comms-' + process.pid);
mkdirSync(OUT, { recursive: true }); mkdirSync(TMP, { recursive: true });

const FORMATS = {
  opus: { ext: 'webm', mime: 'audio/webm; codecs="opus"', args: ['-c:a', 'libopus', '-b:a', '24k', '-application', 'voip', '-f', 'webm'] },
  aac: { ext: 'm4a', mime: 'audio/mp4; codecs="mp4a.40.2"', args: ['-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart', '-f', 'mp4'] },
};
const ff = args => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const sha = b => createHash('sha256').update(b).digest('hex');

function master(key, clip) {
  const wav = path.join(TMP, key + '.wav');
  if (clip.placeholder) {
    // A soft chirp from f1 to f2 with a 10 ms attack and 40 ms release: clearly not a voice.
    const { f1, f2, d } = clip.tone;
    const expr = `0.3*min(1,t/0.01)*min(1,(${d}-t)/0.04)*sin(2*PI*(${f1}*t+(${f2 - f1})*t*t/(2*${d})))`;
    ff(['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, '-ac', '1', wav]);
  } else {
    const src = ['wav', 'flac'].map(e => path.join(SRC, `${key}.${e}`)).find(existsSync);
    if (!src) throw new Error(`no recording for ${key} in ${SRC}`);
    // Speech: one loudness for every line (about -16 LUFS, peaks under -1 dBTP), mono, 48 kHz.
    ff(['-i', src, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=7', '-ac', '1', '-ar', '48000', wav]);
  }
  return wav;
}

const manifest = { library: LIBRARY, version: '', formats: {}, clips: {} };
for (const [f, F] of Object.entries(FORMATS)) manifest.formats[f] = { ext: F.ext, mime: F.mime };
const keep = new Set(['manifest.json']);
for (const [key, clip] of Object.entries(CLIPS)) {
  const wav = master(key, clip);
  const dur = +(readFileSync(wav).length - 44) / 2 / 48000; // 16-bit mono PCM after the 44-byte header
  const entry = { dur: +dur.toFixed(3), placeholder: !!clip.placeholder };
  for (const [f, F] of Object.entries(FORMATS)) {
    const tmp = path.join(TMP, `${key}.${F.ext}`);
    ff(['-i', wav, '-ac', '1', ...F.args, tmp]);
    const buf = readFileSync(tmp), h = sha(buf);
    const file = `${key}.${h.slice(0, 8)}.${F.ext}`;
    writeFileSync(path.join(OUT, file), buf); keep.add(file);
    entry[f] = { file, bytes: buf.length, sha256: h };
  }
  manifest.clips[key] = entry;
}
for (const f of readdirSync(OUT)) if (!keep.has(f)) rmSync(path.join(OUT, f));
manifest.version = sha(JSON.stringify(manifest.clips)).slice(0, 12);
writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
rmSync(TMP, { recursive: true, force: true });

const sum = f => Object.values(manifest.clips).reduce((a, c) => a + c[f].bytes, 0);
console.log(`${LIBRARY}: ${Object.keys(manifest.clips).length} clips, version ${manifest.version}; opus ${sum('opus')} B, aac ${sum('aac')} B`);
