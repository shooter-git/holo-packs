// `node packs/orchestral-sections/recipe.mjs [--cache DIR] [--out DIR]`: orchestral sections made by
// layering the free libraries' recordings of the same notes, written into
// packs/orchestral-sections/pack.json and packs/orchestral-sections/files.sha256.
//
// Each section is VSCO 2's section recording (CC0), and at its loudest layer the University of Iowa's
// soloists (free to use without restriction) and Karoryfer's (CC0) playing with it:
// - every note is made where VSCO 2 sampled it (its measured pitch), each soloist's nearest note
//   played at the rate that brings it to that pitch (resampled, by plain arithmetic);
// - each soloist starts where its attack meets the section's, a few milliseconds behind it (players
//   never land together), 6 dB under the section and placed where it sits in the orchestra;
// - the softer layers are the section alone, so a section gets fuller and brighter as it's played
//   harder.
// The layers are measured and set where one velocity curve meets them, the loudest at -17 dB at
// velocity 127; each note is kept until it falls to -60 dB (8 s at most) and faded there.
//
// The string sections are also played every other way VSCO 2 recorded them, and three ways made
// from those recordings:
// - pizzicato, spiccato and tremolo: VSCO 2's sections, with the soloists that recorded the same way
//   (Iowa's and Karoryfer's pizzicato, VSCO 2's solo violin, Karoryfer's cello staccato);
// - marcato: the sustain, with the section's spiccato landing on its attack 3 dB over it;
// - fortepiano: the soft sustain, with the loud spiccato on its attack as loud as the loud sustain;
// - staccato: the spiccato and the sustain's attack together, kept for 0.45 s and faded there (each
//   of the spiccato's two takes in turn).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repo } from '../../tools/holo.mjs';
import { BASE, noteOf, page } from '../../tools/iowa.mjs';
import { arg, Downloads, loudness, onset } from '../../tools/lib.mjs';
import { buildInstruments, round } from '../../tools/sampler.mjs';

const cache = arg('cache', join(process.env.HOME ?? '.', '.cache/holo-pack-sources/orchestral-sections'));
const VSCO = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/';
const BIGCAT = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer-bigcat.cello/6fd75fbfc1dbb3109bf26220ba1adea46188a18b/';
const TUBA = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.war-tuba/5b62dd6ef6b00281bb734769e44a63f5e013018a/';
const downloads = new Downloads(cache, { vsco: VSCO, iowa: BASE, bigcat: BIGCAT, tuba: TUBA });
const pack = (id) => JSON.parse(readFileSync(join(repo, 'packs', id, 'pack.json'), 'utf8'));
const vsco = pack('vsco2');

/** A soloist's notes: key → download (the loudest, sustained). */
async function iowaNotes(pageName, pick) {
  const out = new Map();
  for (const p of await page(pageName)) if (pick(p) && noteOf(p) !== null && !out.has(noteOf(p))) out.set(noteOf(p), `iowa:${p}`);
  return out;
}
/** A soloist from one of these packs' own maps: its loudest layer's notes, key → download. */
function packNotes(id, name, tag) {
  const p = pack(id);
  const inst = p.instruments.find((i) => i.name === name);
  const top = inst.zones.filter((z) => !z.trigger && z.hivel === 127);
  const out = new Map();
  for (const z of top) {
    // a library's own files (VSCO 2's) are its downloads; a made one's first recording is
    const download = p.source.kind === 'git' ? `:${z.file}` : p.source.files[z.file].in[0][0];
    if (!out.has(Math.round(z.root))) out.set(Math.round(z.root), `${tag}:${download.slice(download.indexOf(':') + 1)}`);
  }
  return out;
}
/** A pan (-1 left .. 1 right) as gains into the left and right, at `gain`. */
const pan = (gain, x) => [gain * Math.min(1, 1 - x), gain * Math.min(1, 1 + x)];
const SOLO = 0.5; // 6 dB under the section
const LATE = 0.008; // seconds behind the section's attack
const ACCENT = 3; // dB a marcato's spiccato is over its sustain

const arco = (p) => p.includes('.arco.');
const pizz = (p) => p.includes('.pizz.');

