import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EVIDENCE_PATH_SLUGS } from '../src/config/evidence-path';
import { LOCALES, useTranslations } from '../src/i18n';
import { evidencePath } from '../src/lib/projects/evidence-path';
import type { ProjectSource } from '../src/lib/projects/types';
import type { WritingSource } from '../src/lib/writing/types';

function project(slug: string, status: 'published' | 'wip' | 'draft', github?: string): ProjectSource {
  return {
    meta: {
      slug,
      status,
      featured: false,
      domains: ['ai'],
      stack: ['x'],
      order: 1,
      ...(github ? { links: { github } } : {}),
    },
    locales: {
      en: { title: `${slug} EN`, summary: 'An English summary.' },
      es: { title: `${slug} ES`, summary: 'Un resumen en español.' },
    },
  };
}

function article(slug: string, status: 'published' | 'draft', relatedProjects: string[]): WritingSource {
  return {
    meta: { slug, status, date: '2025-01', kind: 'study', domains: ['ai'], relatedProjects },
    locales: {
      en: { title: `${slug} EN`, summary: 'An English summary.' },
      es: { title: `${slug} ES`, summary: 'Un resumen en español.' },
    },
  };
}

describe('evidencePath', () => {
  it('keeps the order of the selection, not the order of the collection', () => {
    const sources = [project('b', 'published'), project('a', 'published')];
    const slugs = evidencePath(sources, [], ['a', 'b'], 'en').map((item) => item.project.meta.slug);
    expect(slugs).toEqual(['a', 'b']);
  });

  it('never surfaces a draft project, and skips unknown slugs', () => {
    const sources = [project('a', 'draft'), project('b', 'published')];
    const slugs = evidencePath(sources, [], ['a', 'missing', 'b'], 'en').map((item) => item.project.meta.slug);
    expect(slugs).toEqual(['b']);
  });

  it('resolves titles in the requested locale', () => {
    const [item] = evidencePath([project('a', 'published')], [], ['a'], 'es');
    expect(item?.project.title).toBe('a ES');
  });

  it('links a related published article and ignores a draft one', () => {
    const sources = [project('a', 'published')];
    const draftOnly = evidencePath(sources, [article('d', 'draft', ['a'])], ['a'], 'en');
    expect(draftOnly[0]?.article).toBeUndefined();

    const both = evidencePath(sources, [article('d', 'draft', ['a']), article('p', 'published', ['a'])], ['a'], 'en');
    expect(both[0]?.article?.meta.slug).toBe('p');
  });

  it('does not attach an article that relates to a different project', () => {
    const [item] = evidencePath([project('a', 'published')], [article('p', 'published', ['other'])], ['a'], 'en');
    expect(item?.article).toBeUndefined();
  });
});

describe('evidence path dictionaries', () => {
  it.each(LOCALES)('%s has a reason for every selected project', (locale) => {
    const { reasons } = useTranslations(locale).projects.path;
    for (const slug of EVIDENCE_PATH_SLUGS) {
      expect(reasons[slug].length, slug).toBeGreaterThan(20);
    }
  });
});

/**
 * The assembled homepage, read from the `dist/` that `tests/global-setup.ts`
 * builds. Every link in the path must land on a page that was emitted, and the
 * block must be the same set of destinations in both languages.
 */
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const BASE = '/portfolio';

function pageFor(pathname: string): string | null {
  const relative = pathname.startsWith(BASE) ? pathname.slice(BASE.length) : pathname;
  const file = join(DIST, relative, relative.endsWith('.html') ? '' : 'index.html');
  return existsSync(file) ? file : null;
}

function evidenceBlock(html: string): string {
  const start = html.indexOf('data-evidence-path');
  expect(start, 'evidence path block present').toBeGreaterThan(-1);
  const end = html.indexOf('</ol>', start);
  return html.slice(start, end);
}

describe.each(LOCALES)('built homepage evidence path (%s)', (locale) => {
  const t = useTranslations(locale);
  const home = join(DIST, locale === 'en' ? '' : locale, 'index.html');
  const html = readFileSync(home, 'utf8');
  const block = evidenceBlock(html);
  const hrefs = [...block.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((match) => match[1] ?? '');

  it('renders the localized heading, lede and one item per selected project', () => {
    expect(block).toContain(t.projects.path.heading);
    expect(block).toContain(t.projects.path.lede);
    expect((block.match(/<li class="[^"]*path__item/g) ?? []).length).toBe(EVIDENCE_PATH_SLUGS.length);
    for (const slug of EVIDENCE_PATH_SLUGS) {
      expect(block).toContain(t.projects.path.reasons[slug]);
    }
  });

  it('links every internal destination to a page that was built', () => {
    const internal = hrefs.filter((href) => href.startsWith('/'));
    expect(internal.length).toBeGreaterThanOrEqual(EVIDENCE_PATH_SLUGS.length);
    for (const href of internal) {
      const prefix = locale === 'en' ? `${BASE}/` : `${BASE}/${locale}/`;
      expect(href.startsWith(prefix), `${href} stays in ${locale}`).toBe(true);
      expect(pageFor(href.split('#')[0] ?? href), href).not.toBeNull();
    }
  });

  it('links the public repositories over https and nothing else external', () => {
    const external = hrefs.filter((href) => !href.startsWith('/'));
    expect(external.length).toBeGreaterThan(0);
    for (const href of external) {
      expect(href).toMatch(/^https:\/\/github\.com\/lburdman\//);
    }
  });

  it('does not expose the work-in-progress project', () => {
    expect(block).not.toContain('momentum-tracker');
  });
});
