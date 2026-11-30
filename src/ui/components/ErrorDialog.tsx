import { AlertDialog, Button } from '@heroui/react';
import { post } from '../api.ts';
import type { Failure } from '../run.ts';
import { usePrefs } from '../usePrefs.ts';

// Popup for a failed run or a click the server turned down; one at a time, the next comes after „Schließen“.
export function ErrorDialog({ failure, onClose }: { failure?: Failure; onClose: () => void }) {
  const { t } = usePrefs();
  return (
    <AlertDialog>
      <AlertDialog.Backdrop isOpen={!!failure} onOpenChange={(open) => !open && onClose()}>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[520px]">
            {failure && (
              <>
                <AlertDialog.Header>
                  <AlertDialog.Icon status="danger" />
                  <AlertDialog.Heading>{failure.title}</AlertDialog.Heading>
                </AlertDialog.Header>
                <AlertDialog.Body className="flex flex-col gap-3 text-sm">
                  <p>{failure.text}</p>
                  {failure.detail && (
                    <div>
                      <p className="text-xs text-muted">{t.errorLine}</p>
                      <pre className="overflow-x-auto rounded bg-default p-2 font-mono text-xs whitespace-pre-wrap">{failure.detail}</pre>
                    </div>
                  )}
                  {failure.log && <p className="text-xs text-muted">{t.logFile(failure.log)}</p>}
                </AlertDialog.Body>
                <AlertDialog.Footer>
                  {failure.log && (
                    <Button variant="outline" onPress={() => void post('/api/open-logs').catch(() => {})}>
                      {t.openLogs}
                    </Button>
                  )}
                  <Button slot="close" variant="primary">
                    {t.close}
                  </Button>
                </AlertDialog.Footer>
              </>
            )}
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
