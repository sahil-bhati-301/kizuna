import type { ExerciseOption } from '@kizuna/contracts';
import type { Rng } from '@kizuna/kernel';
import type { Catalogue, MeaningItem } from './content.js';

/** Four fit a phone screen (W08-2 Q2). */
const WRONG_OPTIONS = 3;

const randomInt = (rng: Rng, below: number): number => Math.floor(rng.next() * below);

const optionOf = (item: MeaningItem, relation: ExerciseOption['relation']): ExerciseOption => ({
  id: item.id,
  text: item.meanings[0]!.text,
  relation,
});

/**
 * The right answer at a random place among three wrong ones from the same school grade, or from
 * the whole catalogue when the grade has too few. No two options share an accepted meaning or a
 * spelling. Returns null when the catalogue is too small.
 */
export function buildOptions(
  right: MeaningItem,
  { all, byGrade }: Catalogue,
  rng: Rng,
): ExerciseOption[] | null {
  const chosen = [right];
  const usedMeanings = new Set(right.meanings.map((m) => m.normalised));
  const usedForms = new Set(right.forms);

  for (const pool of [byGrade.get(right.grade) ?? [], all]) {
    const rest = [...pool];
    while (chosen.length <= WRONG_OPTIONS && rest.length > 0) {
      const index = randomInt(rng, rest.length);
      const item = rest[index]!;
      rest[index] = rest.at(-1)!;
      rest.pop();
      if (item.meanings.some((m) => usedMeanings.has(m.normalised))) continue;
      if (item.forms.some((form) => usedForms.has(form))) continue;
      chosen.push(item);
      for (const m of item.meanings) usedMeanings.add(m.normalised);
      for (const form of item.forms) usedForms.add(form);
    }
  }
  if (chosen.length <= WRONG_OPTIONS) return null;

  const options = chosen.slice(1).map((item) => optionOf(item, 'random'));
  options.splice(randomInt(rng, options.length + 1), 0, optionOf(right, 'correct'));
  return options;
}
