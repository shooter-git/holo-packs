// `node tools/readme.mjs [--check]`: the parts of the READMEs that come from the packs' maps, written
// from them: each pack's facts (size, source, its instruments, a kit's pads; a palette's sounds by
// family) below the words written for it in packs/<id>/README.md, and the catalog in README.md (every
// instrument by family, every pack and palette at a glance). --check changes nothing and fails if any
// is out of date (CI runs it).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repo = join(import.meta.dirname, '..');
const packsDir = join(repo, 'packs');

/** Where a pack's own words end and what this writes begins. */
export const MARK = '<!-- Below here is written from pack.json by `node tools/readme.mjs`: change the map, not this. -->';
const BEGIN = '<!-- catalog: written from the maps by `node tools/readme.mjs` -->';
const END = '<!-- end of catalog -->';

/** The families instruments are found by, in the order the catalog lists them. */
const FAMILIES = [
  'Pianos and keys',
  'Drum kits',
  'Percussion',
  'Tuned percussion',
  'Strings',
  'Bass',
  'Guitars and plucked strings',
  'Woodwinds',
  'Brass',
  'Voices',
  'Other',
];

/**
 * The licenses a pack may have (each lets anyone share the samples): its id in pack.json, its name and
 * where it's written. A pack free without restriction says so in words ("Free to use without
 * restriction (…)"); check.mjs refuses any other.
 */
export const LICENSES = {
  'Artistic-2.0': ['Artistic License 2.0', 'https://opensource.org/license/artistic-2-0'],
  'CC0-1.0': ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  'CC-BY-3.0': ['CC BY 3.0', 'https://creativecommons.org/licenses/by/3.0/'],
  'CC-BY-4.0': ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
  // share-alike: a pack made from them is shared under the same license (the music made with it isn't bound)
  'CC-BY-SA-3.0': ['CC BY-SA 3.0', 'https://creativecommons.org/licenses/by-sa/3.0/'],
  'CC-BY-SA-4.0': ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  'Public-Domain': ['Public domain', 'https://creativecommons.org/publicdomain/mark/1.0/'],
  Unlicense: ['The Unlicense', 'https://unlicense.org/'],
};

/** A license in words that HO[LO] may ship: free to use without restriction (and whose it is). */
export const FREE = /^Free to use without restriction \(.+\)$/;

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** A key's name, middle C (60) being C4. */
const note = (key) => `${NOTES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
const mb = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);
const cell = (s) => String(s).replace(/\|/g, '\\|');

export function license(pack, link = true) {
  const known = LICENSES[pack.license];
  // a license of its own, in a word or two in a table ("Free to use without restriction")
  if (!known) return link ? pack.license : pack.license.replace(/\s*\(.*\)$/, '');
  return link ? `[${known[0]}](${known[1]})` : known[0];
}

/** Which family an instrument is found in. */
export function family(i) {
  if (i.pads?.length && i.category === 'Drums') return 'Drum kits';
  switch (i.category) {
    case 'Piano':
    case 'Keys':
      return 'Pianos and keys';
    case 'Drums':
    case 'Percussion':
      return i.pitched === false ? 'Percussion' : 'Tuned percussion';
    case 'Strings':
      return 'Strings';
    case 'Bass':
      return 'Bass';
    case 'Guitar':
    case 'Plucked':
      return 'Guitars and plucked strings';
    case 'Woodwinds':
      return 'Woodwinds';
    case 'Brass':
      return 'Brass';
    case 'Voice':
    case 'Choir':
      return 'Voices';
    default:
      return 'Other';
  }
}

/** The zones a key or velocity plays (not release samples). */
const played = (i) => i.zones.filter((z) => !z.trigger);

/** How many velocity layers the instrument has where it has the most. */
function layers(i) {
  let most = 0;
  const zones = played(i);
  for (let key = 0; key < 128; key++) {
    const at = new Set(zones.filter((z) => z.lo <= key && key <= z.hi).map((z) => `${z.lovel}-${z.hivel}`));
    most = Math.max(most, at.size);
  }
  return most;
}

/**
 * How many takes of one note and velocity take turns (round robins), at most (each microphone's own,
 * in a kit that keeps them apart).
 */
function takes(i) {
  const n = new Map();
  for (const z of played(i)) {
    const k = `${z.lo}-${z.hi}-${z.lovel}-${z.hivel}-${z.mic ?? ''}`;
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return Math.max(1, ...n.values());
}

/** What its keys play: its sampled notes, its pads, or its one sound. */
function range(i) {
  if (i.pads?.length) return `${i.pads.length} pads`;
  if (i.pitched === false) return 'one sound';
  const roots = played(i).map((z) => Math.round(z.root));
  const lo = Math.min(...roots);
  const hi = Math.max(...roots);
  return lo === hi ? note(lo) : `${note(lo)}–${note(hi)}`;
}

/** What else it does that's worth knowing. */
function traits(i) {
  const out = [];
  if (i.zones.some((z) => z.trigger)) out.push('release samples');
  if (i.undamped) out.push(`undamped from ${note(i.undamped)}`);
  if (played(i).some((z) => z.loopEnd > 0)) out.push('looped sustains');
  if (played(i).some((z) => z.offBy)) out.push('chokes (a closed hi-hat stops the open one)');
  if (i.mics?.length) out.push(`${i.mics.length} microphones, each with its own level`);
  return out.join(', ');
}

/** dB as the page shows it ("−14 dB", "off"). */
const db = (x) => (x <= -60 ? 'off' : `${x < 0 ? '−' : ''}${Math.abs(Math.round(x * 10) / 10)} dB`);

/** A drum kit (its pieces on pads), as against a played instrument. */
const isKit = (i) => !!i.pads?.length || i.pitched === false;

/** Where a mono microphone sits ("center", "30% left"). */
const place = (pan) => (!pan ? 'center' : `${Math.round(Math.abs(pan) * 100)}% ${pan < 0 ? 'left' : 'right'}`);

/** A multi-microphone instrument's microphones: their knobs' starting levels, and how each is recorded. */
function micRows(pack, i) {
  const files = pack.source?.kind === 'mix' ? pack.source.files : null;
  return i.mics.map((m) => {
    const zones = played(i).filter((z) => z.mic === m.id);
    const mono = files ? zones.filter((z) => files[z.file]?.mono) : [];
    const kinds = [];
    if (mono.length)
      kinds.push(`mono, ${mono.some((z) => z.pan !== undefined) ? 'each drum at its own place' : place(m.pan)}`);
    if (files && mono.length < zones.length) kinds.push('stereo');
    return `| ${cell(m.name)} | \`${m.id}\` | ${db(m.level ?? 0)} | ${kinds.join('; ')} |`;
  });
}

