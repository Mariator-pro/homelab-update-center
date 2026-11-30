import { Button, Link, Modal, Spinner } from '@heroui/react';
import type { SystemView } from '../../server/api.ts';
import { freshChanges, orderChanges, releaseNotes } from '../changes.ts';
import { clock } from '../run.ts';
import { usePrefs } from '../usePrefs.ts';
import { ToneChip } from './StatusChip.tsx';

// Popup „Änderungen“: the changelogs of the open packages, one collapsible entry per source package, important ones
// first and those without a changelog last (spec/capabilities/system-update.md). While they load it shows a spinner; a
// failed load closes it (SystemPage), the error popup of the app says why.
export function ChangesDialog({ s, open, onClose }: { s: SystemView; open: boolean; onClose: () => void }) {
  const { t } = usePrefs();
  const loading = s.running === 'aenderungen';
  const list = freshChanges(s) && s.changes ? orderChanges(s.changes.list) : undefined;
  const withText = list?.filter((c) => !c.unavailable) ?? [];
  const without = list?.filter((c) => c.unavailable) ?? [];
  const notes = releaseNotes(s);

  return (
    <Modal>
      <Modal.Backdrop isOpen={open} onOpenChange={(o) => !o && onClose()}>
        <Modal.Container size="lg" scroll="inside">
          <Modal.Dialog className="sm:max-w-[760px]">
            <Modal.Header className="flex flex-col items-start gap-1">
              <Modal.Heading>{t.changesTitle(s.name)}</Modal.Heading>
              <p className="text-sm text-muted">
                {t.changesIntro}
                {list && s.changes && ` ${t.changesAt(clock(t, s.changes.at))}.`}
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-3 text-sm">
              {notes && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3">
                  <span>{t.releaseNotesProxmox(notes.product, notes.version)}</span>
                  <Link href={notes.url} target="_blank" rel="noreferrer">
                    {t.openReleaseNotes}
                    <Link.Icon />
                  </Link>
                </div>
              )}
              {loading && (
                <span className="flex items-center gap-2">
                  <Spinner size="sm" />
                  {t.loadingChanges}
                </span>
              )}
              {!loading && list?.length === 0 && <p className="text-muted">{t.changesNone}</p>}
              {withText.map((c, i) => (
                <details key={c.source} open={i === 0 || undefined} className="rounded-xl border border-default p-3">
                  {/* the flex row sits inside, so summary keeps its triangle */}
                  <summary className="cursor-pointer">
                    <span className="inline-flex flex-wrap items-center gap-2 align-middle">
                      <span className="font-mono font-semibold">{c.source}</span>
                      <span className="font-mono text-xs text-muted">
                        {c.from} → {c.to}
                      </span>
                      {c.major && <ToneChip tone="todo">{t.changesMajor}</ToneChip>}
                      {!c.major && c.key && <ToneChip tone="todo">{t.changesKey}</ToneChip>}
                    </span>
                  </summary>
                  {(c.packages.length > 1 || c.packages[0] !== c.source) && <p className="mt-2 text-xs text-muted">{t.changesPackages(c.packages)}</p>}
                  {c.lines.length ? (
                    <pre className="mt-2 overflow-x-auto rounded bg-default p-3 font-mono text-xs whitespace-pre-wrap">{c.lines.join('\n')}</pre>
                  ) : (
                    <p className="mt-2 text-muted">{t.changesNoEntries}</p>
                  )}
                  {c.truncated && <p className="mt-1 text-xs text-muted">{t.changesTruncated}</p>}
                </details>
              ))}
              {without.length > 0 && (
                <div className="flex flex-col gap-1 rounded-xl border border-default p-3">
                  <span className="font-semibold">{t.changesUnavailable}</span>
                  <span className="text-xs text-muted">{t.changesUnavailableText}</span>
                  <ul className="font-mono text-xs">
                    {without.map((c) => (
                      <li key={c.source}>
                        {c.source} {c.from} → {c.to}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="primary">
                {t.close}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
