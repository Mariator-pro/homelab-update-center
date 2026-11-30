import { useEffect, useState } from 'react';
import { applyTheme, toTheme } from './appearance.ts';
import { LANGUAGES, TEXTS, type Lang } from './texts.ts';
import { PrefsContext, pagePrefs, savePrefs, type Theme } from './usePrefs.ts';

const isLang = (v: unknown): v is Lang => LANGUAGES.some((l) => l.id === v);

// Language and theme for the whole page; English until a language is chosen.
export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [initial] = useState(pagePrefs);
  const [lang, setLang] = useState<Lang>(() => (isLang(initial.lang) ? initial.lang : 'en'));
  const [theme, setTheme] = useState<Theme>(() => toTheme(initial.theme));
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => applyTheme(theme), [theme]);
  const chooseLang = (l: Lang) => {
    setLang(l);
    savePrefs({ lang: l });
  };
  const chooseTheme = (t: Theme) => {
    setTheme(t);
    savePrefs({ theme: t });
  };
  return <PrefsContext value={{ t: TEXTS[lang], lang, setLang: chooseLang, theme, setTheme: chooseTheme }}>{children}</PrefsContext>;
}
