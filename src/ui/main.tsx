import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App.tsx';
import { applyTheme, toTheme } from './appearance.ts';
import { PrefsProvider } from './prefs.tsx';
import { pagePrefs } from './usePrefs.ts';

// before the first render, so the page does not flash in the other theme; following the Mac is left to PrefsProvider
applyTheme(toTheme(pagePrefs().theme))();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsProvider>
      <App />
    </PrefsProvider>
  </StrictMode>,
);
