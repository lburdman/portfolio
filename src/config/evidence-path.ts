/**
 * The homepage's evidence path: the short, ordered list of case studies a
 * reviewer for an AI / engineering role is pointed at first.
 *
 * This is a *selection*, not a content model. Titles, summaries, repository
 * links and related write-ups are all read from the existing project and
 * writing collections; only the slugs and their order are chosen here. The
 * wording that says why each one is worth opening lives in the dictionaries
 * (`projects.path.reasons`), keyed by these slugs.
 *
 * A slug whose project is a draft, or does not exist, is skipped by
 * `src/lib/projects/evidence-path.ts` — this list can never make something
 * public that `isVisible()` says is not.
 */
export const EVIDENCE_PATH_SLUGS = ['energy-forecasting', 'augmenta', 'quantum-audio'] as const;

export type EvidencePathSlug = (typeof EVIDENCE_PATH_SLUGS)[number];

export function isEvidencePathSlug(value: string): value is EvidencePathSlug {
  return EVIDENCE_PATH_SLUGS.some((slug) => slug === value);
}
