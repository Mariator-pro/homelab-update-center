import { describe, expect, it } from 'vitest';
import { LANGUAGES, TEXTS } from '../src/ui/texts.ts';

// Calls every text with sample values, so each language's shape can be compared with English; a text that needs
// other arguments (a list) counts as a function.
function sample(v: unknown): unknown {
  if (typeof v === 'function') {
    try {
      return typeof v(1, 1, 1, 'x');
    } catch {
      return 'function';
    }
  }
  if (Array.isArray(v)) return v.map(sample);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sample(x)]));
  return typeof v;
}

describe('interface texts', () => {
  it('has one text set per menu entry', () => {
    expect(Object.keys(TEXTS).sort()).toEqual(LANGUAGES.map((l) => l.id).sort());
  });

  it.each(LANGUAGES.map((l) => l.id))('%s has every text of English, with the same number of steps', (id) => {
    expect(sample(TEXTS[id])).toEqual(sample(TEXTS.en));
  });
});
