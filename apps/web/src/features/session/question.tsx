import type { AnswerResponse } from '@kizuna/drills/grading';
import { Button, Card, CardContent, cn, Input, Label, type InputProps } from '@kizuna/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { KanaField } from './kana-field';
import type { FirstTry, SessionExercise } from './session-machine';
import { useFocusOnMount } from './use-focus-on-mount';

type Spec = SessionExercise['spec'];
type Answer = (response: AnswerResponse) => void;

const QUESTIONS: Record<Spec['type'], string> = {
  E1: 'What does this kanji mean?',
  E4: 'How do you read this word?',
  E5: 'What does this word mean?',
};

/** Why the question is asked again at once. Also for the live region. */
export const SecondTry = ({ firstTry: { graded } }: { firstTry: FirstTry }) => (
  <>
    <span lang="ja">{graded.matched}</span> is a real reading of this word, but another one is asked
    for here. Try again.
  </>
);

/** One exercise: the Japanese text, then options or a text field, and always a way to pass. */
export function Question({
  spec,
  firstTry,
  paused = false,
  onAnswer,
}: {
  spec: Spec;
  /** Given for the second try after another real reading (W11-1). */
  firstTry?: FirstTry | undefined;
  /** Something lies over the question: no key answers it. */
  paused?: boolean;
  onAnswer: Answer;
}) {
  const heading = useFocusOnMount<HTMLHeadingElement>(spec.input === 'choice');
  // On a phone the question, the field and "Check" fit above an open keyboard (W11-4).
  const compact = spec.input === 'typed';
  return (
    <Card>
      <CardContent className={cn('flex flex-col gap-6 p-6', compact && 'max-sm:gap-4 max-sm:p-4')}>
        <h1
          id="question"
          ref={heading}
          tabIndex={-1}
          className="flex flex-col gap-2 text-center outline-none"
        >
          <span className="text-base text-muted-foreground">{QUESTIONS[spec.type]}</span>
          <span lang="ja" className={cn('text-7xl leading-tight', compact && 'max-sm:text-5xl')}>
            {spec.prompt.text}
          </span>
          {'reading' in spec.prompt && spec.prompt.reading ? (
            <span lang="ja" className="text-2xl">
              {spec.prompt.reading}
            </span>
          ) : null}
          {'gloss' in spec.prompt && spec.prompt.gloss ? (
            <span className="text-base">meaning “{spec.prompt.gloss}”</span>
          ) : null}
        </h1>
        {firstTry ? (
          <p id="second-try" className="rounded-md bg-muted p-3 text-center">
            <SecondTry firstTry={firstTry} />
          </p>
        ) : null}
        {spec.input === 'choice' ? (
          <Choices options={spec.options} paused={paused} onAnswer={onAnswer} />
        ) : (
          <TypedAnswer
            isReading={spec.type === 'E4'}
            isSecondTry={!!firstTry}
            onAnswer={onAnswer}
          />
        )}
        <Button variant="ghost" onClick={() => onAnswer({ kind: 'dont_know' })}>
          I don’t know
        </Button>
      </CardContent>
    </Card>
  );
}

type Options = Extract<Spec, { input: 'choice' }>['options'];

function Choices({
  options,
  paused,
  onAnswer,
}: {
  options: Options;
  paused: boolean;
  onAnswer: Answer;
}) {
  useEffect(() => {
    if (paused) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const option = /^[1-9]$/.test(event.key) ? options[Number(event.key) - 1] : undefined;
      if (option) onAnswer({ kind: 'choice', optionId: option.id });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [options, paused, onAnswer]);

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {options.map((option, i) => (
        <li key={option.id}>
          <Button
            variant="outline"
            className="h-auto min-h-14 w-full justify-start gap-3 whitespace-normal px-4 py-3 text-left text-base"
            aria-keyshortcuts={String(i + 1)}
            onClick={() => onAnswer({ kind: 'choice', optionId: option.id })}
          >
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-xs text-muted-foreground"
            >
              {i + 1}
            </span>
            {option.text}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function TypedAnswer({
  isReading,
  isSecondTry,
  onAnswer,
}: {
  isReading: boolean;
  isSecondTry: boolean;
  onAnswer: Answer;
}) {
  const [text, setText] = useState('');
  const [isEmpty, setIsEmpty] = useState(false);
  const ref = useFocusOnMount<HTMLInputElement>();

  function onText(next: string) {
    setText(next);
    setIsEmpty(false);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (text.trim() === '') setIsEmpty(true);
    else onAnswer({ kind: 'text', text });
  }

  const field: InputProps = {
    ref,
    id: 'answer',
    onKeyDown: (e) => {
      // The Enter that ends a Japanese input conversion must not send the answer.
      if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
    },
    maxLength: 200,
    autoComplete: 'off',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
    enterKeyHint: 'done',
    'aria-describedby': `question ${isSecondTry ? 'second-try ' : ''}answer-hint`,
    className: 'h-12 text-lg',
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div>
        <Label htmlFor="answer">{isReading ? 'Reading, in kana or romaji' : 'Meaning'}</Label>
        {isReading ? (
          <KanaField {...field} value={text} onText={onText} />
        ) : (
          <Input {...field} value={text} onChange={(e) => onText(e.target.value)} />
        )}
        <p id="answer-hint" role="status" className="mt-1 min-h-5 text-sm text-muted-foreground">
          {isEmpty ? 'Type an answer, or choose “I don’t know”.' : null}
        </p>
      </div>
      <Button type="submit" size="lg">
        Check
      </Button>
    </form>
  );
}
