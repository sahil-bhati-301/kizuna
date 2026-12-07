import * as React from 'react';
import { cn } from '../cn';

export type LabelProps = React.LabelHTMLAttributes<HTMLLabelElement>;

/** A visible label; always pair it with a control through `htmlFor`. */
export function Label({ className, ...props }: LabelProps) {
  return (
    <label className={cn('mb-1 block text-sm font-medium text-foreground', className)} {...props} />
  );
}