// the string sections: [id, title, VSCO 2's section, its soloists for each way of playing ([notes, pan])]
const STRINGS = [
  [
    'violins',
    'Violins',
    'violins',
    {
      arco: [[await iowaNotes('MISViolin2012', arco), -0.5]],
      pizz: [
        [await iowaNotes('MISViolin2012', pizz), -0.5],
        [packNotes('vsco2', 'solo_violin_pizz', 'vsco'), -0.35],
      ],
      spic: [[packNotes('vsco2', 'solo_violin_spic', 'vsco'), -0.35]],
      trem: [[packNotes('vsco2', 'solo_violin_trem', 'vsco'), -0.35]],
    },
  ],
  [
    'violas',
    'Violas',
    'violas',
    {
      arco: [[await iowaNotes('MISViola2012', arco), -0.2]],
      pizz: [[await iowaNotes('MISViola2012', pizz), -0.2]],
    },
  ],
  [
    'cellos',
    'Cellos',
    'cellos',
    {
      arco: [
        [await iowaNotes('MISCello2012', arco), 0.25],
        [packNotes('bigcat-cello', 'cello', 'bigcat'), 0.4],
      ],
      pizz: [
        [await iowaNotes('MISCello2012', pizz), 0.25],
        [packNotes('bigcat-cello', 'cello_pizz', 'bigcat'), 0.4],
      ],
      spic: [[packNotes('bigcat-cello', 'cello_stac', 'bigcat'), 0.4]],
    },
  ],
  [
    'basses',
    'Basses',
    'basses',
    {
      arco: [[await iowaNotes('MISDoubleBass2012', arco), 0.5]],
      pizz: [[await iowaNotes('MISDoubleBass2012', pizz), 0.5]],
    },
  ],
];
const PLAYED = [
  ['pizz', 'Pizzicato'],
  ['spic', 'Spiccato'],
  ['trem', 'Tremolo'],
];
const MADE = [
  ['marc', 'Marcato'],
  ['fp', 'Fortepiano'],
  ['stac', 'Staccato'],
];

// every instrument: [id, title, VSCO 2's instrument, category, soloists, made (marc, fp or stac: made
// from the section's sustain and spiccato)]
const SECTIONS = [];
for (const [id, title, name, soloists] of STRINGS) {
  SECTIONS.push([id, title, name, 'Strings', soloists.arco]);
  for (const [way, called] of PLAYED) SECTIONS.push([`${id}_${way}`, `${title} ${called}`, `${name}_${way}`, 'Strings', soloists[way] ?? []]);
  for (const [way, called] of MADE) SECTIONS.push([`${id}_${way}`, `${title} ${called}`, name, 'Strings', soloists.arco, way]);
}
SECTIONS.push(
  ['horns', 'Horns', 'horns', 'Brass', [[await iowaNotes('MISHorn2012', () => true), -0.3]]],
  ['trombones', 'Trombones', 'trombones', 'Brass', [[await iowaNotes('MISTenorTrombone2012', () => true), 0.3]]],
  [
    'tubas',
    'Tubas',
    'tuba',
    'Brass',
    [
      [await iowaNotes('MISTuba2012', () => true), 0.4],
      [packNotes('war-tuba', 'tuba', 'tuba'), 0.5],
    ],
  ],
  ['flutes', 'Flutes', 'flute', 'Woodwinds', [[await iowaNotes('MISFlute2012', (p) => p.includes('.vib.')), -0.2]]],
  ['oboes', 'Oboes', 'oboe', 'Woodwinds', [[await iowaNotes('MISOboe2012', () => true), 0.1]]],
  ['clarinets', 'Clarinets', 'clarinet', 'Woodwinds', [[await iowaNotes('MISBbClarinet2012', () => true), -0.1]]],
  ['bassoons', 'Bassoons', 'bassoon', 'Woodwinds', [[await iowaNotes('MISBassoon2012', () => true), 0.2]]],
);

// everything the sections are made from, fetched first: their attacks are measured to line them up
const zonesOf = (name) => vsco.instruments.find((i) => i.name === name).zones.filter((z) => !z.trigger);
const nearest = (notes, root) => {
  let best = null;
  for (const k of notes.keys()) if (best === null || Math.abs(k - root) < Math.abs(best - root)) best = k;
  return best;
};
/** A section's spiccato note nearest a root: its soft or loud layer, and its take (round robin). */
const spicFor = (name, root, loud, rr) => {
  let best = null;
  for (const z of zonesOf(`${name}_spic`))
    if ((loud ? z.hivel === 127 : z.lovel === 1) && z.rr === rr && (best === null || Math.abs(z.root - root) < Math.abs(best.root - root)))
      best = z;
  return best;
};
const need = new Set();
for (const [, , name, , soloists, made] of SECTIONS)
  for (const z of zonesOf(name)) {
    need.add(`vsco:${z.file}`);
    if (z.hivel === 127) for (const [notes] of soloists) need.add(notes.get(nearest(notes, z.root)));
    if (made) for (const loud of [false, true]) for (const rr of [1, 2]) need.add(`vsco:${spicFor(name, z.root, loud, rr).file}`);
  }
console.log(`Sections: ${need.size} recordings`);
await downloads.all([...need]);
const onsets = new Map();
/** A recording's attack, rate and loudness: over 0.4 s from its attack (a sustain), and over 0.15 s (a hit). */
const onsetOf = (n) => {
  if (!onsets.has(n)) {
    const d = downloads.decoded(n);
    const at = onset(d.channels, 40);
    onsets.set(n, { at, rate: d.rate, sus: loudness(d.channels, d.rate, at, 0.4), hit: loudness(d.channels, d.rate, at, 0.15) });
  }
  return onsets.get(n);
};

const RATE = 44100;
/**
 * A recording of `key` joined to a note made at `root`: played at the rate that brings it to that
 * pitch, its attack `late` seconds behind the section's (whose attack is at `sv`, its file from
 * `startV`), at `gains` into the left and the right.
 */
