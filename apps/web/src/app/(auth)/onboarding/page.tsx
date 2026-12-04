import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OnboardingView } from './onboarding-view';

export const metadata: Metadata = { title: 'Set your goal' };

export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingView />
    </Suspense>
  );
}