/**
 * Instruments of a pack in groups: one sound and its other ways of playing (Violins: Pizzicato…). A
 * variant is named after its sound (violins_pizz, grand-light, bassoon_iowa_stac): its sound is the
 * instrument whose name is the longest part of its own, up to a _ or -.
 */
export function groups(pack) {
  const byName = new Map(pack.instruments.map((i) => [i.name, i]));
  const rootOf = (i) => {
    let at = i;
    for (;;) {
      const cut = Math.max(at.name.lastIndexOf('_'), at.name.lastIndexOf('-'));
      let up = null;
      for (let n = cut; n > 0 && !up; n = Math.max(at.name.lastIndexOf('_', n - 1), at.name.lastIndexOf('-', n - 1)))
        up = byName.get(at.name.slice(0, n)) ?? null;
      if (!up) return at;
      at = up;
    }
  };
  /** What a variant's title says beyond its sound's ("Steinway D Grand, Light" → "Light"). */
  const beyond = (title, base) => {
    const core = base.replace(/\s*\([^)]*\)\s*$/, '');
    // a note in brackets the sound's title has too ("Violins Pizzicato (Layered)") says nothing more
    const note = base.slice(core.length).trim();
    if (note && title.endsWith(` ${note}`) && !title.startsWith(base)) title = title.slice(0, -note.length).trim();
    let rest = title.startsWith(base) ? title.slice(base.length) : title.startsWith(core) ? title.slice(core.length) : title;
    rest = rest.replace(/^[\s,]+/, '').trim();
    return /^\([^()]*\)$/.test(rest) ? rest.slice(1, -1) : rest;
  };
  const out = new Map();
  for (const i of pack.instruments) {
    const root = rootOf(i);
    if (!out.has(root)) out.set(root, { main: root, also: [] });
    if (root !== i) out.get(root).also.push(beyond(i.title, root.title));
  }
  return [...out.values()];
}

