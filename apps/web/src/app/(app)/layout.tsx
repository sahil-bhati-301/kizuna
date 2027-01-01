import { Suspense, type ReactNode } from 'react';
import { AuthGuard } from '../../features/auth/auth-guard';
import { AppFrame } from '../../features/frame/app-frame';
import { AnswerKeeper } from '../../features/session/answers-provider';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AuthGuard>
        <AnswerKeeper>
          <AppFrame>{children}</AppFrame>
        </AnswerKeeper>
      </AuthGuard>
    </Suspense>
  );
}
