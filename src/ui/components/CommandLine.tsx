import { Button } from '@heroui/react';
import { useCopy } from '../useCopy.ts';
import { usePrefs } from '../usePrefs.ts';
import { CheckIcon, CopyIcon } from './icons.tsx';

// A command for the terminal with a button that copies it (assistant, and the notice about an outdated helper script).
export function CommandLine({ text }: { text: string }) {
  const { t } = usePrefs();
  const [copied, copy] = useCopy();
  return (
    <div className="flex items-start gap-2 rounded-lg border border-default/60 bg-default/20 py-2 pr-2 pl-3">
      <pre className="m-0 min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-6 whitespace-pre select-all">{text}</pre>
      {/* outline, not ghost: copying the command is what the page is there for; a tick and „Kopiert“ for a moment after copying */}
      <Button size="sm" variant="outline" onPress={() => copy(text)}>
        {copied ? <CheckIcon size={14} className="text-success" /> : <CopyIcon size={14} />}
        <span aria-live="polite">{copied ? t.copied : t.setup.copy}</span>
      </Button>
    </div>
  );
}
