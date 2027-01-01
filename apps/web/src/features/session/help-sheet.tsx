import { Dialog } from '@kizuna/ui';
import { useEffect, type ReactNode } from 'react';
import { FOCUS_ON_MOUNT } from './use-focus-on-mount';

const KEYS = [
  ['1 to 6', 'Pick an answer'],
  ['Enter', 'Check what you typed'],
  ['Space', 'Continue'],
  ['?', 'Open this help, unless you are typing'],
] as const;

/** How to type what is not plain; a test types every example. */
export const TYPING = [
  { kana: 'ん', keys: ['n', 'nn'], romaji: 'shinbun', example: 'しんぶん' },
  { kana: 'ん', keys: ["n'"], note: 'before a vowel', romaji: "kin'en", example: 'きんえん' },
  { kana: 'っ', keys: [], note: 'the next letter twice', romaji: 'kitte', example: 'きって' },
  { kana: 'づ', keys: ['du'], romaji: 'tsuduku', example: 'つづく' },
  { kana: 'ー', keys: ['-'], romaji: 'ko-hi-', example: 'こーひー' },
] as const;

const Key = ({ children }: { children: ReactNode }) => (
  <kbd className="whitespace-nowrap rounded-sm border border-border bg-muted px-1.5 py-0.5 font-mono text-sm">
    {children}
  </kbd>
);
const Ja = ({ children }: { children: ReactNode }) => <span lang="ja">{children}</span>;

/** The keys of a session and how to type kana. */
export function HelpSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Help"
      description="How to type Japanese, and the keys you can use."
      // The server's verdict may have changed the screen meanwhile.
      fallbackFocus={() => document.querySelector<HTMLElement>(`[${FOCUS_ON_MOUNT}]`)}
    >
      <section>
        <h3 className="mb-2 font-semibold">Typing a reading</h3>
        <p className="text-sm">
          Type it the way it sounds in English letters, and it turns into kana: <Key>ka</Key>{' '}
          becomes <Ja>か</Ja>. A Japanese keyboard works too. You can always use hiragana, also for
          words in katakana.
        </p>
        <ul className="mt-3 divide-y divide-border">
          {TYPING.map((row) => (
            <li key={row.romaji} className="flex items-baseline gap-3 py-2">
              <span lang="ja" className="w-8 shrink-0 text-xl">
                {row.kana}
              </span>
              <span className="flex-1 text-sm">
                {row.keys.map((key, i) => (
                  <span key={key}>
                    {i > 0 ? ' or ' : null}
                    <Key>{key}</Key>
                  </span>
                ))}{' '}
                {'note' in row ? row.note : null}
              </span>
              <span className="text-right text-sm">
                {row.romaji} → <Ja>{row.example}</Ja>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-muted-foreground">
          An n at the end stays an n until you press Check. It then counts as <Ja>ん</Ja>.
        </p>
      </section>
      <section>
        <h3 className="mb-2 font-semibold">Keys</h3>
        <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-sm">
          {KEYS.map(([key, what]) => (
            <div key={key} className="contents">
              <dt>
                <Key>{key}</Key>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
    </Dialog>
  );
}

/** `?` opens the help, except in a text field, where it is a character like any other. */
export function useHelpKey(onHelp: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea')) return;
      event.preventDefault();
      onHelp();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onHelp]);
}
