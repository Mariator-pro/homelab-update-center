// The setup assistant (ADR 0024): app key, systems, setup and check per system, What's Up Docker,
// then systems.json. Nothing is saved before "Done"; root and sudo stay in the terminal (setup-system).
import {
  Accordion,
  Alert,
  Button,
  Card,
  Checkbox,
  Description,
  FieldError,
  Input,
  Label,
  ListBox,
  Select,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
} from '@heroui/react';
import { useCallback, useEffect, useState } from 'react';
import type { SetupCheck } from '../../core/parse.ts';
import type { Config, System, SystemType } from '../../core/systems.ts';
import type { SetupCheckView, SetupView, WudWatchersView } from '../../server/api.ts';
import { ApiError, get, post } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CheckIcon, CopyIcon, HelpIcon } from '../components/icons.tsx';
import { Stepper } from '../components/Stepper.tsx';
import { ToneChip } from '../components/StatusChip.tsx';
import { setupGuide } from '../repo.ts';
import type { Tone } from '../tone.ts';
import { useCopy } from '../useCopy.ts';
import { usePrefs } from '../usePrefs.ts';

interface Item extends System {
  folder: string; // compose folder for the command only, not in systems.json; empty: install takes the saved one
  check?: 'running' | SetupCheckView;
}

interface Form {
  index?: number; // the item being changed; none for a new one
  type: SystemType;
  name: string;
  short: string;
  host: string;
  user: string;
  folder: string;
  pve: string;
  vmid: string;
  rebootable: boolean;
}

const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const VMID = /^[1-9][0-9]{2,8}$/;
// as setup-system takes it: ~ only at the start, no spaces; empty means the folder of the last setup
const FOLDER = /^(~?[A-Za-z0-9._/-]+)?$/;
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const RESERVED = ['overview', 'settings', 'setup'];
// marked with * by HeroUI; the folder may stay empty (setup-system then takes the saved one)
const REQUIRED: (keyof Form)[] = ['name', 'host', 'user', 'vmid'];
const TYPES: SystemType[] = ['pve', 'pbs', 'docker'];
const RANK: Record<SetupCheck['status'], number> = { fail: 0, warn: 1, info: 2, ok: 3 };

const emptyForm = (type: SystemType = 'docker'): Form => ({
  type,
  name: '',
  short: '',
  host: '',
  user: '',
  folder: '~/docker',
  pve: '',
  vmid: '',
  rebootable: false,
});

// the id names the run logs (ADR 0010), so it comes from the name once and stays when the name changes
function newId(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28) || 'system';
  let id = RESERVED.includes(base) ? `${base}-1` : base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// what systems.json holds of an item
function toSystem(i: Item): System {
  const s: System = { id: i.id, name: i.name, type: i.type, host: i.host, user: i.user };
  if (i.short) s.short = i.short;
  if (i.pve && i.vmid) Object.assign(s, { pve: i.pve, vmid: i.vmid });
  if (i.watcher) s.watcher = i.watcher;
  if (i.type === 'docker' && i.rebootable) s.rebootable = true;
  return s;
}

// VMs on a pve that is gone (or no longer a pve) no longer run on a known pve
const detachFrom =
  (pve: string) =>
  (x: Item): Item =>
    x.pve === pve ? { ...x, pve: undefined, vmid: undefined } : x;

const failsOf = (v: SetupCheckView) => (v.checks ?? []).filter((c) => c.status === 'fail' && c.need === 'required').length;
const isReady = (c: Item['check']) => !!c && c !== 'running' && c.knownHost && !!c.checks && failsOf(c) === 0;

// the status of a point of the check list as a small round icon in its colour
const STATUS_ICON: Record<SetupCheck['status'], [string, React.ReactNode]> = {
  ok: ['bg-success-soft text-success', <path key="ok" d="M20 6 9 17l-5-5" />],
  fail: ['bg-danger-soft text-danger', <path key="fail" d="M18 6 6 18M6 6l12 12" />],
  warn: ['bg-warning-soft text-warning', <path key="warn" d="M12 7v6M12 17h.01" />],
  info: ['bg-default text-muted', <path key="info" d="M12 11v6M12 7h.01" />],
};

function StatusIcon({ status }: { status: SetupCheck['status'] }) {
  const [look, path] = STATUS_ICON[status];
  return (
    <span className={`grid size-6 shrink-0 place-items-center rounded-full ${look}`}>
      <svg
        width={13}
        height={13}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {path}
      </svg>
    </span>
  );
}

