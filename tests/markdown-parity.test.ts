import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../src/i18n/types';

/**
 * Section parity between the English and Spanish markdown.
 *
 * REDESIGN_DECISIONS finding #9: three of four ES case studies were missing
 * their closing section. Markdown is untyped, so the dictionary parity in
 * `tests/i18n.test.ts` cannot see it. This suite compares, for every project
 * and every article, the sequence of heading levels (`##`, `###`, …) of each
 * locale against the first one.
 *
 * Only levels are compared, not the text: `Key Learnings` and `Conclusiones`
 * are supposed to differ. Levels are enough to catch a deleted, added or
 * demoted section, which is the failure mode.
 *
 * Which entries and which locales exist is not restated here. Entries are the
 * directories on disk (the loaders in `src/content.config.ts` glob
 * one `<slug>/{en,es}.md` pair per directory, over the same two bases) and
 * locales come from `LOCALES`.
 */

const COLLECTION_DIRS = {
  projects: fileURLToPath(new URL('../src/content/projects', import.meta.url)),
  writing: fileURLToPath(new URL('../src/content/writing', import.meta.url)),
} as const;

/** The heading level of every ATX heading in a markdown body, in order. */
function headingLevels(markdown: string): number[] {
  const body = markdown.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const levels: number[] = [];
  let fence: string | undefined;
  for (const line of body.split('\n')) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] as string;
      if (fence === undefined) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    const heading = /^ {0,3}(#{1,6})(?:\s|$)/.exec(line);
    if (heading) levels.push((heading[1] as string).length);
  }
  return levels;
}

function entrySlugs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

describe('headingLevels', () => {
  it('reads levels in order and ignores frontmatter', () => {
    expect(headingLevels("---\ntitle: '# not a heading'\n---\n\n## A\n\ntext\n\n### B\n\n## C\n")).toEqual([2, 3, 2]);
  });

  it('ignores # lines inside fenced code and anything that is not a heading', () => {
    const md = '## A\n\n```sh\n# comment\n## also a comment\n```\n\n#hashtag\n\n## B\n';
    expect(headingLevels(md)).toEqual([2, 2]);
  });

  it('is not fooled by a shorter fence closing a longer one', () => {
    expect(headingLevels('````\n```\n# x\n````\n## A\n')).toEqual([2]);
  });
});

describe.each(Object.entries(COLLECTION_DIRS))('%s markdown section parity', (_name, dir) => {
  const slugs = entrySlugs(dir);

  it('has entries to compare', () => {
    expect(slugs.length).toBeGreaterThan(0);
  });

  it.each(slugs)('%s has the same heading levels in every locale', (slug) => {
    const [reference, ...others] = LOCALES;
    const read = (locale: string) => {
      const file = path.join(dir, slug, `${locale}.md`);
      expect(existsSync(file), `${slug}/${locale}.md is missing`).toBe(true);
      return headingLevels(readFileSync(file, 'utf8'));
    };
    const expected = read(reference);
    for (const locale of others) {
      expect(read(locale), `${slug}: ${locale}.md headings differ from ${reference}.md`).toEqual(expected);
    }
  });
});
