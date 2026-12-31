/**
 * Simulation curriculum snapshot (W04-6): the shape of `content/sim/curriculum-<semver>.json.gz`
 * and a runtime check for it. Pure; no I/O. Packages read the file through `parseSimSnapshot`.
 */
export const SIM_SNAPSHOT_FORMAT = 'kizuna-sim-curriculum@1';

export type SimReadingKind = 'on' | 'kun';

export interface SimCoreReading {
  readonly id: string;
  readonly kind: SimReadingKind;
  readonly kana: string;
  readonly isPrimaryOfKind: boolean;
  /** Word IDs (`SimWord.id`), most frequent first, at most 2 (W04-6 Q1 a). */
  readonly words: readonly number[];
}

export interface SimKanji {
  readonly literal: string;
  /** The place in the app's track, from 1 (W10-1). */
  readonly order: number;
  /** The kanji it is easily confused with; absent when there are none. */
  readonly lookAlikes?: readonly string[];
  readonly hasCoreOn: boolean;
  readonly hasCoreKun: boolean;
  readonly coreReadings: readonly SimCoreReading[];
}

export interface SimWord {
  readonly id: number;
  /** The Jōyō kanji the word contains, by position. */
  readonly kanji: readonly string[];
  /** The reading ID each kanji uses (same length as `kanji`); null when none is named. */
  readonly readings: readonly (string | null)[];
}

export interface SimSnapshot {
  readonly format: typeof SIM_SNAPSHOT_FORMAT;
  readonly release: { readonly semver: string; readonly fingerprintSha256: string };
  readonly kanji: readonly SimKanji[];
  readonly words: readonly SimWord[];
}

const fail = (msg: string): never => {
  throw new Error(`sim snapshot: ${msg}`);
};
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown, what: string): unknown[] =>
  Array.isArray(v) ? v : (fail(`${what} is not an array`) as never);
const obj = (v: unknown, what: string): Record<string, unknown> =>
  isObj(v) ? v : (fail(`${what} is not an object`) as never);

/** Validates parsed JSON (shape and cross-references) and returns it typed; throws on any gap. */
export function parseSimSnapshot(value: unknown): SimSnapshot {
  const doc = obj(value, 'document');
  if (doc.format !== SIM_SNAPSHOT_FORMAT) fail(`format is not ${SIM_SNAPSHOT_FORMAT}`);
  const release = obj(doc.release, 'release');
  if (typeof release.semver !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.semver))
    fail('release.semver is not a semver');
  if (
    typeof release.fingerprintSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(release.fingerprintSha256)
  )
    fail('release.fingerprintSha256 is not a sha256');
  const words = arr(doc.words, 'words').map((raw, i) => {
    const w = obj(raw, `words[${i}]`);
    if (!Number.isInteger(w.id)) fail(`words[${i}].id is not an integer`);
    const kanji = arr(w.kanji, `words[${i}].kanji`);
    const readings = arr(w.readings, `words[${i}].readings`);
    if (kanji.length === 0 || kanji.length !== readings.length)
      fail(`words[${i}] kanji and readings differ in length`);
    if (!kanji.every((k) => typeof k === 'string')) fail(`words[${i}].kanji has a non-string`);
    if (!readings.every((r) => r === null || typeof r === 'string'))
      fail(`words[${i}].readings has a bad entry`);
    return w as unknown as SimWord;
  });
  const wordIds = new Set(words.map((w) => w.id));
  if (wordIds.size !== words.length) fail('duplicate word ID');
  const kanji = arr(doc.kanji, 'kanji').map((raw, i) => {
    const k = obj(raw, `kanji[${i}]`);
    if (typeof k.literal !== 'string') fail(`kanji[${i}].literal is not a string`);
    if (k.order !== i + 1) fail(`kanji[${i}].order is not ${i + 1}`);
    if (typeof k.hasCoreOn !== 'boolean' || typeof k.hasCoreKun !== 'boolean')
      fail(`kanji[${i}] core flags are not booleans`);
    for (const [j, rr] of arr(k.coreReadings, `kanji[${i}].coreReadings`).entries()) {
      const r = obj(rr, `kanji[${i}].coreReadings[${j}]`);
      if (typeof r.id !== 'string' || typeof r.kana !== 'string')
        fail(`kanji[${i}].coreReadings[${j}] has no id or kana`);
      if (r.kind !== 'on' && r.kind !== 'kun') fail(`kanji[${i}].coreReadings[${j}].kind is bad`);
      if (typeof r.isPrimaryOfKind !== 'boolean') fail(`kanji[${i}] isPrimaryOfKind is bad`);
      for (const id of arr(r.words, `kanji[${i}].coreReadings[${j}].words`))
        if (!wordIds.has(id as number)) fail(`kanji[${i}] names unknown word ${String(id)}`);
    }
    return k as unknown as SimKanji;
  });
  const literals = new Set(kanji.map((k) => k.literal));
  if (literals.size !== kanji.length) fail('duplicate kanji');
  for (const k of kanji)
    for (const other of k.lookAlikes === undefined
      ? []
      : arr(k.lookAlikes, `${k.literal}.lookAlikes`))
      if (!literals.has(other as string))
        fail(`${k.literal} has unknown look-alike ${String(other)}`);
  for (const w of words)
    for (const k of w.kanji)
      if (!literals.has(k)) fail(`word ${w.id} has kanji ${k} not in the snapshot`);
  return doc as unknown as SimSnapshot;
}
