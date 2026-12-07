import { Suspense, type ReactNode } from 'react';
import { AuthGuard } from '../../features/auth/auth-guard';
import { AppFrame } from '../../features/frame/app-frame';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AuthGuard>
        <AppFrame>{children}</AppFrame>
      </AuthGuard>
    </Suspense>
  );
}