/** Where a pack's files come from, in a few lines. */
function source(pack, hasRecipe) {
  const s = pack.source;
  const recipe = hasRecipe ? ' [`recipe.mjs`](recipe.mjs) wrote this map; run it again to make it anew.' : '';
  switch (s.kind) {
    case 'git': {
      const url = s.url.replace(/\.git$/, '');
      return `Taken as published from [${url.replace('https://github.com/', '')}](${url}) at commit [\`${s.commit.slice(0, 7)}\`](${url}/tree/${s.commit}): an install checks out only the files this map plays.${recipe}`;
    }
    case 'mix': {
      const bases = Object.values(s.bases ?? {}).map((b) => {
        const m = /raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([0-9a-f]{40})\//.exec(b);
        return m ? `[${m[1]}](https://github.com/${m[1]}/tree/${m[2]}) at \`${m[2].slice(0, 7)}\`` : `<${encodeURI(b)}>`;
      });
      const archives = Object.values(s.archives ?? {}).map(
        (a) => `the archive <${encodeURI(a.url)}> (sha256 \`${a.sha256.slice(0, 12)}…\`)`,
      );
      const list = [...bases, ...archives].join(' and ');
      const apart = pack.instruments.filter((i) => i.mics?.length);
      return (
        `Made from ${Object.keys(s.downloads ?? {}).length} recordings, fetched from ${list}. ` +
        `Each file is made from its recordings by fixed arithmetic (${
          !apart.length
            ? 'a note trimmed and faded, a drum hit mixed from its microphones'
            : !apart.some(isKit)
              ? 'a note trimmed and faded, mixed from its microphones or each of them a file of its own'
              : 'a drum hit trimmed and faded, each of its microphones a file of its own'
        }), the same in every install, so every install makes the same bytes, ` +
        `each checked against \`files.sha256\`.${recipe}`
      );
    }
    case 'cut':
      return `Cut from ${Object.keys(s.downloads ?? {}).length} downloads at <${encodeURI(s.base)}>: each note is cut from its run as it is, but for a ${Math.round((s.fade / s.rate) * 1000)} ms fade at each end.${recipe}`;
    case 'archive': {
      const flac = Object.values(s.entries ?? {}).some((e) => /\.flac$/i.test(e));
      return `${flac ? 'Decoded from' : 'Taken out of'} the published archive <${encodeURI(s.url)}> (sha256 \`${s.sha256.slice(0, 12)}…\`): ${
        flac ? 'each note from its FLAC, written as the WAV it was first made as' : 'each file as it is'
      }.${recipe}`;
    }
    default:
      return 'Taken from files you have (install it with `--from`).';
  }
}

/** The families a palette's sounds are listed by (HO[LO] Desk's SOUND_FAMILIES), in order. */
const SOUND_FAMILIES = [
  'Keys',
  'Organs',
  'Strings',
  'Brass',
  'Woodwinds',
  'Voices',
  'Plucked',
  'Mallets and bells',
  'Drums and percussion',
  'Bass',
  'Synths',
  'Pads',
  'Textures',
];

/** HO[LO] Desk's effects by type, as its mixer names them (a type not here is shown as it is). */
const EFFECTS = {
  eq: 'Channel EQ',
  peq: 'Parametric EQ',
  studioeq: 'Studio EQ',
  compressor: 'Compressor',
  charcomp: 'Character Compressor',
  gate: 'Noise Gate',
  softener: 'Transient Softener',
  limiter: 'Limiter',
  reverb: 'Space Reverb',
  roomreverb: 'Room Reverb',
  smoothhall: 'Smooth Hall',
  space: 'Space Designer',
  shimmer: 'Shimmer',
  delay: 'Tape Delay',
  dualdelay: 'Dual Delay',
  chorus: 'Chorus',
  wow: 'Wow & Flutter',
  width: 'Stereo Width',
  tape: 'Tape Warmth',
  saturator: 'Saturation',
  arpeggiator: 'Arpeggiator',
  harmonizer: 'Harmonizer',
  scale: 'Scale Quantizer',
  velocity: 'Velocity Processor',
  rotary: 'Rotary Speaker',
  phaser: 'Phaser',
  tremolo: 'Tremolo',
  lofi: 'Lo-fi',
  resonance: 'String Resonance',
};

/** Whether a pack is a palette with nothing of its own to install (sounds, no instruments or spaces). */
export const isPalette = (pack) => !!pack.sounds?.length && !pack.instruments?.length && !pack.impulses?.length;

const dB = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace(/\.0$/, '')} dB`;

/** What a sound plays, with a link to the pack page (or the synth's name). */
function plays(sound, packs) {
  const i = sound.instrument;
  if (i.synth) return `${i.synth} synth`;
  const map = packs.get(i.pack);
  const inst = map?.instruments.find((x) => x.name === i.name);
  return inst ? `[${cell(inst.title)}](../${i.pack}/)` : `\`${i.pack}/${i.name}\``;
}

