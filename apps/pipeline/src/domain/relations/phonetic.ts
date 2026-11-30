/**
 * `phonetic_series` (AC 3, Q3 a): a directed edge from a phonetic component's own kanji (the head)
 * to each teach-set kanji that holds the component with `role=phonetic`, at any depth. Components
 * with no kanji have no series. A member matches when one of its Jōyō on'yomi equals one of the
 * head's on'yomi (all of KANJIDIC2), ignoring voicing (せい = ぜい): weight 1. Otherwise weight 0.25
 * and `evidence.exception: true`.
 *
 * `matchedReading` is the head reading matched by the most members of the series (ties by code
 * point), so 清 (せい, しょう) names the series reading せい.
 */
import { compareCodePoints } from '../enrich/index.ts';
import { PHONETIC_EXCEPTION_WEIGHT, relationRow } from './types.ts';
import type { RelComponent, RelKanjiComponent, RelReading, RelationRow } from './types.ts';

/** Drops voicing marks (dakuten), so が and か compare equal. Handakuten is kept. */
export function unvoiced(kana: string): string {
  return kana.normalize('NFD').replace(/゙/g, '').normalize('NFC');
}

export interface PhoneticResult {
  readonly rows: RelationRow[];
  readonly heads: number;
  readonly exceptions: number;
}

const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort(compareCodePoints);

export function phoneticSeries(
  teach: ReadonlySet<string>,
  components: readonly RelComponent[],
  kanjiComponents: readonly RelKanjiComponent[],
  readings: readonly RelReading[],
): PhoneticResult {
  const headOf = new Map<string, string>();
  for (const c of [...components].sort(
    (a, b) =>
      compareCodePoints(a.slug, b.slug) ||
      compareCodePoints(a.kanjiLiteral ?? '', b.kanjiLiteral ?? ''),
  ))
    if (c.kanjiLiteral !== null && !headOf.has(c.slug)) headOf.set(c.slug, c.kanjiLiteral);

  // head → member → phonetic component slugs
  const series = new Map<string, Map<string, Set<string>>>();
  for (const kc of kanjiComponents) {
    if (kc.role !== 'phonetic' || !teach.has(kc.kanjiLiteral)) continue;
    const head = headOf.get(kc.componentSlug);
    if (head === undefined || head === kc.kanjiLiteral || !teach.has(head)) continue;
    let members = series.get(head);
    if (!members) series.set(head, (members = new Map()));
    let slugs = members.get(kc.kanjiLiteral);
    if (!slugs) members.set(kc.kanjiLiteral, (slugs = new Set()));
    slugs.add(kc.componentSlug);
  }

  const headOn = new Map<string, string[]>();
  const memberOn = new Map<string, string[]>();
  for (const r of readings) {
    if (r.kind !== 'on') continue;
    const add = (m: Map<string, string[]>) => {
      const list = m.get(r.kanjiLiteral);
      if (list) list.push(r.kana);
      else m.set(r.kanjiLiteral, [r.kana]);
    };
    add(headOn);
    if (r.isJoyo) add(memberOn);
  }

  const rows: RelationRow[] = [];
  let exceptions = 0;
  for (const head of sorted(series.keys())) {
    const members = series.get(head)!;
    const headReadings = sorted(headOn.get(head) ?? []);
    const matchesOf = new Map<string, string[]>();
    const count = new Map<string, number>();
    for (const member of sorted(members.keys())) {
      const keys = new Set((memberOn.get(member) ?? []).map(unvoiced));
      const m = headReadings.filter((h) => keys.has(unvoiced(h)));
      matchesOf.set(member, m);
      for (const h of m) count.set(h, (count.get(h) ?? 0) + 1);
    }
    const rank = (a: string, b: string) =>
      (count.get(b) ?? 0) - (count.get(a) ?? 0) || compareCodePoints(a, b);
    for (const member of sorted(members.keys())) {
      const component = sorted(members.get(member)!)[0]!;
      const memberReadings = sorted(memberOn.get(member) ?? []);
      const m = [...matchesOf.get(member)!].sort(rank);
      if (m.length > 0) {
        const matchedReading = m[0]!;
        const key = unvoiced(matchedReading);
        const memberReading =
          memberReadings.find((r) => r === matchedReading) ??
          memberReadings.find((r) => unvoiced(r) === key)!;
        rows.push(
          relationRow('phonetic_series', head, member, 1, true, 'computed', {
            component,
            matchedReading,
            memberReading,
            exception: false,
          }),
        );
      } else {
        exceptions++;
        rows.push(
          relationRow(
            'phonetic_series',
            head,
            member,
            PHONETIC_EXCEPTION_WEIGHT,
            true,
            'computed',
            {
              component,
              headReadings,
              memberReadings,
              exception: true,
            },
          ),
        );
      }
    }
  }
  return { rows, heads: series.size, exceptions };
}
