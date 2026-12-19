// What Lynis found on a system (spec/capabilities/security-check.md): the sections lynis and lynis-befunde of the
// helper script, and the findings that never fit a kind of system, which the app leaves out.
import type { SystemType } from './systems.ts';

export interface LynisFinding {
  id: string; // e.g. SSH-7408
  text: string;
  detail: string; // empty when Lynis gives none
  solution: string;
}

// one sysctl value of KRNL-6000 that differs from the scan profile
export interface LynisSysctl {
  key: string;
  text: string;
  value: string;
  expected: string;
}

export interface LynisReport {
  end: string; // ISO time the last run ended
  index?: number; // hardening index, 0 to 100
  tests?: number;
  version?: string;
  warnings: LynisFinding[];
  suggestions: LynisFinding[];
  sysctl: LynisSysctl[];
}

export interface LynisState {
  installed: boolean;
  running: boolean; // lynis.service runs right now (timer or „Sicherheit prüfen“)
  next?: string; // ISO time of the next run of lynis.timer
  report?: LynisReport;
}

// "-" stands for nothing; "text:reboot" for a plain text
const field = (s = '') => (s === '-' ? '' : s.replace(/^text:/, ''));

// "warning[]=NETW-3015|Found promiscuous interface|tap100i0|text:Determine …|"
function finding(value: string): LynisFinding {
  const [id = '', text = '', detail, solution] = value.split('|');
  return { id, text, detail: field(detail), solution: field(solution) };
}

// "details[]=KRNL-6000|sysctl|desc:Restrict access to kernel symbols;field:kernel.kptr_restrict;prefval:2;value:0;|"
function sysctl(value: string): LynisSysctl | undefined {
  const parts = Object.fromEntries(
    (value.split('|')[2] ?? '')
      .split(';')
      .filter((p) => p.includes(':'))
      .map((p) => [p.slice(0, p.indexOf(':')), p.slice(p.indexOf(':') + 1)]),
  );
  return parts.field ? { key: parts.field, text: parts.desc ?? '', value: parts.value ?? '', expected: parts.prefval ?? '' } : undefined;
}

// values: the key=value lines of the section lynis; lines: the section lynis-befunde. Undefined for an older helper
// script without the section.
export function parseLynis(values?: Record<string, string>, lines: string[] = []): LynisState | undefined {
  if (!values?.installiert) return undefined;
  const of = (prefix: string) => lines.filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
  const num = (s?: string) => (s && /^\d+$/.test(s) ? Number(s) : undefined);
  const index = num(values.hardening_index);
  const tests = num(values.lynis_tests_done);
  return {
    installed: values.installiert === 'ja',
    running: values.laeuft === 'ja',
    ...(values.naechster && { next: values.naechster }),
    ...(values.ende && {
      report: {
        end: values.ende,
        ...(index !== undefined && { index }),
        ...(tests !== undefined && { tests }),
        ...(values.lynis_version && { version: values.lynis_version }),
        warnings: of('warning[]=').map(finding),
        suggestions: of('suggestion[]=').map(finding),
        sysctl: of('details[]=').flatMap((v) => (v.startsWith('KRNL-6000|') ? [sysctl(v)].filter((x) => x !== undefined) : [])),
      },
    }),
  };
}

// Why a finding never fits a kind of system; the page shows the text for the reason (texts.ts, lynisHidden).
export type HiddenReason = 'bridge' | 'pveFirewall' | 'dockerFirewall' | 'proxmoxKernel' | 'lynisVersion' | 'forwarding';

// Only what can never fit a kind of system, whoever uses the app; everything else stays, also what one may not want
// to change (decided 2026-12-18).
const HIDDEN: Record<SystemType, Record<string, HiddenReason>> = {
  pve: { 'NETW-3015': 'bridge', 'FIRE-4513': 'pveFirewall', 'KRNL-5788': 'proxmoxKernel', LYNIS: 'lynisVersion' },
  pbs: { 'KRNL-5788': 'proxmoxKernel', LYNIS: 'lynisVersion' },
  docker: { 'FIRE-4513': 'dockerFirewall', LYNIS: 'lynisVersion' },
};
// sysctl values the system needs: the bridge of the VMs and Docker forward packets
const HIDDEN_SYSCTL: Record<SystemType, string[]> = { pve: ['net.ipv4.conf.all.forwarding'], pbs: [], docker: ['net.ipv4.conf.all.forwarding'] };

// What the user accepted marks one finding, or one value of KRNL-6000; the text is part of it, since a test may
// report several findings without a detail (AUTH-9286: minimum and maximum password age). A changed detail (an
// SSH option set to another value) is a new finding.
export const findingKey = (f: LynisFinding) => [f.id, f.text, f.detail].join('|');
export const sysctlKey = (s: LynisSysctl) => `KRNL-6000|${s.key}`;
// a key as the page may send it: a test ID, then text
export const isFindingKey = (key: unknown): key is string => typeof key === 'string' && key.length <= 500 && /^[A-Z0-9]+(-[0-9]+)?\|[^\n\r]*$/.test(key);

export interface AcceptedFinding {
  key: string;
  id: string;
  text: string; // the finding, or for KRNL-6000 the sysctl key
  detail: string;
  at: string; // when it was accepted
}

export interface ShownFindings {
  warnings: LynisFinding[];
  suggestions: LynisFinding[];
  sysctl: LynisSysctl[]; // the values of KRNL-6000 that stay
  hidden: { id: string; reason: HiddenReason; count: number }[];
  accepted: AcceptedFinding[]; // accepted by the user and still found by Lynis
}

// The findings the page shows, without those that never fit this kind of system and those the user accepted
// (accepted: key and time). KRNL-6000 stays only while one of its values does.
export function shownFindings(type: SystemType, report: LynisReport, accepted: Record<string, string> = {}): ShownFindings {
  const rules = HIDDEN[type];
  const hidden = new Map<string, { id: string; reason: HiddenReason; count: number }>();
  const note = (id: string, reason: HiddenReason) => {
    const h = hidden.get(id) ?? { id, reason, count: 0 };
    h.count++;
    hidden.set(id, h);
  };
  const taken: AcceptedFinding[] = [];
  const keep = (f: LynisFinding) => {
    const reason = rules[f.id];
    if (reason) note(f.id, reason);
    else if (accepted[findingKey(f)] && f.id !== 'KRNL-6000') taken.push({ key: findingKey(f), id: f.id, text: f.text, detail: f.detail, at: accepted[findingKey(f)] });
    else return true;
    return false;
  };
  const sysctl = report.sysctl.filter((s) => {
    const drop = HIDDEN_SYSCTL[type].includes(s.key);
    if (drop) note(s.key, 'forwarding');
    else if (accepted[sysctlKey(s)]) taken.push({ key: sysctlKey(s), id: 'KRNL-6000', text: s.key, detail: '', at: accepted[sysctlKey(s)] });
    else return true;
    return false;
  });
  return {
    warnings: report.warnings.filter(keep),
    suggestions: report.suggestions.filter(keep).filter((f) => f.id !== 'KRNL-6000' || sysctl.length > 0),
    sysctl,
    hidden: [...hidden.values()],
    accepted: taken,
  };
}

// the page of Lynis that explains a test
export const lynisLink = (id: string) => `https://cisofy.com/lynis/controls/${encodeURIComponent(id)}/`;
