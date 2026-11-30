import { useCallback, useRef, useState } from 'react';
import { useCollapseShortcut } from './sidebarLayout.ts';
import { pagePrefs, savePrefs } from './usePrefs.ts';

// Whether the sidebar shows only its icons. Cmd+B (Ctrl+B on Windows and Linux) switches too; the server keeps the
// choice for the next start.
export function useSidebarCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => pagePrefs().sidebarCollapsed === true);
  const current = useRef(collapsed);
  const toggle = useCallback(() => {
    current.current = !current.current;
    setCollapsed(current.current);
    savePrefs({ sidebarCollapsed: current.current });
  }, []);

  useCollapseShortcut(toggle);

  return [collapsed, toggle];
}
