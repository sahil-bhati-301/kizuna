import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as React from 'react';
import { cn } from '../cn';
import { Button } from './button';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** Takes the focus after closing when what had it before is no longer on the page. */
  fallbackFocus?: () => HTMLElement | null;
  className?: string;
  children: React.ReactNode;
}

/**
 * A modal sheet: from the bottom on a phone, in the middle on a larger screen. The focus stays
 * inside, Esc and "Close" end it, and the focus goes back to where it was.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  fallbackFocus,
  className,
  children,
}: DialogProps) {
  const before = React.useRef<Element | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <DialogPrimitive.Content
          onOpenAutoFocus={() => {
            before.current = document.activeElement;
          }}
          onCloseAutoFocus={(event) => {
            // Radix gives the focus back only to a button of its own, and a key may have opened this.
            event.preventDefault();
            const { current } = before;
            const target =
              current instanceof HTMLElement && current.isConnected && current !== document.body
                ? current
                : fallbackFocus?.();
            target?.focus();
          }}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-6 text-card-foreground shadow-lg outline-none',
            'sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <DialogPrimitive.Title className="text-xl font-semibold leading-tight">
                {title}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                {description}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="outline">Close</Button>
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
