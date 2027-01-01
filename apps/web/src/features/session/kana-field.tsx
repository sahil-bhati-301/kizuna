import { kanaWhileTyping } from '@kizuna/drills/grading';
import { Input, type InputProps } from '@kizuna/ui';
import { useLayoutEffect, useReducer, useRef, type ChangeEvent } from 'react';

/** Where the letters start that are not kana yet; a space counts, as readings have none. */
const LATIN = /[a-z\uff41-\uff5a\uff21-\uff3a\-\uff0d\s]/i;

/**
 * The text before the cursor with its romaji as kana. Kana and kanji in front of the first letter
 * stay as they are: a Japanese keyboard may have put katakana there.
 */
export function typeKana(before: string): string {
  const start = before.search(LATIN);
  return start < 0 ? before : before.slice(0, start) + kanaWhileTyping(before.slice(start));
}

/**
 * A text field that turns romaji into kana while typing. Only the text before the cursor changes,
 * and only after something was typed or pasted: not while a keyboard is composing (Japanese ones,
 * and on Android Latin ones too), and not after deleting or undoing. What stays Latin is read as
 * kana when the answer is marked.
 */
export function KanaField({
  value,
  onText,
  ...props
}: Omit<InputProps, 'value' | 'onChange' | 'type'> & {
  value: string;
  onText: (text: string) => void;
}) {
  const field = useRef<HTMLInputElement | null>(null);
  const isComposing = useRef(false);
  const caret = useRef<number | null>(null);
  // Typing a space leaves the text as it was; React must still put the field right.
  const [, render] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    if (caret.current === null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const { value: text, selectionStart } = event.target;
    const { isComposing: composing = false, inputType = '' } = event.nativeEvent as InputEvent;
    const leaveAlone =
      isComposing.current || composing || /^(delete|history)|Composition/.test(inputType);
    const end = selectionStart ?? text.length;
    const kana = leaveAlone ? text.slice(0, end) : typeKana(text.slice(0, end));
    const next = kana + text.slice(end);
    if (next !== text) {
      caret.current = kana.length;
      render();
    }
    onText(next);
  }

  return (
    <Input
      {...props}
      ref={(element) => {
        field.current = element;
        const { ref } = props;
        if (typeof ref === 'function') return ref(element);
        if (ref) ref.current = element;
      }}
      lang="ja"
      value={value}
      onChange={onChange}
      onCompositionStart={() => {
        isComposing.current = true;
      }}
      onCompositionEnd={() => {
        isComposing.current = false;
      }}
    />
  );
}
