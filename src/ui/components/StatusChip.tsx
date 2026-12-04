import { Chip, Spinner } from '@heroui/react';
import type { Status } from '../status.ts';
import { color, toneOf, type Tone } from '../tone.ts';
import { usePrefs } from '../usePrefs.ts';

// spinner: false where the page shows the running step itself (the head of a system page)
export function ToneChip({ tone, spinner = true, children }: { tone: Tone; spinner?: boolean; children: React.ReactNode }) {
  return (
    <Chip size="sm" variant="soft" color={color[tone]}>
      {tone === 'running' && spinner && <Spinner size="sm" />}
      {children}
    </Chip>
  );
}

// rebooting: „Startet neu“ in place of „Läuft gerade“
export function StatusChip({ status, rebooting, spinner }: { status: Status; rebooting?: boolean; spinner?: boolean }) {
  const { t } = usePrefs();
  return (
    <ToneChip tone={toneOf[status]} spinner={spinner}>
      {rebooting ? t.rebootingShort : t.status[status]}
    </ToneChip>
  );
}
