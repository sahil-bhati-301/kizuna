'use client';

import type { AnswerResponse } from '@kizuna/drills/grading';
import { Alert, Button } from '@kizuna/ui';
import Link from 'next/link';
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import {
  ApiStatusError,
  useSendAnswers,
  useStudySession,
  type StudySession,
} from '../../shared/api';
import { AnswerOutbox, answersSent, rememberOutbox, type OutboxStatus } from './answer-outbox';
import { FeedbackPanel, resultSentence } from './feedback';
import { LessonCard } from './lesson-card';
import { Question } from './question';
import { exercisesLeft, initialState, sessionReducer } from './session-machine';
import { Summary } from './summary';
import { WordCard } from './word-card';

export function SessionView({ id }: { id: string }) {
  const query = useStudySession(
    id,
    useCallback(() => answersSent(id), [id]),
  );
  if (query.data?.status === 'expired')
    return <Problem>This session is more than a week old. Start a new one from Home.</Problem>;
  if (query.data) return <RunningSession session={query.data} />;
  if (query.error) {
    const { error } = query;
    if (error instanceof ApiStatusError && [400, 404].includes(error.status))
      return <Problem>We could not find this session. Start a new one from Home.</Problem>;
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert tone="error">
          We could not load your session. Check your connection and try again.
        </Alert>
        <Button onClick={() => void query.refetch()}>Try again</Button>
      </div>
    );
  }
  return <p role="status">Loading…</p>;
}

const Problem = ({ children }: { children: string }) => (
  <div className="flex flex-col items-start gap-3">
    <Alert tone="error">{children}</Alert>
    <Button asChild>
      <Link href="/home">Back to Home</Link>
    </Button>
  </div>
);

function RunningSession({ session }: { session: StudySession }) {
  const [state, dispatch] = useReducer(sessionReducer, initialState, (loading) =>
    sessionReducer(loading, { type: 'loaded', session }),
  );
  const send = useSendAnswers(session.id);
  const [outbox] = useState(
    () =>
      new AnswerOutbox(send, (outcome) => {
        if (outcome.status !== 'rejected')
          dispatch({
            type: 'confirmed',
            answerKey: outcome.idempotencyKey,
            correct: outcome.correct,
          });
      }),
  );
  const status = useSyncExternalStore(outbox.subscribe, outbox.getStatus, outbox.getStatus);

  const onContinue = useCallback(() => dispatch({ type: 'continued' }), []);
  const { phase } = state;
  useSpaceToContinue(phase === 'lesson' || phase === 'feedback', onContinue);

  /** When the question on the screen appeared. */
  const shownAt = useRef(0);
  const step = phase === 'answering' ? state.step : null;
  useEffect(() => {
    shownAt.current = performance.now();
  }, [step]);

  const onAnswer = useCallback(
    (response: AnswerResponse) => {
      if (!step) return;
      const idempotencyKey = crypto.randomUUID();
      dispatch({ type: 'answered', answerKey: idempotencyKey, response });
      rememberOutbox(session.id, outbox);
      outbox.add({
        idempotencyKey,
        exerciseId: step.exercise.id,
        occurredAt: new Date().toISOString(),
        response,
        // One try per showing: with 2 a new kanji that came back could never graduate (W08-6).
        attempt: 1,
        hints: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - shownAt.current)),
        // The server decides whether a repeat still counts (W09-5).
        repeat: step.repeat,
      });
    },
    [step, outbox, session.id],
  );

  const left = exercisesLeft(state);

  return (
    // The height of the screen without the padding of the frame.
    <div className="flex min-h-[calc(100dvh-2rem)] flex-col gap-4 md:min-h-[calc(100dvh-4rem)]">
      {phase === 'summary' ? null : (
        <header className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {left === 0 ? 'Last one' : `${left} left`}
          </p>
          <Button asChild variant="ghost">
            <Link href="/home">Stop</Link>
          </Button>
        </header>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {phase === 'feedback' ? resultSentence(state.step.exercise.spec, state.feedback) : ''}
      </p>
      <SaveNotice status={status} />
      {phase === 'lesson' && state.step.item.lessonCard ? (
        <LessonCard
          key={state.step.item.itemId}
          card={state.step.item.lessonCard}
          place={state.step.item.lesson}
          again={state.step.item.reason === 'RETEACH'}
          onContinue={onContinue}
        />
      ) : null}
      <div className="my-auto empty:hidden">
        {phase === 'lesson' && state.step.item.wordCard ? (
          <WordCard
            card={state.step.item.wordCard}
            again={state.step.item.reason === 'RETEACH'}
            onContinue={onContinue}
          />
        ) : null}
        {phase === 'answering' ? (
          <Question spec={state.step.exercise.spec} onAnswer={onAnswer} />
        ) : null}
        {phase === 'feedback' ? (
          <FeedbackPanel step={state.step} feedback={state.feedback} onContinue={onContinue} />
        ) : null}
        {phase === 'summary' ? (
          <Summary
            session={session}
            allSaved={status.pending === 0}
            failing={status.failing}
            onRetry={outbox.retryNow}
          />
        ) : null}
      </div>
    </div>
  );
}

function SaveNotice({ status: { failing, lost } }: { status: OutboxStatus }) {
  return (
    <>
      {failing ? (
        <Alert>Your answers are not saved yet. We keep trying. Please leave this page open.</Alert>
      ) : null}
      {lost > 0 ? (
        <Alert tone="error">
          {lost === 1 ? 'One answer' : `${lost} answers`} could not be saved. The session may be too
          old, or no longer available.
        </Alert>
      ) : null}
    </>
  );
}

/** Space continues, wherever the focus is; a focused button or link already handles it itself. */
function useSpaceToContinue(active: boolean, onContinue: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.repeat) return;
      if (event.target instanceof Element && event.target.closest('a, button, input')) return;
      event.preventDefault();
      onContinue();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onContinue]);
}
