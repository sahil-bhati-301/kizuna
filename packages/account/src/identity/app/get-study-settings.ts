import { NotFoundError } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { nthLearningDayStart } from '../domain/learning-day.js';
import type { DailyGoal } from '../domain/settings.js';
import { scheduleHistoryRepo } from '../infra/schedule-history-repo.js';
import { userProfileRepo } from '../infra/user-profile-repo.js';
import { userSettingsRepo } from '../infra/user-settings-repo.js';

/** What planning and scheduling need to know about a learner. */
export interface StudySettings {
  readonly retention: number;
  readonly dailyGoal: DailyGoal;
  readonly newPerDayMax: number;
  /** Start of the n-th learning day after the one that holds `from`; 0 is that day itself. */
  readonly learningDay: (from: Date, n: number) => Date;
}

/** The transaction's user's study settings, with their learning days (W08-3). */
export async function getStudySettings(tx: UserTx): Promise<StudySettings> {
  const profile = await userProfileRepo.get(tx);
  const settings = await userSettingsRepo.getRecord(tx);
  if (!profile || !settings) throw new NotFoundError('No account found for this session.');
  const history = await scheduleHistoryRepo.list(tx);
  // Without a change so far, today's values cover every instant.
  const schedule = history.length
    ? history
    : [
        {
          effectiveFrom: new Date(0),
          timezone: profile.timezone,
          dayStartHour: profile.dayStartHour,
        },
      ];
  return {
    retention: settings.desiredRetention,
    dailyGoal: settings.dailyGoal,
    newPerDayMax: settings.newPerDayMax,
    learningDay: (from, n) => nthLearningDayStart(from, n, schedule),
  };
}
