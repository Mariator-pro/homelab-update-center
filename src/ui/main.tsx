import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App.tsx';
import { applyTheme, toTheme } from './appearance.ts';
import { intro } from './intro.ts';
import { playIntro } from './introPlayer.ts';
import { PrefsProvider } from './prefs.tsx';
import { pagePrefs } from './usePrefs.ts';

// before the first render, so the page does not flash in the other theme; following the Mac is left to PrefsProvider
applyTheme(toTheme(pagePrefs().theme))();

// at once, as the start animation ends on the logo in the sidebar
flushSync(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PrefsProvider>
        <App />
      </PrefsProvider>
    </StrictMode>,
  ),
);
playIntro(intro);
