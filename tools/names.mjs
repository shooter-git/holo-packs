// File names every computer keeps as they are. A pack's files are written on Linux, macOS and Windows,
// then copied to USB drives (exFAT), synced (OneDrive), zipped and backed up: a name one of those can't
// hold is lost there, without a word. On Windows "sp:bd_fat.wav" is a hidden stream of an empty file
// "sp": it plays, but no copy of the folder keeps it. So every file a pack names:
//
// - has none of : * ? " < > | \ and no control character;
// - has no part that ends in a dot or a space, and no part that is a Windows device name (CON, PRN,
//   AUX, NUL, COM0-9, LPT0-9, CONIN$, CONOUT$, with any extension);
// - has no part over 255 bytes (UTF-8);
// - isn't another of the pack's names once case is folded and Unicode is normalized (NFC), and no two
//   of its folders are, and no file is a folder's name (they're one name on Windows and macOS).
//
// Nothing here needs HO[LO] Desk: the recipes name their files with `portableName`, and the checks
// (tools/check.mjs, and the tests: node --test tools/) refuse a name that isn't.

const UNSAFE = /[:*?"<>|\\\u0000-\u001f\u007f]/gu;
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;

/** A part's name before its first dot, as Windows reads it for a device ("con.wav" is CON). */
const deviceStem = (part) => part.split('.')[0].replace(/ +$/, '');

/**
 * A name (a file's stem, or a folder's) any computer keeps: each character one can't becomes "-"
 * ("sonic:tabla_na" is "sonic-tabla_na"), and so does a dot or a space it would end in; a device's
 * name gets a "-" after it ("con" is "con-").
 */
export function portableName(name) {
  let out = name.replace(UNSAFE, '-').replace(/[. ]+$/, (end) => '-'.repeat(end.length));
  if (DEVICE.test(deviceStem(out))) out = out.replace(/^[^.]*/, (stem) => `${stem.replace(/ +$/, '')}-`);
  return out;
}

/** Why a file's path (its parts split by "/") isn't one every computer keeps, or null when it is. */
export function unportable(path) {
  if (typeof path !== 'string' || !path) return 'an empty name';
  const why = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.' || part === '..') {
      why.push(`"${path}" has an empty, "." or ".." part`);
      continue;
    }
    const bad = [...new Set(part.match(UNSAFE) ?? [])];
    if (bad.length)
      why.push(`"${part}" has ${bad.map((c) => (c < ' ' || c === '\u007f' ? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}` : c)).join(' ')}`);
    if (/[. ]$/.test(part)) why.push(`"${part}" ends in a ${part.endsWith('.') ? 'dot' : 'space'}`);
    if (DEVICE.test(deviceStem(part))) why.push(`"${part}" is a Windows device's name`);
    if (Buffer.byteLength(part, 'utf8') > 255) why.push(`"${part.slice(0, 24)}…" is over 255 bytes`);
  }
  return why.length ? why.join('; ') : null;
}

/** The same name, as a file system that ignores case and Unicode's forms sees it. */
const folded = (name) => name.normalize('NFC').toLowerCase();

/**
 * Everything wrong with a pack's file names: each one that isn't portable, then any two (files, or
 * folders on the way to them, or a file and a folder) that are one name once case is folded and
 * Unicode normalized.
 */
export function nameProblems(paths) {
  const out = [];
  const files = new Map();
  const folders = new Map();
  for (const path of [...new Set(paths)].sort()) {
    const why = unportable(path);
    if (why) out.push(`${path}: ${why}, which not every computer keeps (tools/names.mjs)`);
    const key = folded(path);
    const twin = files.get(key);
    if (twin !== undefined) out.push(`${path} and ${twin} are one name where case or Unicode's forms don't count`);
    else files.set(key, path);
    const parts = path.split('/');
    for (let n = 1; n < parts.length; n++) {
      const folder = parts.slice(0, n).join('/');
      const other = folders.get(folded(folder));
      if (other === undefined) folders.set(folded(folder), folder);
      else if (other !== folder)
        out.push(`the folders ${folder} and ${other} are one folder where case or Unicode's forms don't count`);
    }
  }
  // a file can't be a folder's name too ("kit/snare", and "kit/Snare/1.wav" where case doesn't count)
  for (const [key, file] of files) {
    const folder = folders.get(key);
    if (folder !== undefined)
      out.push(`${file} is a file, and ${folder} a folder: one name${folder === file ? '' : " where case or Unicode's forms don't count"}`);
  }
  return [...new Set(out)];
}

/**
 * Every file a pack's map names: its instruments' zones and Performance files, its spaces' responses,
 * and the files its source makes (a mix's files, a cut's notes, an archive's entries).
 */
export function packNames(pack) {
  const out = new Set();
  for (const i of pack.instruments ?? []) {
    for (const z of i.zones ?? []) out.add(z.file);
    for (const f of i.performance?.files ?? []) out.add(f);
  }
  for (const r of pack.impulses ?? []) out.add(r.file);
  for (const key of ['files', 'cuts', 'entries'])
    if (pack.source?.[key] && typeof pack.source[key] === 'object') for (const f of Object.keys(pack.source[key])) out.add(f);
  return [...out].sort();
}

/** Stop before a map, or its checksums, names a file not every computer keeps. */
export function refuseUnportable(pack, doing) {
  const problems = nameProblems(packNames(pack));
  if (problems.length)
    throw new Error(`Not ${doing} ${pack.id}: ${problems.length} file name(s) not every computer keeps, e.g. ${problems[0]}`);
}
