// `node packs/vsco2/strings.mjs [--cache DIR]`: VSCO 2's string recordings the map didn't play yet,
// added to packs/vsco2/pack.json and packs/vsco2/files.sha256 (the rest of the map is left as it is).
//
// - the solo violin's pizzicato, spiccato and tremolo;
// - the contrabass's tremolo, and its sustain with vibrato (the map's Contrabass is without).
//
// Each plays the library's own WAVs as published, as the map's other instruments do: at its measured
// pitch (a note within half a semitone of its name, else at its name), each note covering the keys
// halfway to its neighbors, its two velocity layers split at 64/65 on a 12 dB velocity curve, and
// each note brought to its layer's level. A layer plays as loud as the same way of playing does in
// the sections, and peaks no higher (the violins' pizzicato, spiccato and tremolo for the solo
// violin's; for the contrabass's tremolo, its sustain raised as far as the sections' tremolos are over
// theirs). Short notes end where they fall to -60 dB; tremolos and sustains play to their files' ends
// (no loop points are measured for them).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { holo, repo } from '../../tools/holo.mjs';
import { arg, Downloads, loudness, onset, peakDb } from '../../tools/lib.mjs';
import { buildInstruments, keyRanges, measurePitch, noteKey, round } from '../../tools/sampler.mjs';

const { formatChecksums, parseChecksums } = await holo('packages/music/src/packs.ts');

const COMMIT = '440300901dfe9275fd84e0b7763af1f8443ae62e';
const cache = arg('cache', join(process.env.HOME ?? '.', '.cache/holo-pack-sources/vsco2'));
const downloads = new Downloads(cache, { vsco: `https://raw.githubusercontent.com/sgossner/VSCO-2-CE/${COMMIT}/` });
const dir = join(repo, 'packs', 'vsco2');
const pack = JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8'));

/** The library's files in a folder, from GitHub's listing of the pinned commit. */
let tree = null;
async function folder(path) {
  if (!tree) {
    const res = await fetch(`https://api.github.com/repos/sgossner/VSCO-2-CE/git/trees/${COMMIT}?recursive=1`);
    if (!res.ok) throw new Error(`VSCO 2's listing: ${res.status}`);
    tree = (await res.json()).tree;
  }
  return tree
    .filter((e) => e.type === 'blob' && e.path.startsWith(`${path}/`) && e.path.endsWith('.wav'))
    .map((e) => e.path)
    .sort();
}

/**
 * An instrument's samples from a folder: `parse(file)` gives a file's note name, layer (1 soft, 2
 * loud) and round robin; `octave` is how far the library's names are from where the notes sound. Each
 * is given the gain that brings it to 0 dB (its loudness over 0.4 s from its attack): its layer's level
 * is set after.
 */
async function samples(path, parse, octave) {
  const files = await folder(path);
  await downloads.all(files.map((f) => `vsco:${f}`));
  const out = files.map((f) => {
    const { note, layer, rr } = parse(f.slice(f.lastIndexOf('/') + 1));
    const named = noteKey(note) + 12 * octave;
    const d = downloads.decoded(`vsco:${f}`);
    const at = onset(d.channels, 40);
    const pitch = measurePitch(
      d.channels.map((c) => c.subarray(at)),
      d.rate,
    );
    const root = pitch !== null && Math.abs(pitch - named) <= 0.5 ? round(pitch, 1000) : named;
    const gain = round(-loudness(d.channels, d.rate, at, 0.4));
    return { download: `vsco:${f}`, key: named, root, layer, rr, gain };
  });
  const keys = [...new Set(out.map((s) => s.key))].sort((a, b) => a - b);
  const ranges = keyRanges(keys, keys[0] - 2, keys.at(-1) + 2);
  return out.map(({ key, ...s }) => {
    const [lo, hi] = ranges[keys.indexOf(key)];
    return { ...s, lo, hi, lovel: s.layer === 1 ? 1 : 65, hivel: s.layer === 1 ? 64 : 127 };
  });
}

/**
 * How an instrument of the map plays: its soft and loud layers' loudness (dB, with their gains), and
 * its loudest peak at velocity 127.
 */
async function measured(name) {
  const inst = pack.instruments.find((i) => i.name === name);
  const levels = [];
  let peak = Number.NEGATIVE_INFINITY;
  for (const hivel of [64, 127]) {
    const zones = inst.zones.filter((z) => z.hivel === hivel);
    await downloads.all(zones.map((z) => `vsco:${z.file}`));
    let sum = 0;
    for (const z of zones) {
      const d = downloads.decoded(`vsco:${z.file}`);
      const ch = d.channels.map((c) => c.subarray(z.start, z.end));
      sum += loudness(ch, d.rate, onset(ch, 40), 0.4) + z.gain;
      if (hivel === 127) peak = Math.max(peak, peakDb(ch) + z.gain);
    }
    levels.push(round(sum / zones.length, 10));
  }
  return { levels, peak: round(peak, 10) };
}

const split = (re) => (file) => {
  const m = re.exec(file);
  if (!m) throw new Error(`${file}: not a note's name`);
  const g = m.groups;
  return { note: g.note, layer: /^(f|v2|v3)$/i.test(g.layer) ? 2 : 1, rr: Number(g.rr ?? 1) };
};

const like = {};
for (const n of ['violins', 'violins_pizz', 'violins_spic', 'violins_trem', 'violas', 'violas_trem', 'cellos', 'cellos_trem', 'basses'])
  like[n] = await measured(n);
