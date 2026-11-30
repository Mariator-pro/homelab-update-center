import { Accordion, Button, Card, Modal } from '@heroui/react';
import { useEffect, useState } from 'react';
import type { LicensesView, StateView } from '../../server/api.ts';
import { ApiError, get, post } from '../api.ts';
import { FolderIcon } from '../components/icons.tsx';
import { LanguageCard } from '../components/LanguageCard.tsx';
import { isRule, parseLicenses, type LicenseList } from '../licenseText.ts';
import { usePrefs } from '../usePrefs.ts';

const REPO = 'https://github.com/Mariator-pro/homelab-update-center';
const linkClass = 'text-sm font-medium text-accent no-underline hover:underline';

export function SettingsPage({ state, onSetup }: { state: StateView; onSetup: () => void }) {
  const { t } = usePrefs();
  const [licenses, setLicenses] = useState(false);
  return (
    // the cards hold short texts and single buttons, so they stay as narrow as a form
    <div className="flex flex-col gap-6 [&>*:not(:first-child)]:max-w-3xl">
      <h1 className="text-2xl font-semibold">{t.settings}</h1>

      <Card>
        <Card.Header>
          <Card.Title>{t.logs}</Card.Title>
          <Card.Description>
            {t.logsText}
            <br />
            <span className="font-mono text-xs break-all">{state.logs}</span>
          </Card.Description>
        </Card.Header>
        <Card.Footer>
          <Button variant="outline" onPress={() => void post('/api/open-logs').catch(() => {})}>
            <FolderIcon size={16} />
            {t.openLogs}
          </Button>
        </Card.Footer>
      </Card>

      <Card>
        <Card.Header>
          <Card.Title>{t.setup.manage}</Card.Title>
          <Card.Description>
            {t.setup.manageText}
            <br />
            <span className="font-mono text-xs break-all">{state.config.file}</span>
          </Card.Description>
        </Card.Header>
        <Card.Footer>
          <Button variant="outline" onPress={onSetup}>
            {t.setup.manage}
          </Button>
        </Card.Footer>
      </Card>

      <LanguageCard />

      <Card>
        <Card.Header>
          <Card.Title>{t.about}</Card.Title>
          <Card.Description>
            Homelab Update Center · {t.appVersion(__APP_VERSION__)}
            <br />
            {t.license} {t.thirdParty}
          </Card.Description>
        </Card.Header>
        <Card.Footer className="flex flex-wrap items-center gap-4">
          <Button variant="outline" onPress={() => setLicenses(true)}>
            {t.showLicenses}
          </Button>
          <a href={`${REPO}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className={linkClass}>
            {t.mitLicense}
          </a>
          <a href={REPO} target="_blank" rel="noreferrer" className={linkClass}>
            {t.sourceCode}
          </a>
        </Card.Footer>
        {licenses && <LicensesDialog onClose={() => setLicenses(false)} />}
      </Card>
    </div>
  );
}

function LicensesDialog({ onClose }: { onClose: () => void }) {
  const { t } = usePrefs();
  const [list, setList] = useState<LicenseList>();
  // kept as which text, so it follows a change of language
  const [error, setError] = useState<'licensesMissing' | 'appUnreachable'>();
  useEffect(() => {
    get<LicensesView>('/api/licenses').then(
      (v) => setList(parseLicenses(v.text)),
      (e: unknown) => setError(e instanceof ApiError && e.code === 'licensesMissing' ? 'licensesMissing' : 'appUnreachable'),
    );
  }, []);
  return (
    <Modal.Backdrop isOpen onOpenChange={(o) => !o && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>{t.licensesTitle}</Modal.Heading>
            {list && <p className="m-0 text-sm leading-relaxed text-muted">{t.licensesIntro(list.packages.length)}</p>}
          </Modal.Header>
          <Modal.Body>
            {list ? (
              <Accordion>
                {list.packages.map((pkg) => (
                  <Accordion.Item key={pkg.id} id={pkg.id}>
                    <Accordion.Heading>
                      <Accordion.Trigger className="gap-3">
                        <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{pkg.id}</span>
                        <span className="shrink-0 text-xs text-muted">{pkg.license}</span>
                        <Accordion.Indicator />
                      </Accordion.Trigger>
                    </Accordion.Heading>
                    <Accordion.Panel>
                      <Accordion.Body className="flex flex-col gap-3 text-sm leading-relaxed">
                        {pkg.source && (
                          <a href={pkg.source} target="_blank" rel="noreferrer" className={`${linkClass} break-all`}>
                            {pkg.source}
                          </a>
                        )}
                        {pkg.paragraphs.map((para, i) =>
                          isRule(para) ? (
                            <hr key={i} className="m-0 w-full border-separator" />
                          ) : (
                            <p key={i} className="m-0 break-words">
                              {para.map((line, j) => (
                                <span key={j} className="block">
                                  {line}
                                </span>
                              ))}
                            </p>
                          ),
                        )}
                      </Accordion.Body>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            ) : (
              <p className="m-0 text-sm text-muted">{error ? t[error] : t.licensesLoading}</p>
            )}
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
