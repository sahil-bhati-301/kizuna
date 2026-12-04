import { NotFoundError } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { userProfileRepo, type UserProfile } from '../infra/user-profile-repo.js';
import { userSettingsRepo, type SettingsRecord } from '../infra/user-settings-repo.js';

export interface Me {
  readonly user: UserProfile;
  readonly settings: SettingsRecord;
}

/** The transaction's user's profile and settings (`GET /v1/me`, W06-5 AC2). */
export async function getMe(tx: UserTx): Promise<Me> {
  const user = await userProfileRepo.get(tx);
  const settings = await userSettingsRepo.getRecord(tx);
  if (!user || !settings) throw new NotFoundError('No account found for this session.');
  return { user, settings };
}