// the contrabass's tremolo: its sustain, raised as far as the sections' tremolos are over their sustains
const raise = (layer) => ['violins', 'violas', 'cellos'].reduce((a, s) => a + like[`${s}_trem`].levels[layer] - like[s].levels[layer], 0) / 3;
like.basses_trem = {
  levels: [round(like.basses.levels[0] + raise(0), 10), round(like.basses.levels[1] + raise(1), 10)],
  peak: like.basses.peak,
};
for (const [n, { levels, peak }] of Object.entries(like)) console.log(`  ${n}: ${levels.join(' / ')} dB, peaks at ${peak} dB`);

const short = { floor: -60, cap: 4, fade: 0.3 };
const whole = { keep: true };
const ADDED = [
  {
    name: 'solo_violin_pizz',
    title: 'Solo Violin Pizzicato',
    after: 'solo_violin',
    as: like.violins_pizz,
    tail: short,
    playing: { release: 0.3, attack: 0.002, oneShot: true },
    samples: await samples('Strings/Solo Violin/Pizz', split(/_Pizz_(?<note>[A-G]#?\d)_(?<layer>[pf])(?:_RR(?<rr>\d))?\.wav$/), 0),
  },
  {
    name: 'solo_violin_spic',
    title: 'Solo Violin Spiccato',
    after: 'solo_violin_pizz',
    as: like.violins_spic,
    tail: short,
    playing: { release: 0.15, attack: 0.002, oneShot: true },
    samples: await samples('Strings/Solo Violin/spic', split(/_spic_(?<note>[A-G]#?\d)_(?<layer>v\d)_rr(?<rr>\d)\.wav$/), 1),
  },
  {
    name: 'solo_violin_trem',
    title: 'Solo Violin Tremolo',
    after: 'solo_violin_spic',
    as: like.violins_trem,
    tail: whole,
    playing: { release: 0.5, attack: 0.002, oneShot: false },
    samples: await samples('Strings/Solo Violin/Trem', split(/_trem_(?<note>[A-G]#?\d)_(?<layer>v\d)_rr(?<rr>\d)\.wav$/), 1),
  },
  {
    name: 'basses_vib',
    title: 'Contrabass Vibrato',
    after: 'basses_spic',
    as: like.basses,
    tail: whole,
    playing: { release: 0.6, attack: 0.002, oneShot: false },
    samples: await samples('Strings/Solo Contrabass/SusVib', split(/_SusVib_(?<note>[A-G]#?\d)_(?<layer>v\d)_rr(?<rr>\d)\.wav$/), 1),
  },
  {
    name: 'basses_trem',
    title: 'Contrabass Tremolo',
    after: 'basses_vib',
    as: like.basses_trem,
    tail: whole,
    playing: { release: 0.6, attack: 0.002, oneShot: false },
    samples: await samples('Strings/Solo Contrabass/Trem', split(/_Trem_(?<note>[A-G]#?\d)_(?<layer>v\d)_rr(?<rr>\d)\.wav$/), 1),
  },
];

// built as a pack of their own (git mode: the library's files, measured and levelled), then added
const temp = '.vsco2-strings';
mkdirSync(join(repo, 'packs', temp), { recursive: true });
let built;
let sums;
try {
  built = await buildInstruments({
    id: temp,
    name: pack.name,
    license: pack.license,
    credit: pack.credit,
    mode: 'git',
    git: pack.source,
    downloads,
    instruments: ADDED.map((a) => ({
      name: a.name,
      title: a.title,
      category: 'Strings',
      samples: a.samples,
      tail: a.tail,
      // fixed layers: every note brought to the loud layer's level (and no higher a peak than its fellow's)
      layers: 'fixed',
      level: a.as.levels[1],
      peak: a.as.peak,
      range: 12,
      playing: a.playing,
    })),
  });
  sums = parseChecksums(readFileSync(join(repo, 'packs', temp, 'files.sha256'), 'utf8'));
} finally {
  rmSync(join(repo, 'packs', temp), { recursive: true, force: true });
}

// the soft layer under the loud one, as far as its fellow's is
for (const a of ADDED) {
  const inst = built.instruments.find((i) => i.name === a.name);
  const under = a.as.levels[0] - a.as.levels[1];
  for (const z of inst.zones) if (z.hivel === 64) z.gain = round(z.gain + under);
}

// into the map: each after its fellow (again in place, if it's there already)
const had = new Set(ADDED.map((a) => a.name));
const instruments = pack.instruments.filter((i) => !had.has(i.name));
for (const a of ADDED) {
  const inst = built.instruments.find((i) => i.name === a.name);
  instruments.splice(instruments.findIndex((i) => i.name === a.after) + 1, 0, inst);
}
const checksums = parseChecksums(readFileSync(join(dir, 'files.sha256'), 'utf8'));
let bytes = pack.bytes;
for (const [file, sum] of Object.entries(sums)) {
  if (checksums[file] && checksums[file] !== sum) throw new Error(`${file}: its checksum changed`);
  if (!checksums[file]) {
    checksums[file] = sum;
    bytes += readFileSync(downloads.path(`vsco:${file}`)).length;
  }
}
const played = new Set(instruments.flatMap((i) => i.zones.map((z) => z.file)));
const idle = Object.keys(checksums).filter((f) => !played.has(f));
if (idle.length) throw new Error(`files no instrument plays: ${idle.slice(0, 3).join(', ')}`);
pack.instruments = instruments;
pack.bytes = bytes;
writeFileSync(join(dir, 'pack.json'), `${JSON.stringify(pack, null, 1)}\n`);
writeFileSync(join(dir, 'files.sha256'), formatChecksums(checksums));
console.log(`vsco2: ${instruments.length} instruments, ${Object.keys(checksums).length} files, ${(bytes / 1e6).toFixed(0)} MB`);
