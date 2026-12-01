// `node --test tools/`: a pack's file names are ones any computer keeps (tools/names.mjs), and the check
// CI runs (tools/check.mjs) refuses a pack that names one that isn't.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { nameProblems, packNames, portableName, refuseUnportable, unportable } from './names.mjs';

const repo = resolve(import.meta.dirname, '..');

describe("a pack's file names", () => {
  it('may be the names the catalog uses', () => {
    for (const p of [
      'strokes/dhec/sonic-tabla_dhec.wav',
      'kit/hat-closed/sp-hat_tap.wav',
      'Aerophones/Edge-blown Aerophones/Ocarina, Typical/Sustains/SusVib/StdOcarina_SusVib_A#4.wav',
      'piano/C4 (soft) v1.wav',
      'console/CONSOLE.wav',
      'com10/comma.wav',
      'Für Elise/é.wav',
    ])
      assert.equal(unportable(p), null, p);
    assert.deepEqual(nameProblems(['a/b.wav', 'a/c.wav', 'b/b.wav']), []);
  });

  it("can't have a character Windows keeps for itself, or a control character", () => {
    // a ":" is the one the catalog had: on Windows, a stream of an empty file "sonic"
    assert.match(unportable('strokes/dhec/sonic:tabla_dhec.wav'), /"sonic:tabla_dhec.wav" has :/);
    for (const c of ['*', '?', '"', '<', '>', '|', '\\', '\u0000', '\u0007', '\t', '\n', '\u001f', '\u007f'])
      assert.ok(unportable(`kit/kick${c}1.wav`), JSON.stringify(c));
    assert.match(unportable('kit/a\tb.wav'), /\\u0009/);
  });

  it("can't have a part ending in a dot or a space, or named as a Windows device", () => {
    assert.match(unportable('kit/kick./a.wav'), /ends in a dot/);
    assert.match(unportable('kit/kick.wav '), /ends in a space/);
    for (const name of ['CON', 'con.wav', 'Prn.txt', 'AUX.tar.gz', 'nul', 'COM1.wav', 'com9', 'LPT1.wav', 'lpt3.flac', 'COM¹.wav', 'con .wav', 'CONIN$', 'conin$.wav', 'CONOUT$.txt'])
      assert.match(unportable(`kit/${name}`) ?? '', /device/, name);
    assert.equal(unportable('kit/conin.wav'), null);
    assert.equal(unportable('kit/conout$x.wav'), null);
    assert.match(unportable('CON/kick.wav'), /device/);
  });

  it("can't have a part over 255 bytes, or an empty one", () => {
    assert.equal(unportable(`kit/${'a'.repeat(251)}.wav`), null);
    assert.match(unportable(`kit/${'a'.repeat(252)}.wav`), /over 255 bytes/);
    // bytes, not characters: 128 two-byte letters
    assert.match(unportable(`kit/${'é'.repeat(128)}`), /over 255 bytes/);
    assert.ok(unportable('kit//kick.wav'));
    assert.ok(unportable('../kick.wav'));
    assert.ok(unportable(''));
  });

  it("can't be two that are one name where case or Unicode's forms don't count", () => {
    assert.match(nameProblems(['kit/Kick.wav', 'kit/kick.wav']).join('\n'), /one name/);
    // é composed, and e with its accent apart
    assert.match(nameProblems(['kit/café.wav', 'kit/café.wav']).join('\n'), /one name/);
    assert.match(nameProblems(['Kit/kick.wav', 'kit/snare.wav']).join('\n'), /folders/);
    assert.equal(nameProblems(['kit/kick.wav', 'kit/kick.wav']).length, 0);
    // a file and a folder of one name: exactly, or but for case
    assert.match(nameProblems(['kit/snare', 'kit/snare/1.wav']).join('\n'), /kit\/snare is a file, and kit\/snare a folder: one name$/m);
    assert.match(nameProblems(['kit/snare', 'kit/Snare/1.wav']).join('\n'), /kit\/snare is a file, and kit\/Snare a folder: one name where case/);
    assert.match(nameProblems(['kit/Snare/x/1.wav', 'kit/snare/x']).join('\n'), /kit\/snare\/x is a file, and kit\/Snare\/x a folder/);
    assert.deepEqual(nameProblems(['kit/snare.wav', 'kit/snare/1.wav']), []);
  });

  it('are made portable from a download\'s name, the same each time', () => {
    assert.equal(portableName('sonic:tabla_dhec'), 'sonic-tabla_dhec');
    assert.equal(portableName('sp:bd_fat'), 'sp-bd_fat');
    assert.equal(portableName('bd_fat'), 'bd_fat');
    for (const name of ['a:b*c?d"e<f>g|h\\i', 'tab\there', 'kick.', 'kick ', 'con', 'CON.wav', 'Lpt1', 'a:b.', 'CONIN$', 'conout$.wav'])
      assert.equal(unportable(portableName(name)), null, name);
    for (const name of ['sonic:tabla_dhec', 'kick. ', 'con.wav'])
      assert.equal(portableName(portableName(name)), portableName(name), name);
  });

  it("are refused before a map or its checksums are written, wherever the map names them", () => {
    const pack = {
      id: 'test-kit',
      instruments: [{ name: 'kit', zones: [{ file: 'kick/sp-bd_fat.wav' }] }],
      source: { kind: 'mix', files: { 'kick/sp-bd_fat.wav': {} } },
    };
    assert.deepEqual(packNames(pack), ['kick/sp-bd_fat.wav']);
    refuseUnportable(pack, 'writing the map of');
    const zone = structuredClone(pack);
    zone.instruments[0].zones[0].file = 'kick/sp:bd_fat.wav';
    assert.throws(() => refuseUnportable(zone, 'writing the map of'), /Not writing the map of test-kit: 1 file name/);
    const made = structuredClone(pack);
    made.source.files = { 'kick/sp:bd_fat.wav': {} };
    assert.throws(() => refuseUnportable(made, 'making the files of'), /sp:bd_fat/);
    const space = { ...structuredClone(pack), impulses: [{ name: 'Hall', file: 'spaces/hall?.wav' }] };
    assert.throws(() => refuseUnportable(space, 'writing the map of'), /hall\?/);
  });
});

