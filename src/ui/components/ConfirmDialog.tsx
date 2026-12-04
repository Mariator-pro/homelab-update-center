import { AlertDialog, Button } from '@heroui/react';
import { usePrefs } from '../usePrefs.ts';

// Question before an action with consequences (Ausführen, Neu starten, Alte Kernel entfernen); the confirm button names the action
// and stays primary, as nothing is lost (Button-Stufen in CLAUDE.md).
// children: more below the text, e.g. a link
export function ConfirmDialog(o: { open: boolean; title: string; text?: string; children?: React.ReactNode; confirm: string; onConfirm: () => void; onClose: () => void }) {
  const { t } = usePrefs();
  return (
    <AlertDialog>
      <AlertDialog.Backdrop isOpen={o.open} onOpenChange={(open) => !open && o.onClose()}>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[520px]">
            <AlertDialog.Header>
              <AlertDialog.Icon status="warning" />
              <AlertDialog.Heading>{o.title}</AlertDialog.Heading>
            </AlertDialog.Header>
            {(o.text || o.children) && (
              <AlertDialog.Body className="flex flex-col gap-2 text-sm">
                {o.text && <p>{o.text}</p>}
                {o.children}
              </AlertDialog.Body>
            )}
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t.cancel}
              </Button>
              <Button slot="close" variant="primary" onPress={o.onConfirm}>
                {o.confirm}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
