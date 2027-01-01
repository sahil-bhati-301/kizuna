import { Button } from '@kizuna/ui';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { reasonOf, type ExerciseStep } from './session-machine';

const REASONS: Record<ReturnType<typeof reasonOf>, string> = {
  DUE: 'It was time to review this, before you forget it.',
  OVERDUE: 'This review has been waiting for a few days, so it is time to catch up on it.',
  NEW: 'This kanji is new, and you are learning it now.',
  CONTEXT_UNLOCK: 'This word is new. You remember its kanji well enough to start it.',
  RETEACH: 'You missed this on several days in a row, so you are learning it again.',
  RELEARN: 'You missed this earlier in this session, so you got it once more.',
};

/** Why the question was asked, in a sentence. */
export function reasonSentence(step: ExerciseStep): string {
  const isPractice = step.repeat && step.item.graduated === true;
  return isPractice
    ? `${REASONS.RELEARN} This is only practice: it does not change when you see it next.`
    : REASONS[reasonOf(step)];
}

/** Closed until asked for. */
export function WhyThis({ step }: { step: ExerciseStep }) {
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  return (
    <div className="w-full">
      <Button
        variant="ghost"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => setIsOpen(!isOpen)}
      >
        Why this?
        <ChevronDown aria-hidden className={isOpen ? 'size-4 rotate-180' : 'size-4'} />
      </Button>
      <p id={id} hidden={!isOpen} className="mt-1 text-sm">
        {reasonSentence(step)}
      </p>
    </div>
  );
}
