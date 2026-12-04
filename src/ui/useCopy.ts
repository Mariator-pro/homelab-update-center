import { useEffect, useRef, useState } from 'react';

// How long a copy button shows its tick after copying.
const COPIED_MS = 1500;

// Copies text to the clipboard; `copied` stays true for a moment afterwards, so the button can show a tick.
export function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        clearTimeout(timer.current);
        setCopied(true);
        timer.current = setTimeout(() => setCopied(false), COPIED_MS);
      })
      .catch(() => {});
  return [copied, copy];
}
