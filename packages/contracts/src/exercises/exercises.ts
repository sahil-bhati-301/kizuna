import { z } from 'zod';

// What a session shows and how it is graded (drills.md §6.3, W08-2). `drills` builds these, the
// browser renders and grades them. Strict objects: a spec is shared by learners, so nothing about
// a learner may slip in. The answer keys equal `AnswerKey` of `drills/grading` (tested there).

/** Stored with every spec and part of its hash. Raise it when the shape changes. */
export const EXERCISE_SPEC_VERSION = 1;

const texts = z.array(z.string()).readonly();

const meaningKeySchema = z
  .strictObject({
    kind: z.literal('meaning'),
    accept: texts,
    rejects: texts.exactOptional(),
  })
  .readonly();

const readingKeySchema = z
  .strictObject({
    kind: z.literal('reading'),
    accept: texts,
    altValid: texts.exactOptional(),
  })
  .readonly();

const choiceKeySchema = z
  .strictObject({ kind: z.literal('choice'), correctOptionId: z.string() })
  .readonly();

export const answerKeySchema = z.discriminatedUnion('kind', [
  meaningKeySchema,
  readingKeySchema,
  choiceKeySchema,
]);

/** How an option relates to the right answer (§6.4). W12-2 adds the chosen kinds. */
export const optionRelationSchema = z.enum(['correct', 'random']);

export const exerciseOptionSchema = z
  .strictObject({
    /** The content ID behind the option: a kanji, or a word's `ent_seq` as text. */
    id: z.string(),
    text: z.string(),
    relation: optionRelationSchema,
  })
  .readonly();

/** `text` is Japanese: show it with `lang="ja"`. */
const promptSchema = z.strictObject({ text: z.string() }).readonly();

const wordReadingPromptSchema = z
  .strictObject({
    text: z.string(),
    /** An English meaning, given only when the written form also has other readings. */
    gloss: z.string().exactOptional(),
  })
  .readonly();

const version = z.literal(EXERCISE_SPEC_VERSION);
const options = z.array(exerciseOptionSchema).min(2).readonly();

const choiceSpec = <T extends 'E1' | 'E5'>(type: T) =>
  z
    .strictObject({
      version,
      type: z.literal(type),
      input: z.literal('choice'),
      prompt: promptSchema,
      options,
      key: choiceKeySchema,
    })
    .readonly();

const typedMeaningSpec = <T extends 'E1' | 'E5'>(type: T) =>
  z
    .strictObject({
      version,
      type: z.literal(type),
      input: z.literal('typed'),
      prompt: promptSchema,
      key: meaningKeySchema,
    })
    .readonly();

/** E1 kanji meaning, E4 word reading, E5 word meaning. */
export const exerciseSpecSchema = z
  .union([
    choiceSpec('E1'),
    typedMeaningSpec('E1'),
    z
      .strictObject({
        version,
        type: z.literal('E4'),
        input: z.literal('typed'),
        prompt: wordReadingPromptSchema,
        key: readingKeySchema,
      })
      .readonly(),
    choiceSpec('E5'),
    typedMeaningSpec('E5'),
  ])
  .meta({ id: 'ExerciseSpec' });

/** Shown once, before the first exercise of a new kanji. */
export const lessonCardSchema = z
  .strictObject({
    kanji: z.string(),
    keyword: z.string(),
    /** Up to three more English meanings; the keyword is not repeated. */
    meanings: z.array(z.string()).max(3).readonly(),
    /** Core readings, on before kun, the main one of each kind first. */
    readings: z
      .array(
        z
          .strictObject({
            kind: z.enum(['on', 'kun']),
            /** Hiragana, without the okurigana. */
            kana: z.string(),
            okurigana: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    /** Up to three common words, the most frequent first. */
    words: z
      .array(
        z.strictObject({ text: z.string(), reading: z.string(), gloss: z.string() }).readonly(),
      )
      .max(3)
      .readonly(),
  })
  .readonly()
  .meta({ id: 'LessonCard' });

export type ExerciseAnswerKey = z.infer<typeof answerKeySchema>;
export type ExerciseOption = z.infer<typeof exerciseOptionSchema>;
export type ExerciseSpec = z.infer<typeof exerciseSpecSchema>;
export type LessonCard = z.infer<typeof lessonCardSchema>;