// one point of the check list: icon, name, what the system says, and for an open point how much it matters
function CheckRow({ check, children }: { check: SetupCheck; children?: React.ReactNode }) {
  const { t } = usePrefs();
  const T = t.setup;
  return (
    <li className="flex gap-3 px-3 py-2.5">
      <StatusIcon status={check.status} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-sm font-medium">{T.checks[check.id] ?? check.id}</span>
          {check.status !== 'ok' && <span className="text-xs text-muted">{T.need[check.need]}</span>}
        </div>
        <span className="text-xs break-words text-muted">{check.msg}</span>
        {children}
      </div>
    </li>
  );
}

function CommandLine({ text }: { text: string }) {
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

// configError: systems.json is there but can't be read; the assistant starts empty and asks before it replaces the file
export function SetupPage({ setupCommand, configFile, configError, onDone }: { setupCommand?: string; configFile: string; configError?: string; onDone: () => void }) {
  const { t } = usePrefs();
  const T = t.setup;
  const [view, setView] = useState<SetupView>();
  const [step, setStep] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [removed, setRemoved] = useState<Item[]>([]);
  const [original, setOriginal] = useState<Record<string, System>>({});
  const [touched, setTouched] = useState(false);
  const [form, setForm] = useState<Form>(emptyForm());
  const [nightFrom, setNightFrom] = useState('');
  const [nightTo, setNightTo] = useState('');
  const [wudUrl, setWudUrl] = useState('');
  const [wudUrlBefore, setWudUrlBefore] = useState('');
  const [wud, setWud] = useState<'running' | WudWatchersView>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const setup = setupCommand ?? 'setup-system';

  const load = () =>
    get<SetupView>('/api/setup').then((v) => {
      setView(v);
      return v;
    });
  // an existing systems.json opens at its systems, ready to change
  useEffect(() => {
    void load().then((v) => {
      const c = v.config;
      if (!c) return;
      setItems(c.systems.map((s) => ({ ...s, folder: '' })));
      setOriginal(Object.fromEntries(c.systems.map((s) => [s.id, s])));
      setNightFrom(c.pbsNight?.from ?? '');
      setNightTo(c.pbsNight?.to ?? '');
      setWudUrl(c.wud?.url ?? '');
      setWudUrlBefore(c.wud?.url ?? '');
      setStep(2);
    });
  }, []);

  // the check depends only on address, user and type: a saved system that keeps them needs no new one
  const unchanged = (i: Item) => {
    const o = original[i.id];
    return !!o && o.host === i.host && o.user === i.user && o.type === i.type;
  };
  const cmd = (i: Pick<Item, 'user' | 'host'>, rest: string) => `${setup} ${i.user}@${i.host} ${rest}`;
  const installCmd = (i: Item) => cmd(i, `install ${i.type}${i.type === 'docker' && i.folder ? ` ${i.folder}` : ''}`);

  // --- systems form ---
  const user = form.type === 'docker' ? form.user : 'root';
  const others = items.filter((_, n) => n !== form.index);
  const invalid: Partial<Record<keyof Form, string>> = {};
  if (!form.name.trim()) invalid.name = T.invalid.name;
  else if (others.some((i) => i.name.trim() === form.name.trim())) invalid.name = T.invalid.taken;
  if (!HOST.test(form.host)) invalid.host = T.invalid.host;
  if (!USER.test(user)) invalid.user = T.invalid.user;
  if (form.type !== 'pve' && form.pve && !VMID.test(form.vmid)) invalid.vmid = T.invalid.vmid;
  if (form.type === 'docker' && !FOLDER.test(form.folder.trim())) invalid.folder = T.invalid.folder;
  const pves = others.filter((i) => i.type === 'pve');

  // typed in but not added yet: "Continue" takes it over, so nothing typed gets lost
  const pending = form.index !== undefined || [form.name, form.short, form.host, form.user, form.vmid].some((v) => v.trim());
  const saveForm = () => {
    setTouched(true);
    if (Object.keys(invalid).length) return false;
    const before = form.index === undefined ? undefined : items[form.index];
    const item: Item = {
      id:
        before?.id ??
        newId(
          form.name,
          others.map((i) => i.id),
        ),
      name: form.name.trim(),
      type: form.type,
      host: form.host,
      user,
      folder: form.folder.trim(),
      ...(form.short.trim() && { short: form.short.trim() }),
      ...(form.type !== 'pve' && form.pve && { pve: form.pve, vmid: form.vmid }),
      ...(form.type === 'docker' && before?.watcher && { watcher: before.watcher }),
      ...(form.type === 'docker' && form.rebootable && { rebootable: true }),
    };
    const next = form.index === undefined ? [...items, item] : items.map((i, n) => (n === form.index ? item : i));
    setItems(before?.type === 'pve' && item.type !== 'pve' ? next.map(detachFrom(item.id)) : next);
    setForm(emptyForm(form.type));
    setTouched(false);
    return true;
  };
  const editItem = (n: number) => {
    const i = items[n]!;
    setForm({
      index: n,
      type: i.type,
      name: i.name,
      short: i.short ?? '',
      host: i.host,
      user: i.type === 'docker' ? i.user : '',
      folder: i.folder,
      pve: i.pve ?? '',
      vmid: i.vmid ?? '',
      rebootable: !!i.rebootable,
    });
    setTouched(false);
  };
  const removeItem = (n: number) => {
    const i = items[n]!;
    // a system that was set up keeps helper script and app key until setup-system uninstall
    if (original[i.id]) setRemoved([...removed, i]);
    // VMs on a removed pve no longer run on a known pve
    setItems(items.filter((_, k) => k !== n).map(detachFrom(i.id)));
    // the indexes move, so a form open for another system closes too
    if (form.index !== undefined) setForm(emptyForm(form.type));
  };

  const hasPbs = items.some((i) => i.type === 'pbs');
  const nightSet = hasPbs && !!(nightFrom || nightTo);
  const nightOk = !nightSet || (HHMM.test(nightFrom) && HHMM.test(nightTo) && nightFrom < nightTo);

  // --- check ---
  // only through setItems, so the function stays the same from render to render
  const runCheck = useCallback(async (i: Item) => {
    setItems((all) => all.map((x) => (x.id === i.id ? { ...x, check: 'running' } : x)));
    const res = await post<SetupCheckView>('/api/setup/check', { system: toSystem(i) }).catch((e: unknown): SetupCheckView => ({
      knownHost: true,
      problem: { kind: 'other', detail: e instanceof Error ? e.message : String(e) },
    }));
    setItems((all) => all.map((x) => (x.id === i.id ? { ...x, check: res } : x)));
  }, []);
  const needsCheck = (i: Item) => !unchanged(i);
  // on the step, every system without a result is checked, also unchanged ones, so the list always shows (read only);
  // a system marked „running“ at once is not checked twice
  useEffect(() => {
    if (step === 3) items.forEach((i) => i.check === undefined && void runCheck(i));
  }, [step, items, runCheck]);
  const readyCount = items.filter((i) => !needsCheck(i) || isReady(i.check)).length;

  // --- What's Up Docker ---
  const testWud = async () => {
    setWud('running');
    setWud(await post<WudWatchersView>('/api/setup/wud', { url: wudUrl }).catch((): WudWatchersView => ({ error: 'unreachable' })));
  };
  const watchers = wud && wud !== 'running' && 'watchers' in wud ? wud.watchers : undefined;
  const wudOk = !wudUrl || !!watchers || (wudUrl === wudUrlBefore && !!wudUrlBefore);

  // --- save ---
  const config = (): Config => {
    const c: Config = { systems: items.map((i) => toSystem(wudUrl ? i : { ...i, watcher: undefined })) };
    if (wudUrl) c.wud = { url: wudUrl };
    if (nightSet) c.pbsNight = { from: nightFrom, to: nightTo };
    return c;
  };
  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await post('/api/setup/save', { config: config() });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // removed systems that are not back under the same address
  const gone = removed.filter((r) => !items.some((i) => i.host === r.host && i.user === r.user));
  // what each step needs before the next one: "Continue" and the step track use the same
  const gates = [true, !!view?.keyExists, (items.length > 0 || pending) && nightOk, readyCount === items.length, wudOk, true];
  const canNext = gates[step];
  // forward past the systems takes over the form first; with an error in it, the step stays and shows it. A system
  // just taken over is not checked yet, so the step track stops at the check.
  const goTo = (n: number) => {
    if (step === 2 && n > 2 && pending) {
      if (!saveForm()) return;
      n = Math.min(n, 3);
    }
    setStep(n);
  };
  const field = (k: keyof Form, label: string, hint?: string, props: { placeholder?: string; inputMode?: 'numeric' } = {}) => (
    <TextField value={String(form[k] ?? '')} onChange={(v) => setForm({ ...form, [k]: v })} isRequired={REQUIRED.includes(k)} isInvalid={touched && !!invalid[k]}>
      <Label>{label}</Label>
      <Input variant="secondary" {...props} />
      {hint && <Description>{hint}</Description>}
      <FieldError>{invalid[k]}</FieldError>
    </TextField>
  );

  return (
    <div className="flex flex-1 flex-col gap-6 [&>*:not(footer)]:max-w-4xl">
      <header className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">{view?.config ? T.manage : T.title}</h1>
          {/* ghost: a small trigger; the guide opens at the section of the current step */}
          <Tooltip delay={300} closeDelay={0}>
            <Button variant="ghost" onPress={() => window.open(setupGuide(step), '_blank', 'noreferrer')}>
              <HelpIcon />
              {T.guide}
            </Button>
            <Tooltip.Content placement="bottom">{T.guideHint}</Tooltip.Content>
          </Tooltip>
        </div>
        <Stepper label={T.title} steps={T.steps} current={step} canGo={(n) => gates.slice(0, n).every(Boolean)} onStepChange={goTo} doneLabel={T.stepDone} />
      </header>

      {step === 0 && (
        <Card>
          <Card.Header>
            <Card.Title>{T.welcomeTitle}</Card.Title>
            <Card.Description>{T.welcomeText}</Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-3 text-sm">
            <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
              {T.needs.map(([title, text]) => (
                <li key={title} className="rounded-lg border border-default/60 px-3 py-2">
                  <b className="block">{title}</b>
                  <span className="text-muted">{text}</span>
                </li>
              ))}
            </ul>
            {view?.platform === 'mac' && <p className="m-0 text-muted">{T.localNetwork}</p>}
            {configError && (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{T.badFileTitle}</Alert.Title>
                  <Alert.Description>{T.badFileText(configError)}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Card.Content>
        </Card>
      )}

      {step === 1 && (
        <Card>
          <Card.Header>
            <Card.Title>{T.keyTitle}</Card.Title>
            <Card.Description>{T.keyText}</Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-3 text-sm">
            <div className="flex items-center gap-3">
              <ToneChip tone={view?.keyExists ? 'ok' : 'todo'}>{view?.keyExists ? T.keyFound : T.keyMissing}</ToneChip>
              <span className="font-mono text-xs break-all">{view?.keyFile}</span>
            </div>
            {view && !view.keyExists && (
              <>
                <p className="m-0">{T.keyMissingText}</p>
                <CommandLine text={view.keyCommands.join('\n')} />
              </>
            )}
          </Card.Content>
          {view && !view.keyExists && (
            <Card.Footer>
              <Button variant="outline" onPress={() => void load()}>
                {T.checkAgain}
              </Button>
            </Card.Footer>
          )}
        </Card>
      )}

      {step === 2 && (
        <>
          <Card>
            <Card.Header>
              <Card.Title>{T.systemsTitle}</Card.Title>
              <Card.Description>{T.systemsText}</Card.Description>
            </Card.Header>
            <Card.Content className="flex flex-col text-sm">
              {items.length === 0 && <p className="m-0 text-muted">{T.noSystems}</p>}
              {items.map((i, n) => (
                <div key={i.id} className="flex items-center gap-3 border-t border-default/60 py-2 first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <b className="block">
                      {i.name} <span className="font-normal text-muted">· {T.types[i.type]}</span>
                    </b>
                    <span className="font-mono text-xs text-muted">
                      {i.user}@{i.host}
                      {i.pve && ` · ${i.pve}/${i.vmid}`}
                    </span>
                  </div>
                  <Button size="sm" variant="ghost" onPress={() => editItem(n)}>
                    {T.edit}
                  </Button>
                  <Button size="sm" variant="danger-soft" onPress={() => removeItem(n)}>
                    {T.remove}
                  </Button>
                </div>
              ))}
            </Card.Content>
          </Card>

          <Card>
            <Card.Header>
              <Card.Title>{form.index === undefined ? T.addSystem : T.edit}</Card.Title>
            </Card.Header>
            <Card.Content className="grid gap-4 text-sm md:grid-cols-2">
              <div className="flex flex-col gap-1 md:col-span-2">
                <span className="font-medium">{T.type}</span>
                <ToggleButtonGroup
                  aria-label={T.type}
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([form.type])}
                  onSelectionChange={(keys) => {
                    const v = [...keys][0];
                    if (v) setForm({ ...form, type: String(v) as SystemType });
                  }}
                >
                  {TYPES.map((k) => (
                    <ToggleButton key={k} id={k}>
                      {T.types[k]}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </div>
              {field('name', T.name, T.nameHint)}
              {field('short', T.short, T.shortHint)}
              {field('host', T.host, T.hostHint, { placeholder: '192.168.1.50' })}
              {form.type === 'docker' ? (
                field('user', T.user, T.userHint)
              ) : (
                <TextField value="root" isDisabled>
                  <Label>{T.user}</Label>
                  <Input variant="secondary" />
                  <Description>{T.userRoot}</Description>
                </TextField>
              )}
              {form.type === 'docker' && field('folder', T.folder, T.folderHint, { placeholder: '~/docker' })}
              {form.type !== 'pve' && (
                <div className="flex flex-col gap-1">
                  <Select
                    variant="secondary"
                    selectedKey={form.pve || 'none'}
                    onSelectionChange={(k) => setForm({ ...form, pve: k === 'none' || k === null ? '' : String(k) })}
                  >
                    <Label>{T.runsOn}</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover className="field-list">
                      <ListBox>
                        {[{ id: 'none', name: T.runsOnNone }, ...pves].map((p) => (
                          <ListBox.Item key={p.id} id={p.id} textValue={p.name}>
                            {p.name}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                </div>
              )}
              {form.type !== 'pve' && form.pve && field('vmid', T.vmid, T.vmidHint, { inputMode: 'numeric', placeholder: '101' })}
              {form.type === 'docker' && (
                <Checkbox variant="secondary" isSelected={form.rebootable} onChange={(v) => setForm({ ...form, rebootable: v })} className="md:col-span-2">
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label>{T.rebootable}</Label>
                  </Checkbox.Content>
                  <Description>{T.rebootableHint}</Description>
                </Checkbox>
              )}
            </Card.Content>
            <Card.Footer className="flex gap-2">
              <Button variant="outline" onPress={saveForm}>
                {form.index === undefined ? T.addSystem : T.saveSystem}
              </Button>
              {form.index !== undefined && (
                <Button variant="tertiary" onPress={() => setForm(emptyForm(form.type))}>
                  {T.cancel}
                </Button>
              )}
            </Card.Footer>
          </Card>

          {hasPbs && (
            <Card>
              <Card.Header>
                <Card.Title>{T.night}</Card.Title>
                <Card.Description>{T.nightText}</Card.Description>
              </Card.Header>
              <Card.Content className="grid gap-4 text-sm md:grid-cols-2">
                <TextField value={nightFrom} onChange={setNightFrom} isInvalid={!nightOk}>
                  <Label>{T.nightFrom}</Label>
                  <Input variant="secondary" placeholder="03:30" />
                  <FieldError>{T.invalid.night}</FieldError>
                </TextField>
                <TextField value={nightTo} onChange={setNightTo} isInvalid={!nightOk}>
                  <Label>{T.nightTo}</Label>
                  <Input variant="secondary" placeholder="04:30" />
                </TextField>
              </Card.Content>
            </Card>
          )}
        </>
      )}

      {step === 3 && (
        <>
          <p className="m-0 text-sm text-muted">{T.checkText}</p>
          {items.map((i) => {
            const c = i.check;
            const res = c && c !== 'running' ? c : undefined;
            const oldHelper = !!res?.helperOutdated;
            // the helper script as one more point of the list; another one than the app's is a note, the system works
            const helper: SetupCheck | undefined = res?.checks
              ? { id: 'helper', status: oldHelper ? 'warn' : 'ok', need: 'recommended', fix: 'manual', msg: oldHelper ? T.helperOld : T.helperSame }
              : undefined;
            const list = [...(res?.checks ?? []), ...(helper ? [helper] : [])].sort((a, b) => RANK[a.status] - RANK[b.status]);
            const open = list.filter((x) => x.status !== 'ok');
            const met = list.filter((x) => x.status === 'ok');
            const fails = res ? failsOf(res) : 0;
            // an info point only tells something, it is no note and does not turn the chip yellow
            const warns = open.filter((x) => x.status !== 'info').length - fails;
            const chip: [Tone, string] =
              c === 'running'
                ? ['running', T.checking]
                : res?.checks
                  ? fails
                    ? ['error', T.openPoints(fails)]
                    : warns
                      ? ['todo', T.readyWarn(warns)]
                      : ['ok', T.ready]
                  : res
                    ? ['error', t.status.error]
                    : needsCheck(i)
                      ? ['none', T.notChecked]
                      : ['ok', T.unchanged];
            return (
              <Card key={i.id}>
                <Card.Header className="flex flex-row items-start justify-between gap-3">
                  <div className="flex flex-col">
                    <Card.Title>{i.name}</Card.Title>
                    <Card.Description className="font-mono text-xs">
                      {T.types[i.type]} · {i.user}@{i.host}
                    </Card.Description>
                  </div>
                  <ToneChip tone={chip[0]}>{chip[1]}</ToneChip>
                </Card.Header>
                <Card.Content className="flex flex-col gap-3 text-sm">
                  <div className="flex flex-col gap-1">
                    <span className="text-muted">{T.command}</span>
                    <CommandLine text={installCmd(i)} />
                  </div>
                  {res && !res.knownHost && <p className="m-0 text-warning">{T.unknownHost}</p>}
                  {res?.problem && (
                    <p className="m-0 text-danger">
                      {/* an older helper script refuses the unknown einrichtung-pruefen (exit code 2) */}
                      {res.problem.kind === 'refused' ? T.oldHelper : (t.problem[res.problem.kind] ?? t.problem.other)}
                      {res.problem.kind === 'unreachable' && view?.platform === 'mac' && ` ${T.unreachableMac}`}
                    </p>
                  )}
                  {open.length > 0 && (
                    <ul className="m-0 list-none divide-y divide-separator rounded-xl border border-separator p-0">
                      {open.map((x) => (
                        <CheckRow key={x.id} check={x}>
                          {x.fix === 'auto' && (
                            <div className="mt-2 flex flex-col gap-1">
                              <span className="text-xs">{T.fixCommand}</span>
                              <CommandLine text={cmd(i, `fix ${x.id}`)} />
                            </div>
                          )}
                        </CheckRow>
                      ))}
                    </ul>
                  )}
                  {met.length > 0 && (
                    <Accordion className="rounded-xl border border-separator">
                      <Accordion.Item id="met">
                        <Accordion.Heading>
                          <Accordion.Trigger className="gap-3 px-3">
                            <StatusIcon status="ok" />
                            <span className="min-w-0 flex-1 text-left text-sm font-medium">{T.done(met.length)}</span>
                            <Accordion.Indicator />
                          </Accordion.Trigger>
                        </Accordion.Heading>
                        <Accordion.Panel>
                          <ul className="m-0 list-none divide-y divide-separator border-t border-separator p-0">
                            {met.map((x) => (
                              <CheckRow key={x.id} check={x} />
                            ))}
                          </ul>
                        </Accordion.Panel>
                      </Accordion.Item>
                    </Accordion>
                  )}
                  {i.type === 'docker' && <p className="m-0 text-muted">{T.prune}</p>}
                </Card.Content>
                <Card.Footer>
                  <Button variant="outline" isDisabled={c === 'running'} onPress={() => void runCheck(i)}>
                    {res ? T.checkAgain : T.check}
                  </Button>
                </Card.Footer>
              </Card>
            );
          })}
        </>
      )}

      {step === 4 && (
        <Card>
          <Card.Header>
            <Card.Title>{T.wudTitle}</Card.Title>
            <Card.Description>{T.wudText}</Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4 text-sm">
            <TextField
              value={wudUrl}
              onChange={(v) => {
                setWudUrl(v.trim());
                setWud(undefined);
              }}
            >
              <Label>{T.wudUrl}</Label>
              <Input variant="secondary" placeholder="https://wud.example.org" />
            </TextField>
            <div className="flex flex-col gap-1">
              <span>{T.wudToken}</span>
              {view && <CommandLine text={view.tokenCommand} />}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" isDisabled={!wudUrl || wud === 'running'} onPress={() => void testWud()}>
                {T.wudTest}
              </Button>
              {wud === 'running' && <ToneChip tone="running">{T.checking}</ToneChip>}
              {watchers && <ToneChip tone="ok">{T.wudOk(watchers.length)}</ToneChip>}
              {wud && wud !== 'running' && 'error' in wud && <span className="text-danger">{T.wudErrors[wud.error]}</span>}
            </div>
            {watchers &&
              items
                .filter((i) => i.type === 'docker')
                .map((i) => (
                  <Select
                    key={i.id}
                    variant="secondary"
                    className="max-w-md"
                    selectedKey={i.watcher ?? 'none'}
                    onSelectionChange={(k) =>
                      setItems(items.map((x) => (x.id === i.id ? { ...x, watcher: k === 'none' || k === null ? undefined : String(k) } : x)))
                    }
                  >
                    <Label>
                      {T.watcher}: {i.name}
                    </Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover className="field-list">
                      <ListBox>
                        {['none', ...watchers].map((w) => (
                          <ListBox.Item key={w} id={w} textValue={w === 'none' ? T.watcherNone : w}>
                            {w === 'none' ? T.watcherNone : w}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                ))}
          </Card.Content>
        </Card>
      )}

      {step === 5 && (
        <Card>
          <Card.Header>
            <Card.Title>{T.doneTitle}</Card.Title>
            <Card.Description>{T.doneText}</Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4 text-sm">
            <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted">{T.systemsTitle}</dt>
              <dd className="m-0">{items.map((i) => i.name).join(', ')}</dd>
              <dt className="text-muted">{T.wudTitle}</dt>
              <dd className="m-0">{wudUrl || T.wudNone}</dd>
              {nightSet && (
                <>
                  <dt className="text-muted">{T.night}</dt>
                  <dd className="m-0">
                    {nightFrom} – {nightTo}
                  </dd>
                </>
              )}
              <dt className="text-muted">{T.savedIn}</dt>
              <dd className="m-0 font-mono text-xs break-all">{configFile}</dd>
              {(view?.config || configError) && (
                <>
                  <dt />
                  <dd className="m-0 text-muted">{T.backupNote}</dd>
                </>
              )}
            </dl>
            {gone.length > 0 && (
              <div className="flex flex-col gap-1">
                <b>{T.removedTitle}</b>
                <span className="text-muted">{T.removedText}</span>
                <CommandLine text={gone.map((i) => cmd(i, `uninstall ${i.type}`)).join('\n')} />
              </div>
            )}
            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{error}</Alert.Title>
                </Alert.Content>
              </Alert>
            )}
          </Card.Content>
        </Card>
      )}

      {/* at the bottom of the window, like the action bar of a dialog: pushed down when the step is short, sticky when it is long */}
      <footer className="page-bar sticky bottom-0 z-10 -mb-7 border-t border-separator bg-background/90 py-4 backdrop-blur">
        <div className="flex max-w-4xl flex-wrap items-center gap-2">
          {step > 0 && (
            <Button variant="outline" onPress={() => setStep(step - 1)}>
              {T.back}
            </Button>
          )}
          <span className="flex-1" />
          {step === 3 && <span className="text-sm text-muted">{T.readyCount(readyCount, items.length)}</span>}
          {step === 3 && (
            <Button
              variant="outline"
              isDisabled={items.every((i) => i.check === 'running')}
              // every system, also unchanged ones: "Check all" that skips some looks broken
              onPress={() => items.forEach((i) => i.check !== 'running' && void runCheck(i))}
            >
              {T.checkAll}
            </Button>
          )}
          {step === 4 && (
            <Button
              variant="tertiary"
              onPress={() => {
                setWudUrl('');
                setStep(5);
              }}
            >
              {T.skip}
            </Button>
          )}
          {step < 5 ? (
            <Button isDisabled={!canNext} onPress={() => goTo(step + 1)}>
              {step === 0 ? T.getStarted : T.next}
            </Button>
          ) : (
            <Button isDisabled={saving} onPress={() => (configError ? setConfirmReplace(true) : void save())}>
              {saving ? T.saving : T.save}
            </Button>
          )}
        </div>
      </footer>
      <ConfirmDialog
        open={confirmReplace}
        title={T.replaceTitle}
        text={T.replaceText}
        confirm={T.replace}
        onConfirm={() => void save()}
        onClose={() => setConfirmReplace(false)}
      />
    </div>
  );
}
