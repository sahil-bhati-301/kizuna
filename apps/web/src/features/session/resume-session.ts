import type { StudySession } from '../../shared/api';
import type { KeptAnswer } from './answer-store';
import { initialState, sessionReducer, showNow, type SessionState } from './session-machine';

/**
 * The state of a session after a reload: the plan and the kept answers, played through the same
 * reducer. It is where the learner was, with two differences: an answer on the screen counts as
 * read (as after `continued`), and the card of a question without an answer is shown again.
 *
 * `session.progress` counts only for a question with more answers there than here: those were given
 * on another device. Kept answers to what is no longer in the plan, or no longer asked, are left
 * out. Answers from two tabs may be mixed. Pure.
 */
export function resumeSession(session: StudySession, kept: readonly KeptAnswer[]): SessionState {
  const here = new Map<string, number>();
  for (const { answer } of kept)
    here.set(answer.exerciseId, (here.get(answer.exerciseId) ?? 0) + 1);
  const progress = Object.fromEntries(
    Object.entries(session.progress).filter(([id, { answers }]) => answers > (here.get(id) ?? 0)),
  );
  const start = sessionReducer(initialState, {
    type: 'loaded',
    session: { ...session, progress },
  });
  return goOn(kept.reduce(playAgain, start));
}

const goOn = (state: SessionState): SessionState =>
  state.phase === 'feedback' ? sessionReducer(state, { type: 'continued' }) : state;

function playAgain(before: SessionState, { answer, verdict }: KeptAnswer): SessionState {
  const { idempotencyKey: answerKey, exerciseId, response, attempt } = answer;
  let state = before;
  const isSecondTry =
    attempt > 1 && state.phase === 'retrying' && state.step.exercise.id === exerciseId;
  if (!isSecondTry) {
    // The answer is from another tab: a second try that is still open there counts as given up.
    if (state.phase === 'retrying')
      state = sessionReducer(state, {
        type: 'answered',
        answerKey: state.firstTry.answerKey,
        response: { kind: 'dont_know' },
      });
    state = goOn(state);
    const shown = attempt > 1 ? null : showNow(state, exerciseId);
    if (!shown) return state;
    state = shown;
  }
  state = sessionReducer(state, { type: 'answered', answerKey, response });
  return verdict === undefined
    ? state
    : sessionReducer(state, { type: 'confirmed', answerKey, correct: verdict });
}
