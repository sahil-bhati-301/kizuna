'use client';

import { useSearchParams } from 'next/navigation';
import { OnboardingForm } from '../../../features/onboarding/onboarding-form';
import { safeNext } from '../../../shared/nav/next-path';

export function OnboardingView() {
  return <OnboardingForm next={safeNext(useSearchParams().get('next'))} />;
}
