import { createContext, use } from 'react';
import { PREFS_META, type PrefsView } from '../server/api.ts';
import { post } from './api.ts';
import type { Theme } from './appearance.ts';
import type { Lang, Texts } from './texts.ts';

export type { Theme };

interface Prefs {
  t: Texts;
  lang: Lang;
  setLang: (l: Lang) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}

export const PrefsContext = createContext<Prefs | null>(null);

// Texts, language and theme of the page (prefs.tsx).
export function usePrefs(): Prefs {
  const p = use(PrefsContext);
  if (!p) throw new Error('PrefsProvider missing');
  return p;
}

// The choices the server keeps and puts into the page. The port changes with every start, and the browser keeps what
// a page stores per port, so its own storage would forget them.
export function pagePrefs(): PrefsView {
  try {
    return JSON.parse(document.querySelector<HTMLMetaElement>(`meta[name="${PREFS_META}"]`)?.content ?? '{}') as PrefsView;
  } catch {
    return {};
  }
}

// Kept for the next start; if that fails, the choice holds until the page is loaded again.
export const savePrefs = (prefs: PrefsView) => void post('/api/prefs', prefs).catch(() => {});