// the check CI runs, on a copy of a pack whose files are named as the catalog named them before
const desk = resolve(process.env.HOLO_DESK ?? join(repo, '../holo-desk'));
describe('the check', { skip: !existsSync(join(desk, 'packages/music/src/packs.ts')) && 'no HO[LO] Desk checkout' }, () => {
  it('refuses a pack that names a file not every computer keeps, and passes it once renamed', () => {
    const work = mkdtempSync(join(tmpdir(), 'holo-packs-names-'));
    try {
      cpSync(join(repo, 'tools'), join(work, 'tools'), { recursive: true });
      const id = 'nepal-bells';
      mkdirSync(join(work, 'packs', id), { recursive: true });
      const map = readFileSync(join(repo, 'packs', id, 'pack.json'), 'utf8');
      const sums = readFileSync(join(repo, 'packs', id, 'files.sha256'), 'utf8');
      const check = () =>
        spawnSync(process.execPath, [join(work, 'tools/check.mjs')], {
          encoding: 'utf8',
          env: { ...process.env, HOLO_DESK: desk },
        });
      // as it is: every name portable
      writeFileSync(join(work, 'packs', id, 'pack.json'), map);
      writeFileSync(join(work, 'packs', id, 'files.sha256'), sums);
      const ok = check();
      assert.equal(ok.status, 0, ok.stderr);
      // as it was: "vcsl:HB_1.wav", a stream on Windows
      const old = (text) => text.replaceAll('/vcsl-HB_', '/vcsl:HB_');
      assert.notEqual(old(map), map);
      writeFileSync(join(work, 'packs', id, 'pack.json'), old(map));
      writeFileSync(join(work, 'packs', id, 'files.sha256'), old(sums));
      const refused = check();
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /✗ nepal-bells/);
      assert.match(refused.stderr, /bells\/bell-1\/vcsl:HB_1\.wav: "vcsl:HB_1\.wav" has :/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
