import { Chip, Spinner } from '@heroui/react';
import { AlertIcon, ShieldIcon } from './icons.tsx';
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

// open security updates: red with a shield, never in place of the status
export function SecurityChip({ count }: { count: number }) {
  const { t } = usePrefs();
  return (
    <ToneChip tone="error">
      <ShieldIcon size={12} />
      {t.securityUpdates(count)}
    </ToneChip>
  );
}

// warnings of Lynis: yellow, something to look at, not an error (spec/capabilities/security-check.md)
export function SecurityWarningChip({ count }: { count: number }) {
  const { t } = usePrefs();
  return (
    <ToneChip tone="todo">
      <AlertIcon size={12} />
      {t.securityWarnings(count)}
    </ToneChip>
  );
}
