/**
 * Resolves the homepage evidence path from content that already exists.
 *
 * Plain TypeScript with no `astro:content` import, so it is unit-tested. The
 * visibility rules are the two existing `isVisible()` predicates, reached
 * through `projectBySlug` and `articleBySlug`; this module restates neither.
 */
import type { Locale } from '../../i18n/types.ts';
import { articleBySlug } from '../writing/query.ts';
import type { Article, WritingSource } from '../writing/types.ts';
import { projectBySlug } from './query.ts';
import type { Project, ProjectSource } from './types.ts';

export interface EvidenceItem {
  readonly project: Project;
  /** The first visible article that lists this project in `relatedProjects`, if any. */
  readonly article: Article | undefined;
}

export function evidencePath(
  projects: readonly ProjectSource[],
  writing: readonly WritingSource[],
  slugs: readonly string[],
  locale: Locale,
): EvidenceItem[] {
  const items: EvidenceItem[] = [];

  for (const slug of slugs) {
    const project = projectBySlug(projects, slug, locale);
    if (!project) continue;

    let article: Article | undefined;
    for (const source of writing) {
      if (!source.meta.relatedProjects?.includes(slug)) continue;
      article = articleBySlug(writing, source.meta.slug, locale);
      if (article) break;
    }

    items.push({ project, article });
  }

  return items;
}
