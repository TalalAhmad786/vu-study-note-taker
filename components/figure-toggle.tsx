'use client';

import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'vu-read-figures';

// Whether uploads also have their diagrams and images read by Claude (a few cents a file).
// On by default; the choice is remembered per browser.
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const read = () => { try { return localStorage.getItem(STORAGE_KEY) !== 'off'; } catch { return true; } };

export function useReadFigures() {
  // The server renders it on; the browser then shows the saved choice.
  const on = useSyncExternalStore(subscribe, read, () => true);
  const set = (v: boolean) => {
    try { localStorage.setItem(STORAGE_KEY, v ? 'on' : 'off'); } catch { /* preference is best-effort */ }
    listeners.forEach(fn => fn());
  };
  return { on, set };
}

export function FigureToggle({ on, set, disabled }: ReturnType<typeof useReadFigures> & { disabled?: boolean }) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-foreground" title="Claude looks at every slide or page and adds each diagram and image to the text: a description and a redrawn diagram, so your notes include them.">
      <input type="checkbox" checked={on} disabled={disabled} onChange={e => set(e.target.checked)} />
      Read diagrams &amp; images
    </label>
  );
}