const joined = (download, key, root, sv, startV, late, gains) => {
  const so = onsetOf(download);
  const rate = round(so.rate * 2 ** ((root - key) / 12), 1000);
  const step = rate / RATE;
  const start = round(so.at - (sv.at - startV + late * RATE) * step, 1000);
  return [download, round(gains[0], 10000), round(gains[1], 10000), { start, rate }];
};

const SUSTAIN = { release: 0.35, attack: 0.01, oneShot: false, polyphony: 48, notePolyphony: 2, offTime: 0.12 };
const SHORT = { release: 0.3, attack: 0, oneShot: true, polyphony: 48, notePolyphony: 2, offTime: 0.1 };
const instruments = [];
for (const [id, title, name, category, soloists, made] of SECTIONS) {
  const all = zonesOf(name);
  const layers = [...new Set(all.map((z) => z.lovel))].sort((a, b) => a - b);
  // a fortepiano is one layer: the soft sustain under a loud attack; a staccato's takes are the
  // spiccato's, on the sustain's first
  let zones = made === 'fp' ? all.filter((z) => z.lovel === layers[0]) : all;
  if (made === 'stac') zones = zones.filter((z) => !zones.some((o) => o.lovel === z.lovel && o.lo === z.lo && o.rr < z.rr));
  const samples = [];
  for (const z of zones) {
    const section = `vsco:${z.file}`;
    const sv = onsetOf(section);
    if (sv.rate !== RATE) throw new Error(`${section}: ${sv.rate} Hz`);
    const startV = Math.max(0, sv.at - Math.round(0.004 * RATE));
    const inputs = [[section, 1, 1, { start: startV }]];
    if (z.hivel === 127)
      for (const [notes, where] of soloists) {
        // each soloist's nearest note, at the section's pitch, a little behind it
        const key = nearest(notes, z.root);
        inputs.push(joined(notes.get(key), key, z.root, sv, startV, LATE, pan(SOLO, where)));
      }
    const stem = z.file.slice(z.file.lastIndexOf('/') + 1, -4);
    const layer = layers.indexOf(z.lovel) + 1;
    const note = { rate: RATE, root: z.root, lo: z.lo, hi: z.hi };
    if (!made) {
      samples.push({ inputs, out: `${id}/${stem}.wav`, layer, rr: z.rr, ...note });
      continue;
    }
    // the section's spiccato on the sustain's attack: the same players, so landing with it
    const accent = (rr) => {
      const s = spicFor(name, z.root, made === 'fp' || z.hivel === 127, rr);
      const download = `vsco:${s.file}`;
      let to = sv.sus + (made === 'marc' ? ACCENT : 0);
      if (made === 'fp') {
        const loud = all.filter((t) => t.hivel === 127 && Math.round(t.root) === Math.round(z.root));
        to = loud.reduce((a, t) => a + onsetOf(`vsco:${t.file}`).sus, 0) / loud.length;
      }
      const g = 10 ** ((to - onsetOf(download).hit) / 20);
      return joined(download, s.root, z.root, sv, startV, 0, [g, g]);
    };
    if (made === 'stac')
      for (const rr of [1, 2]) samples.push({ inputs: [...inputs, accent(rr)], out: `${id}/${stem}_rr${rr}.wav`, layer, rr, ...note });
    else samples.push({ inputs: [...inputs, accent(1)], out: `${id}/${stem}.wav`, layer, rr: z.rr, ...note });
  }
  const short = made === 'stac' || /_(pizz|spic)$/.test(name);
  instruments.push({
    name: id,
    title: `${title} (Layered)`,
    category,
    folder: id,
    samples,
    tail: made === 'stac' ? { floor: -60, cap: 0.45, fade: 0.15, fadeAlways: true } : short ? { floor: -60, cap: 4, fade: 0.3 } : { floor: -60, cap: 8, fade: 0.6 },
    playing: short ? SHORT : SUSTAIN,
  });
}

await buildInstruments({
  id: 'orchestral-sections',
  name: 'Orchestral Sections (VSCO 2, Iowa, Karoryfer)',
  // its recordings are CC0 and Iowa's, free to use without restriction: so is the mix
  license: 'Free to use without restriction (VSCO 2 and Karoryfer CC0; University of Iowa EMS)',
  credit:
    'Made for HO[LO] from VSCO 2 Community Edition (CC0, Versilian Studios), the University of Iowa Musical Instrument ' +
    'Samples (Electronic Music Studios, free to use without restriction), Karoryfer x bigcat cello and War Tuba ' +
    '(CC0, Karoryfer Lecolds and bigcat instruments).',
  note:
    "VSCO 2's section recordings, with the Iowa and Karoryfer soloists' nearest notes resampled to each note's pitch, " +
    'lined up at their attacks and mixed under the section, each kept until it falls to -60 dB (8 s at most). ' +
    "A string section's marcato, fortepiano and staccato are its sustain with its spiccato on the attack.",
  downloads,
  bits: 16,
  instruments,
  out: arg('out', null),
});
