import { Chip, Spinner } from '@heroui/react';
import type { Status } from '../status.ts';
import { color, toneOf, type Tone } from '../tone.ts';
import { usePrefs } from '../usePrefs.ts';

export function ToneChip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <Chip size="sm" variant="soft" color={color[tone]}>
      {tone === 'running' && <Spinner size="sm" />}
      {children}
    </Chip>
  );
}

export function StatusChip({ status }: { status: Status }) {
  const { t } = usePrefs();
  return <ToneChip tone={toneOf[status]}>{t.status[status]}</ToneChip>;
}
