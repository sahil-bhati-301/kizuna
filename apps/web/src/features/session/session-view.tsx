'use client';

import type { AnswerResponse } from '@kizuna/drills/grading';
import { Alert, Button } from '@kizuna/ui';
import Link from 'next/link';
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { ApiStatusError, useMarkKnown, useStudySession, type StudySession } from '../../shared/api';
import { newId } from '../../shared/ids';
import type { KeptAnswer } from './answer-store';
import { useAnswers, useOutboxStatus } from './answers-provider';
import { FeedbackPanel, ResultSentence } from './feedback';
import { HelpSheet, useHelpKey } from './help-sheet';
import { LessonCard } from './lesson-card';
import { Question, SecondTry } from './question';
import { resumeSession } from './resume-session';
import { SaveNotice } from './save-notice';
import { exercisesLeft, sessionReducer, type SessionAction } from './session-machine';
import { Summary } from './summary';
import { WordCard } from './word-card';

export function SessionView({ id }: { id: string }) {
  const { userId, store, outbox } = useAnswers();
  const query = useStudySession(userId, id, async () => {
    const kept = await store.answersOf(userId, id);
    // Another tab may have left some: the summary must wait for them too.
    await outbox.takeUp();
    void outbox.flush();
    return kept;
  });
  const status = query.data?.session.status;
  useEffect(() => {
    // Finished on another device, or too old: nothing to continue here.
    if (status === 'completed' || status === 'expired') void store.finish(userId, id);
  }, [status, store, userId, id]);
  if (status === 'expired')
    return <Problem>This session is more than a week old. Start a new one from Home.</Problem>;
  if (query.data) return <RunningSession {...query.data} />;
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

function RunningSession({ session, kept }: { session: StudySession; kept: readonly KeptAnswer[] }) {
  const [state, dispatch] = useReducer(sessionReducer, null, () => resumeSession(session, kept));
  const { userId, store, outbox } = useAnswers();
  const pendingHere = () => outbox.pendingOf(session.id);
  const pending = useSyncExternalStore(outbox.subscribe, pendingHere, pendingHere);
  const { failing } = useOutboxStatus();

  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);
  useEffect(
    () =>
      outbox.onOutcome((sessionId, outcome) => {
        if (sessionId !== session.id || outcome.status === 'rejected') return;
        const { idempotencyKey: answerKey, correct } = outcome;
        const confirmed: SessionAction = { type: 'confirmed', answerKey, correct };
        // Kept only if it changes something: a late verdict must not do so after a reload either.
        if (sessionReducer(latest.current, confirmed) !== latest.current)
          void store.setVerdict(userId, session.id, answerKey, correct);
        dispatch(confirmed);
      }),
    [outbox, store, userId, session.id],
  );

  const left = exercisesLeft(state);
  useEffect(() => {
    if (session.status === 'active') void store.open(userId, session, left);
  }, [store, userId, session, left]);
  const onCompleted = useCallback(
    () => void store.finish(userId, session.id),
    [store, userId, session.id],
  );

  const { phase } = state;
  const marking = useMarkKnown();
  const newKanji = phase === 'lesson' && state.step.item.reason === 'NEW' ? state.step.item : null;
  /** Nothing else happens on the card until the server has answered. */
  const isMarking = marking.isPending && marking.variables === newKanji?.itemId;
  const onContinue = useCallback(() => {
    if (!isMarking) dispatch({ type: 'continued' });
  }, [isMarking]);
  const onKnown = () => {
    if (!newKanji || isMarking) return;
    marking.mutate(newKanji.itemId, {
      onSuccess: () => dispatch({ type: 'skipped', item: newKanji }),
    });
  };
  const [helpOpen, setHelpOpen] = useState(false);
  useHelpKey(useCallback(() => setHelpOpen(true), []));
  useSpaceToContinue(!helpOpen && (phase === 'lesson' || phase === 'feedback'), onContinue);

  /** When the question on the screen appeared. */
  const shownAt = useRef(0);
  const step = phase === 'answering' || phase === 'retrying' ? state.step : null;
  useEffect(() => {
    shownAt.current = performance.now();
  }, [step, phase]);

  const onAnswer = useCallback(
    (response: AnswerResponse) => {
      if (!step) return;
      const idempotencyKey = newId();
      dispatch({ type: 'answered', answerKey: idempotencyKey, response });
      outbox.add(session, {
        idempotencyKey,
        exerciseId: step.exercise.id,
        occurredAt: new Date().toISOString(),
        response,
        // The try within this showing. A question that came back starts at 1 again: with 2 a new
        // kanji could never graduate (W08-6).
        attempt: phase === 'retrying' ? 2 : 1,
        hints: 0,
        latencyMs: Math.max(0, Math.round(performance.now() - shownAt.current)),
        // The server decides whether a repeat still counts (W09-5).
        repeat: step.repeat,
      });
    },
    [step, phase, outbox, session],
  );

  return (
    // The height of the screen without the padding of the frame.
    <div className="flex min-h-[calc(100dvh-2rem)] flex-col gap-4 md:min-h-[calc(100dvh-4rem)]">
      {phase === 'summary' ? null : (
        <header className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            {left === 0 ? 'Last one' : `${left} left`}
          </p>
          <div className="flex">
            <Button variant="ghost" aria-keyshortcuts="?" onClick={() => setHelpOpen(true)}>
              Help
            </Button>
            <Button asChild variant="ghost">
              <Link href="/home">Stop</Link>
            </Button>
          </div>
        </header>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {phase === 'retrying' ? <SecondTry firstTry={state.firstTry} /> : null}
        {phase === 'feedback' ? (
          <ResultSentence spec={state.step.exercise.spec} feedback={state.feedback} />
        ) : null}
      </p>
      <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} />
      <SaveNotice here={`/study/${session.id}`} />
      {phase === 'lesson' && state.step.item.lessonCard ? (
        <LessonCard
          key={state.step.item.itemId}
          card={state.step.item.lessonCard}
          place={state.step.item.lesson}
          again={state.step.item.reason === 'RETEACH'}
          onContinue={onContinue}
          known={
            newKanji
              ? {
                  onKnown,
                  saving: isMarking,
                  problem: marking.variables === newKanji.itemId ? problemOf(marking.error) : null,
                }
              : undefined
          }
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
        {phase === 'answering' || phase === 'retrying' ? (
          // The key gives the second try an empty field with the focus.
          <Question
            key={phase}
            spec={state.step.exercise.spec}
            firstTry={phase === 'retrying' ? state.firstTry : undefined}
            paused={helpOpen}
            onAnswer={onAnswer}
          />
        ) : null}
        {phase === 'feedback' ? (
          <FeedbackPanel step={state.step} feedback={state.feedback} onContinue={onContinue} />
        ) : null}
        {phase === 'summary' ? (
          <Summary
            session={session}
            allSaved={pending === 0}
            failing={failing}
            onRetry={() => void outbox.flush()}
            onCompleted={onCompleted}
          />
        ) : null}
      </div>
    </div>
  );
}

/** 409: another tab or device has answered a question about it meanwhile. */
const problemOf = (error: Error | null): 'failed' | 'started' | null =>
  error && (error instanceof ApiStatusError && error.status === 409 ? 'started' : 'failed');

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
