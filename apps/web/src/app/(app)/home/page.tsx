import type { Metadata } from 'next';
import { HomeView } from '../../../features/home/home-view';

export const metadata: Metadata = { title: 'Home' };

export default function HomePage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Home</h1>
      <HomeView />
    </div>
  );
}
