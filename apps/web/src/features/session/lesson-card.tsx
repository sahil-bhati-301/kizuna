import { Button, Card, CardContent } from '@kizuna/ui';
import type { SessionItem } from './session-machine';
import { useFocusOnMount } from './use-focus-on-mount';

type LessonCardData = NonNullable<SessionItem['lessonCard']>;

/** A kanji that is new or taught again, before its first question. */
export function LessonCard({
  card,
  again,
  onContinue,
}: {
  card: LessonCardData;
  /** The learner has met it before and keeps missing it. */
  again: boolean;
  onContinue: () => void;
}) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <Card>
      <CardContent className="flex flex-col gap-6 p-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-sm font-medium text-muted-foreground">
            {again ? 'Let’s look at this again' : 'New kanji'}
          </p>
          <h1 ref={heading} tabIndex={-1} className="outline-none">
            <span lang="ja" className="block text-8xl leading-tight">
              {card.kanji}
            </span>
            <span className="block text-2xl font-semibold">{card.keyword}</span>
          </h1>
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
        <Button size="lg" onClick={onContinue}>
          Continue
        </Button>
      </CardContent>
    </Card>
  );
}
