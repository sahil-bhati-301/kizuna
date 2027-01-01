import { Button, Card, CardContent, cn } from '@kizuna/ui';
import { useKanjiDetail } from '../../shared/content';
import { Credits, KanjiParts, StrokeOrder } from '../kanji';
import type { SessionItem } from './session-machine';
import { useFocusOnMount } from './use-focus-on-mount';

type LessonCardData = NonNullable<SessionItem['lessonCard']>;

/**
 * A kanji that is new or taught again, before its first question. Strokes and parts come from files
 * and may be late or missing. So that nothing moves then, the drawing lies over the kanji, the parts
 * come last, and the card fills the screen with "Continue" at its bottom.
 */
export function LessonCard({
  card,
  place,
  again,
  onContinue,
}: {
  card: LessonCardData;
  /** Absent for a kanji taught again and in older sessions. */
  place?: SessionItem['lesson'];
  /** The learner has met it before and keeps missing it. */
  again: boolean;
  onContinue: () => void;
}) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const { detail, credits } = useKanjiDetail(card.kanji);
  const strokes = detail?.strokes;
  return (
    // Down to the edge of the screen: the margin takes back the padding of the frame.
    <Card className="-mb-4 flex flex-1 flex-col rounded-b-none border-b-0 md:-mb-8">
      <CardContent className="flex flex-1 flex-col gap-6 p-6 pb-0">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="text-sm text-muted-foreground">
            <p className="font-medium">{again ? 'Let’s look at this again' : 'New kanji'}</p>
            {place ? (
              <p>
                Lesson {place.number}, {place.position} of {place.size}
              </p>
            ) : null}
          </div>
          <div className="relative w-full">
            <h1 ref={heading} tabIndex={-1} className="outline-none">
              <span
                lang="ja"
                // Hidden from sight only, under its own drawing.
                className={cn(
                  'mx-auto flex size-40 items-center justify-center text-[8.5rem] leading-none',
                  strokes && 'opacity-0',
                )}
              >
                {card.kanji}
              </span>
              <span className="block text-2xl font-semibold">{card.keyword}</span>
            </h1>
            {strokes ? <StrokeOrder strokes={strokes} /> : null}
          </div>
          {card.meanings.length > 0 ? (
            <p className="text-muted-foreground">Also: {card.meanings.join(', ')}</p>
          ) : null}
        </div>
        {card.readings.length > 0 ? (
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Readings</h2>
            <ul className="flex flex-wrap gap-2">
              {card.readings.map(({ kind, kana, okurigana }) => (
                <li
                  key={`${kind}-${kana}-${okurigana ?? ''}`}
                  className="rounded-md border border-border px-3 py-1.5"
                >
                  <span lang="ja">
                    {kana}
                    {okurigana ? <span className="text-muted-foreground">{okurigana}</span> : null}
                  </span>{' '}
                  <span className="text-xs text-muted-foreground">{kind}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {card.words.length > 0 ? (
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Words</h2>
            <ul className="flex flex-col gap-2">
              {card.words.map(({ text, reading, gloss }) => (
                <li key={text} className="flex flex-wrap items-baseline gap-x-3">
                  <span lang="ja" className="text-lg">
                    {text}
                  </span>
                  {reading === text ? null : (
                    <span lang="ja" className="text-sm text-muted-foreground">
                      {reading}
                    </span>
                  )}
                  <span className="text-sm">{gloss}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {detail ? (
          <>
            <KanjiParts detail={detail} />
            <Credits credits={credits} />
          </>
        ) : null}
        <div className="sticky bottom-0 -mx-6 mt-auto flex flex-col bg-card px-6 pb-6 pt-3">
          <Button size="lg" onClick={onContinue}>
            Continue
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
