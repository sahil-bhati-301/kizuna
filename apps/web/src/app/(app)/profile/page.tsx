import type { Metadata } from 'next';
import { ProfileView } from '../../../features/auth/profile-view';

export const metadata: Metadata = { title: 'Profile' };

export default function ProfilePage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Profile</h1>
      <ProfileView />
    </div>
  );
}
