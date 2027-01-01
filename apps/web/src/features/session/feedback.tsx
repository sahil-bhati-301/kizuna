import { Button, Card, CardContent, cn } from '@kizuna/ui';
import { Check, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ExerciseStep, Feedback } from './session-machine';
import { useFocusOnMount } from './use-focus-on-mount';
import { WhyThis } from './why-this';

type Spec = ExerciseStep['exercise']['spec'];

/** What counts as right; the main answer first. */
export function acceptedTexts(spec: Spec): readonly string[] {
  if (spec.input === 'typed') return spec.key.accept;
  const { correctOptionId } = spec.key;
  return spec.options.filter((o) => o.id === correctOptionId).map((o) => o.text);
}

/** What the learner answered, as they saw it; null for "I don't know". */
function answerText(spec: Spec, { response, graded }: Feedback): string | null {
  if (response.kind === 'dont_know') return null;
  // A reading may end in letters that only marking turned into kana: ほn.
  if (response.kind === 'text')
    return spec.type === 'E4' ? graded.normalised : response.text.trim();
  return spec.input === 'choice'
    ? (spec.options.find((o) => o.id === response.optionId)?.text ?? null)
    : null;
}

const COMES_BACK = 'This one comes back later in the session.';

/** The answers to a reading question are Japanese, all others English. */
const inItsLanguage = (spec: Spec, value: ReactNode) =>
  spec.type === 'E4' ? <span lang="ja">{value}</span> : value;

/** The result in short, for the live region. */
export function ResultSentence({ spec, feedback }: { spec: Spec; feedback: Feedback }) {
  const [main = ''] = acceptedTexts(spec);
  if (!feedback.correct) return <>Not quite. The answer is {inItsLanguage(spec, main)}.</>;
  return feedback.returns ? `Right. ${COMES_BACK}` : 'Right.';
}

export function FeedbackPanel({
  step,
  feedback,
  onContinue,
}: {
  step: ExerciseStep;
  feedback: Feedback;
  onContinue: () => void;
}) {
  const button = useFocusOnMount<HTMLButtonElement>();
  const { spec } = step.exercise;
  const { correct, graded, returns } = feedback;
  const [main, ...others] = acceptedTexts(spec);
  const given = answerText(spec, feedback);
  const text = (value: ReactNode) => inItsLanguage(spec, value);
  const Icon = correct ? Check : X;

  return (
    <Card className={cn('border-2', correct ? 'border-success' : 'border-destructive')}>
      <CardContent className="flex flex-col items-center gap-4 p-6 text-center">
        <p
          className={cn(
            'flex items-center gap-2 text-xl font-semibold',
            correct ? 'text-success' : 'text-destructive',
          )}
        >
          <Icon aria-hidden className="size-6" />
          {correct ? 'Right' : 'Not quite'}
        </p>
        <h1 className="flex flex-col gap-1">
          <span lang="ja" className="text-6xl leading-tight">
            {spec.prompt.text}
          </span>
          <span className="text-2xl font-semibold">{text(main)}</span>
        </h1>
        {others.length > 0 ? (
          <p className="text-muted-foreground">Also right: {text(others.slice(0, 4).join(', '))}</p>
        ) : null}
        {correct && graded.typoTolerated && graded.matched ? (
          <p>
            Small typing mistake. The spelling is <strong>{graded.matched}</strong>.
          </p>
        ) : null}
        {!correct && given ? <p>You answered: {text(given)}</p> : null}
        {!correct && graded.result === 'alt_valid' ? (
          <p>That is a real reading, but not the one asked for here.</p>
        ) : null}
        {returns ? <p className="text-sm text-muted-foreground">{COMES_BACK}</p> : null}
        <Button ref={button} size="lg" className="w-full" onClick={onContinue}>
          Continue
        </Button>
        <WhyThis step={step} />
      </CardContent>
    </Card>
  );
}