/** A palette's page: what it plays, then its sounds by family. */
function paletteFacts(id, pack, packs) {
  const coming = pack.sounds.filter((s) => s.coming).length;
  const synths = pack.sounds.some((s) => s.instrument.synth);
  const using = [
    ...(pack.requires ?? []).map((r) => `[${cell(packs.get(r)?.name ?? r)}](../${r}/)`),
    ...(synths ? ["HO[LO] Desk's built-in synths"] : []),
  ];
  const lines = [
    MARK,
    '',
    '## At a glance',
    '',
    '| | |',
    '|---|---|',
    `| Id | \`${id}\` |`,
    `| Palette | ${cell(pack.description)} |`,
    `| Sounds | ${pack.sounds.length}${coming ? ` (${coming} coming)` : ''} |`,
    `| Plays | ${using.join(', ') || 'packs that are still to come (below)'} |`,
    `| License | ${license(pack)} |`,
    `| Credit | ${cell(pack.credit)} |`,
    `| Install | Nothing to download for the palette itself. In the studio's Library, **Palettes → ${cell(pack.name)}**: a click on a sound installs the packs it plays, then adds it as a track. \`pnpm packs install ${id}\` installs every pack it plays. |`,
    '',
    '## Sounds',
    '',
    'Each sound is a track ready to play: its instrument, its effects, the room it sends to and its level.',
    'Levels are measured with `node tools/levels.mjs`: the same phrase from every sound measures −20 LUFS',
    '(pads and textures −23), unless its peak would pass −4 dBFS. A sound marked *coming* waits for a',
    'synth, an effect or a pack that HO[LO] Desk or this repository doesn\'t have yet; the Library shows it',
    'grayed out until then.',
  ];
  const families = [
    ...SOUND_FAMILIES.filter((f) => pack.sounds.some((s) => s.family === f)),
    ...new Set(pack.sounds.map((s) => s.family).filter((f) => !SOUND_FAMILIES.includes(f))),
  ];
  for (const f of families) {
    lines.push('', `### ${f}`, '', '| Sound | Plays | Through | Room | Level | |', '|---|---|---|---|---|---|');
    for (const s of pack.sounds.filter((x) => x.family === f)) {
      const through = (s.inserts ?? []).map((x) => EFFECTS[x.type] ?? x.type).join(', ') || '—';
      const room = s.space ? `${cell(s.space.name)}, ${dB(s.space.send)}` : s.space === null ? 'dry' : 'the song’s reverb';
      lines.push(
        `| ${cell(s.name)}${s.coming ? ' *(coming)*' : ''} | ${plays(s, packs)} | ${through} | ${room} | ${dB(s.volume ?? 0)} | ${cell(s.note ?? '')} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** The part of a pack's README this writes. */
export function packFacts(id, pack, packs = new Map()) {
  if (isPalette(pack)) return paletteFacts(id, pack, packs);
  const hasRecipe = existsSync(join(packsDir, id, 'recipe.mjs'));
  const files = new Set(pack.instruments.flatMap((i) => i.zones.map((z) => z.file))).size;
  const lines = [
    MARK,
    '',
    '## At a glance',
    '',
    '| | |',
    '|---|---|',
    `| Id | \`${id}\` |`,
    `| License | ${license(pack)} |`,
    `| Credit | ${cell(pack.credit)} |`,
    `| Size | ${mb(pack.bytes)} on disk, ${files} sample files |`,
    `| Instruments | ${pack.instruments.length} |`,
    `| Install | the studio's Library, **More packs → ${cell(pack.name)}**, or \`pnpm packs install ${id}\` |`,
    '',
    '## Where its files come from',
    '',
    source(pack, hasRecipe),
    '',
    '## Instruments',
    '',
    '| Instrument | Id | Family | Keys | Velocity layers | Round robins | Also |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const i of pack.instruments) {
    lines.push(
      `| ${cell(i.title)} | \`${id}/${i.name}\` | ${family(i)} | ${range(i)} | ${layers(i)} | ${takes(i)} | ${traits(i)} |`,
    );
  }
  for (const i of pack.instruments.filter((x) => x.pads?.length)) {
    lines.push(
      '',
      `## ${i.title}'s pads`,
      '',
      i.category === 'Drums'
        ? 'Each key plays one piece of the kit. The kick, snare and hi-hats sit where General MIDI has them.'
        : 'Each key plays one of its sounds.',
      '',
    );
    lines.push('| Key | Note | Pad |', '|---|---|---|');
    for (const p of [...i.pads].sort((a, b) => a.key - b.key)) lines.push(`| ${p.key} | ${note(p.key)} | ${cell(p.name)} |`);
  }
  for (const i of pack.instruments.filter((x) => x.mics?.length)) {
    lines.push(
      '',
      `## ${i.title}'s microphones`,
      '',
      isKit(i)
        ? "Each hit sounds every microphone together. Each has a knob in the instrument's window, turned while it plays; " +
            "they start where the library's own mixer has them."
        : "Each note sounds every microphone together, one strike heard from each place. Each has a knob in the " +
            "instrument's window, turned while it plays; they start as the library mixes them, or as recorded where " +
            'it has no mixer.',
      '',
    );
    lines.push('| Microphone | Id | Starts at | Recorded |', '|---|---|---|---|', ...micRows(pack, i));
  }
  return `${lines.join('\n')}\n`;
}

/** The catalog in README.md. */
export function catalog(packs) {
  const lines = [BEGIN, '', '### Every pack', ''];
  lines.push('| Pack | Families | Instruments | Size | License |', '|---|---|---|---|---|');
  for (const [id, pack] of [...packs].filter(([, p]) => !isPalette(p)).sort((a, b) => a[1].name.localeCompare(b[1].name))) {
    const fams = FAMILIES.filter((f) => pack.instruments.some((i) => family(i) === f));
    lines.push(
      `| [${cell(pack.name)}](packs/${id}/) | ${fams.join(', ')} | ${pack.instruments.length} | ${mb(pack.bytes)} | ${license(pack, false)} |`,
    );
  }
  const palettes = [...packs].filter(([, p]) => isPalette(p)).sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (palettes.length) {
    lines.push('', '### Palettes', '', '| Palette | Sounds | Plays |', '|---|---|---|');
    for (const [id, pack] of palettes) {
      const coming = pack.sounds.filter((s) => s.coming).length;
      const names = new Map(packs);
      const using = (pack.requires ?? []).map((r) => names.get(r)?.name ?? r);
      if (pack.sounds.some((s) => s.instrument.synth)) using.push('built-in synths');
      lines.push(
        `| [${cell(pack.name)}](packs/${id}/) | ${pack.sounds.length}${coming ? ` (${coming} coming)` : ''} | ${cell(using.join(', ') || 'packs still to come')} |`,
      );
    }
  }
  for (const f of FAMILIES) {
    const rows = [];
    for (const [id, pack] of packs)
      for (const g of groups(pack)) if (family(g.main) === f) rows.push({ id, pack, g });
    if (!rows.length) continue;
    rows.sort((a, b) => a.g.main.title.localeCompare(b.g.main.title) || a.pack.name.localeCompare(b.pack.name));
    lines.push('', `### ${f}`, '', '| Instrument | Also played as | Pack |', '|---|---|---|');
    for (const { id, pack, g } of rows)
      lines.push(`| ${cell(g.main.title)} | ${cell(g.also.join(', '))} | [${cell(pack.name)}](packs/${id}/) |`);
  }
  lines.push('', END);
  return lines.join('\n');
}

/** Every README as it should be: [path, text]. */
export function readmes() {
  const packs = readdirSync(packsDir)
    .sort()
    .filter((id) => existsSync(join(packsDir, id, 'pack.json')))
    .map((id) => [id, JSON.parse(readFileSync(join(packsDir, id, 'pack.json'), 'utf8'))]);
  const out = [];
  for (const [id, pack] of packs) {
    const file = join(packsDir, id, 'README.md');
    const had = existsSync(file) ? readFileSync(file, 'utf8') : `# ${pack.name}\n\n`;
    const own = had.includes(MARK) ? had.slice(0, had.indexOf(MARK)) : `${had.trimEnd()}\n\n`;
    out.push([file, `${own}${packFacts(id, pack, new Map(packs))}`]);
  }
  const top = join(repo, 'README.md');
  const text = readFileSync(top, 'utf8');
  const a = text.indexOf(BEGIN);
  const b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`README.md has no catalog (${BEGIN} … ${END})`);
  out.push([top, `${text.slice(0, a)}${catalog(packs)}${text.slice(b + END.length)}`]);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const [file, text] of readmes()) {
    const now = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (now === text) continue;
    stale++;
    if (check) console.error(`${file.slice(repo.length + 1)} is out of date: node tools/readme.mjs`);
    else {
      writeFileSync(file, text);
      console.log(`wrote ${file.slice(repo.length + 1)}`);
    }
  }
  if (check && stale) process.exit(1);
}
