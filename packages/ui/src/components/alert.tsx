import * as React from 'react';
import { cn } from '../cn';

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  /** `error` uses role="alert"; `status` uses role="status". Both can take focus (tabIndex -1). */
  tone?: 'status' | 'error';
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * A message region. It is focusable by script (tabIndex -1) so a form can move focus to it after
 * a submit, which announces the result to screen readers.
 */
export function Alert({ className, tone = 'status', ref, ...props }: AlertProps) {
  return (
    <div
      ref={ref}
      role={tone === 'error' ? 'alert' : 'status'}
      tabIndex={-1}
      className={cn(
        'rounded-md border p-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        tone === 'error'
          ? 'border-destructive bg-background text-destructive'
          : 'border-border bg-muted text-foreground',
        className,
      )}
      {...props}
    />
  );
}
