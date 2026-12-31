import { Button, Card, CardContent } from '@kizuna/ui';
import type { SessionItem } from './session-machine';
import { useFocusOnMount } from './use-focus-on-mount';

type WordCardData = NonNullable<SessionItem['wordCard']>;

/** A word that is new or taught again, before its first question. */
export function WordCard({
  card,
  again,
  onContinue,
}: {
  card: WordCardData;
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
            {again ? 'Let’s look at this again' : 'New word'}
          </p>
          <h1 ref={heading} tabIndex={-1} className="max-w-full break-words outline-none">
            <span lang="ja" className="block text-5xl leading-tight">
              {card.text}
            </span>
            {card.reading === card.text ? null : (
              <span lang="ja" className="block text-2xl font-semibold">
                {card.reading}
              </span>
            )}
          </h1>
          {card.meanings.length > 0 ? (
            <p className="text-muted-foreground">{card.meanings.join(', ')}</p>
          ) : null}
        </div>
        {card.kanji.length > 0 ? (
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">Kanji</h2>
            <ul className="flex flex-col gap-2">
              {card.kanji.map(({ kanji, keyword }) => (
                <li key={kanji} className="flex flex-wrap items-baseline gap-x-3">
                  <span lang="ja" className="text-lg">
                    {kanji}
                  </span>
                  <span className="text-sm">{keyword}</span>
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
