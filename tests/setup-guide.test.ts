// "Guide" in the assistant links to one section of docs/setup-guide.md per step: every anchor must exist there.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setupGuide } from '../src/ui/repo.ts';
import { TEXTS } from '../src/ui/texts.ts';

// GitHub's anchor of a heading: lowercase, without punctuation, spaces as hyphens
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .replace(/ /g, '-');

const anchors = readFileSync(new URL('../docs/setup-guide.md', import.meta.url), 'utf8')
  .split('\n')
  .filter((l) => l.startsWith('## '))
  .map((l) => anchor(l.slice(3)));

describe('setup guide', () => {
  it('has a section for every step of the assistant', () => {
    TEXTS.en.setup.steps.forEach((_, step) => {
      const url = setupGuide(step);
      expect(url).toMatch(/\/docs\/setup-guide\.md#.+/);
      expect(anchors).toContain(url.split('#')[1]);
    });
  });
});
