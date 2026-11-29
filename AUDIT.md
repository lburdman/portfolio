# Portfolio Audit

**Date:** 2026-08-26
**Commit:** `7db8f3e`
**Scope:** full repository (60 files, Astro 4.16 static site, bilingual EN/ES, deployed to GitHub Pages)
**Method:** five parallel specialized audits — security & supply chain, architecture & i18n, testing & CI, accessibility/SEO/performance, code quality & tooling. Every finding below was verified by reading source, running the real command, or inspecting a real `npm run build` output. Nothing here is inferred.

> **Note (2026-11-26):** this audit is a historical snapshot of commit `7db8f3e` on Astro 4.16. The current stack is Astro 7 (see `package.json`), and files cited below may have moved or been rewritten. All sections (Priority 1–6, Performance and Suggested order of work) were re-checked between 2026-11-26 and 2026-11-28. The body text of each finding is kept unchanged as the original historical record; the `Status (checked …)` line under each finding is authoritative for the current state.

---

## Executive summary

The foundation is genuinely good. Type-checking is clean (`astro check`: 33 files, 0 errors), formatting is clean, the component boundary discipline is real (every component takes `t`/`locale`/`base` as props and fetches nothing), the i18n dictionaries are at perfect 83/83 key parity enforced by the type system, and deploy gating is correctly ordered. There is no XSS vector, no committed secret, and almost no client JS (~1 KB total).

The problems are concentrated in three places:

1. **A quality gate that exists but never runs.** `npm run lint` fails with 26 errors and is not in CI. The green badge is measuring three of four gates.
2. **Bilingual plumbing that is broken in production right now.** `hreflang` alternates are emitted as relative URLs (ignored by search engines), the Spanish homepage's primary CTAs link to English pages, and no sitemap is generated despite the integration being installed.
3. **Tests that test copies of the code instead of the code.** The content schema is mirrored into its own test file, and its fixtures have already drifted from the real markdown.

Underneath all three is one pattern worth naming: the last few commits made errors _disappear_ rather than _resolve_ — a `as { project: ... }` cast, a deleted destructure, a narrowed `types` array. Each one worked. None of them fixed anything.

**Counts:** 12 HIGH · 17 MEDIUM · 22 LOW.

**Current status (2026-11-28):** the text above describes the August state. Of the 39 `Status (checked …)` lines in this file, 32 are Resolved (including those resolved by gating, by a different mechanism or "except where noted"), 3 are Partly or Mostly resolved (3.3 and the 5.4 dead-code table, plus the Priority 4 citation check, which is partly re-verified with stale citations), 3 are Superseded (the Astro 4.16 advisories, the Vitest advisories and the "~1 KB of client JS" claim, which no longer describe the tree) and 1 is Not re-verified (the `aria-hidden` count in Performance). Still open: the résumé PDF is not shipped (1.5, resolved only by gating), `.astro` files add nothing to the coverage number (3.3), and the Performance `aria-hidden` item has not been re-measured.

---

## Priority 1 — Fix this week

### 1.1 `npm run lint` fails with 26 errors and is not wired into CI

**Status (checked 2026-11-26): Resolved** — `npm run lint` exits 0 with `--max-warnings 0`; `eslint.config.mjs` splits `.ts`/`.tsx` (`projectService`) from `.astro` (`project`), `--ext` is gone from `package.json`, and `.github/workflows/deploy.yml:55-56` runs a `Lint` step.

`package.json:15` · `.github/workflows/deploy.yml:37-46`

CI runs `format:check`, `type-check`, `test`, `build`. It has **never** run `lint` — confirmed in the workflow's introducing commit. Meanwhile `README.md:293-296` advertises "ESLint (strict, zero warnings)" as an active gate.

Verified locally: `✖ 26 problems (26 errors, 0 warnings)` — 18 × `no-unsafe-return`, 6 × parsing errors, 3 × `no-unused-vars`, 1 × `triple-slash-reference`, 1 × `no-unnecessary-type-assertion`.

Two config defects cause most of them:

- **`projectService: true` is unsupported by `astro-eslint-parser`** (`eslint.config.mjs:12`). It emits 23 warnings and silently degrades to `project: true`, so `Astro.props` and collection types resolve as `error` — which is what produces all 18 `no-unsafe-return` errors. `.astro` files are being linted, but their type-aware rules are broken.
- **`--ext .ts,.tsx,.astro` is a no-op under ESLint 10 flat config** (`package.json:15-16`). File selection comes from `files` globs, so ESLint is also parsing `astro.config.mjs`, `vitest.config.ts`, and generated `coverage/*.js` — 6 of the 26 errors are pure config noise.

**Fix, in order:** split the ESLint config so `**/*.ts` keeps `projectService: true` and `**/*.astro` gets `parserOptions: { project: './tsconfig.json' }` → drop `--ext` and add `coverage/`, `.atl/` to `ignores` → add `astro.config.mjs`/`vitest.config.ts` to `tsconfig.json` `include` → add a `Lint` step to the `ci` job. Fixing the parser first makes most of the 26 evaporate.

### 1.2 `hreflang` alternates are relative — the EN↔ES pairing does not exist

**Status (checked 2026-11-26): Resolved** — `dist/es/about/index.html` emits absolute `hreflang` `en`/`es`/`x-default` URLs with trailing slashes matching the canonical, built by `getAlternates()` in `src/i18n/routing.ts` and used in `src/layouts/BaseLayout.astro` (the layout moved from `src/components/`).

`src/components/BaseLayout.astro:38,40` ← `src/i18n/index.ts:26-42`

From the real build output (`dist/about/index.html`):

```html
<link rel="canonical" href="https://lburdman.github.io/portfolio/about/" />
<link rel="alternate" hreflang="es" href="/portfolio/es/about" />
<!-- relative -->
<link rel="alternate" hreflang="x-default" href="/portfolio/" />
<!-- relative -->
```

Google requires fully-qualified absolute URLs in `hreflang`; relative values are discarded outright. The self-referencing `en` alternate works only by accident, because it reuses the already-absolute `canonicalURL`. Net effect: the two locales compete as near-duplicate content instead of being served by language.

There is a second defect layered on top — the alternates emit `/portfolio/es/about` (no trailing slash) while that page's own canonical is `.../es/about/` (with slash). Even after the URLs are made absolute, a mismatched canonical makes the pair unconfirmed and dropped.

**Fix:** `getAlternateURL` returns `new URL(path, Astro.site).href`, and generate canonical + alternates from one helper so the trailing slash cannot diverge.

### 1.3 Spanish homepage CTAs send users to English pages

**Status (checked 2026-11-26): Resolved** — `src/components/home/Hero.astro` (moved from `src/components/Hero.astro`) now takes a required `locale` prop and uses `localizePath`; `dist/es/index.html` links to `/portfolio/es/projects/` and `/portfolio/es/writing/`.

`src/components/Hero.astro:50,67`

```astro
<a href={`${base}/projects`} class="btn-primary" id="hero-cta-projects">
  <a href={`${base}/notes`} class="btn-ghost" id="hero-cta-notes"></a></a
>
```

`Hero` receives `{ t, base }` but no `locale`, so it cannot localize. Confirmed in `dist/es/index.html`: both render as `/portfolio/projects` and `/portfolio/notes`. The primary conversion path on the Spanish homepage drops the visitor out of Spanish.

`Navbar.astro` and `Footer.astro` both call `localizeURL` correctly — Hero is the only offender.

**Fix:** add `locale: Locale` to `Hero`'s `Props`, pass it from both index pages, use `localizeURL('/projects', locale, base)`.

### 1.4 No `og:image` on any page

**Status (checked 2026-11-26): Resolved** — `dist/index.html` has an absolute `og:image` (`https://lburdman.github.io/portfolio/og-default.png`) plus width, height and alt; `public/og-default.png` exists (added in `9e13776`) and `src/config/site.ts` sets the default.

`src/components/BaseLayout.astro:13,16,48,54`

`ogImage` is an optional prop passed by **zero** pages. `dist/index.html` contains 0 occurrences of `og:image`. Worse, `BaseLayout.astro:51` unconditionally declares `twitter:card = summary_large_image` — a card type that promises a large image that does not exist.

Every share of this portfolio on LinkedIn, Slack, or WhatsApp currently renders as a bare text link. For a portfolio whose purpose is being sent to recruiters, this is the highest-leverage single fix in the document.

**Fix:** add a 1200×630 `public/og-default.png`, default the prop to it, make the URL absolute via `new URL(ogImage, Astro.site).href`, add `og:image:width`/`height`/`alt`.

### 1.5 Résumé links 404 in production

**Status (checked 2026-11-26): Resolved by gating, PDF still not shipped** — `public/assets/` is empty and `SITE.resumePath` in `src/config/site.ts` is `null`, so `Hero.astro`, `home/Contact.astro` and `Footer.astro` render no résumé link; built HTML contains no résumé `href`. Shipping a PDF remains open.

`src/components/Hero.astro:74` · `src/components/ContactSection.astro:40`

Both point at `${base}/assets/resume.pdf`. `public/assets/` contains only `.gitkeep`; `dist/assets/` after a full build contains only `.gitkeep`. Two prominent CTAs are dead links today.

**Fix:** ship the PDF, or gate both links behind a config flag until it exists.

### 1.6 `vitest.config.ts` hardcodes an absolute machine path

**Status (checked 2026-11-26): Resolved** — `vitest.config.ts` now uses `fileURLToPath(new URL('./src', import.meta.url))` for the `@` alias. The follow-up of migrating test imports to `@/` was not done: no file in `tests/` uses `@/`.

`vitest.config.ts:14-16`

```ts
alias: { '@': '/Users/marioburdman/Documents/portfolio/src' }
```

Resolves on exactly one machine. It is inert today only because all three test files import via relative `../src/...` — so the alias is simultaneously **broken and dead**. The first test that follows the codebase's own convention (67 `@/` imports in `src/`) breaks CI.

**Fix:** `'@': fileURLToPath(new URL('./src', import.meta.url))`, then migrate test imports to `@/`.

### 1.7 `@astrojs/sitemap` is installed but never registered

**Status (checked 2026-11-26): Resolved** — `astro.config.mjs` registers `sitemap({ i18n: … })` and `npm run build` creates `dist/sitemap-index.xml` and `dist/sitemap-0.xml`.

`package.json:22` · `astro.config.mjs:8-14`

The dependency is declared, `site` is set (its one prerequisite), and `integrations` lists only `tailwind()`. `fd 'sitemap' dist` after a full build returns nothing. A 17-page bilingual site ships with no sitemap — and forfeits the `xhtml:link` hreflang annotations that would give the locale pairing a second independent signal.

**Fix:** one line — `sitemap({ i18n: { defaultLocale: 'en', locales: { en: 'en', es: 'es' } } })`.

---

## Priority 2 — Correctness and accessibility

### 2.1 Listing and detail routes disagree on which projects are visible

**Status (checked 2026-11-27): Resolved** — one shared predicate, `isVisible()` (`status !== 'draft'`) in `src/lib/projects/visibility.ts:40`, is the only filter: `src/lib/projects/query.ts:92,113,152` (listing, lookup, static paths) call it, and `src/pages/[...locale]/projects/index.astro` and `[slug].astro` contain no `status` comparison of their own. Writing has the same predicate in `src/lib/writing/visibility.ts:42`. Covered by `tests/projects.test.ts:111-134` and `tests/writing.test.ts:121-142`. Route paths moved to `src/pages/[...locale]/`.

_Historical citation (files no longer exist; see Status above for current locations):_ `src/pages/projects/index.astro:12` vs `src/pages/projects/[slug].astro:8` (mirrored in both ES routes)

```ts
.filter((p) => p.data.status === 'published')  // listing
getCollection('projects', (p) => p.data.status !== 'draft')  // detail
```

The schema permits three states (historical citation, `src/content/config.ts:16` no longer exists: `published | draft | wip`). A `wip` project gets a fully built, publicly reachable, sitemap-eligible detail page that appears in no listing. Not triggered today — all 8 files are `published` — which is exactly why it will slip through when the first WIP project lands.

**Fix:** export one `isVisible` predicate from `src/content/` and use it in all four routes. That also creates a testable seam where none exists.

### 2.2 `/about` and `/es/about` have no `<h1>`

**Status (checked 2026-11-27): Resolved** — `src/pages/[...locale]/about.astro:65` renders `<h1 id={HEADING_ID}>{t.about.heading}</h1>` (the old `src/pages/about.astro` and `src/pages/es/about.astro` no longer exist). After `npm run build`, `dist/about/index.html` and `dist/es/about/index.html` each contain exactly one `<h1`, followed by `<h2>` sections. The related Projects index note is also resolved: `dist/projects/index.html` goes `<h1>` → `<h2>` (cards use `headingLevel={2}`, see `src/pages/[...locale]/projects/index.astro:106`), with no `<h3>`.

_Historical citation (files no longer exist):_ `src/pages/about.astro:17-21` · `src/pages/es/about.astro:17-21`

Both render `AboutSection` → `LeadershipSection` → `ContactSection`, all of which start at `<h2>`. Confirmed in `dist/about/index.html`: zero `<h1>`, first heading is `<h2 id="about-heading">`. WCAG 2.4.6 / 1.3.1 — the page's primary topic is missing from the accessibility tree and from search snippets.

Related, LOW: the Projects index skips `<h1>` → `<h3>` (historical citation: `projects/index.astro:28` → `ProjectCard.astro:20`; now `src/pages/[...locale]/projects/index.astro:106`), confirmed in the build output.

### 2.3 The Hero's `<h1>` is `opacity: 0` unless an animation runs

**Status (checked 2026-11-27): Resolved** — `.animate-in` in `src/styles/global.css:629-631` is now just `animation: var(--animate-fade-up)` with no resting `opacity: 0`; the only `opacity: 0` in the file are inside the `fade-up` and `fade-in` keyframes (`global.css:737-745`, `748-750`), and `--animate-fade-up` (`src/styles/tokens.css:370`) uses `both` fill. The comment at `global.css:617-628` records the contract. The Hero moved to `src/components/home/Hero.astro`, where the `<h1 class="hero__name">` (line 78) has no resting `opacity: 0` (note at line 7); `src/components/home/LayersSequence.astro:31` documents the same fix. No test asserts this for `.animate-in` itself (`tests/completion.test.ts:678-686` covers only the `.tw-pg-` rules).

_Historical citation (code replaced; current locations in Status above):_ `src/styles/global.css:301-304`, applied at `Hero.astro:32-33,39,44,49`

```css
.animate-in {
  animation: fadeUp 0.6s ease-out both;
  opacity: 0;
}
```

`opacity: 0` is the _resting_ state — visibility depends entirely on the animation's fill mode. If animation is ever suppressed (browser setting, extension, or a naively-written reduced-motion override), the entire above-the-fold content stays permanently invisible. It also guarantees an empty LCP element for the first 600 ms.

**Fix:** move the hidden state into the keyframe (`@keyframes fadeUp { from { opacity: 0 } }`) and delete the standalone declaration, so absent animation degrades to _visible_.

### 2.4 No `prefers-reduced-motion` handling anywhere

**Status (checked 2026-11-27): Resolved** — `src/styles/global.css:780-794` is a global `@media (prefers-reduced-motion: reduce)` block that sets `html { scroll-behavior: auto }` (the smooth-scroll declaration is at `global.css:73`) and collapses `animation-*`/`transition-*` durations and delays on `*, *::before, *::after` to 1ms/0ms, with `scroll-behavior: auto !important`. It needs no `.animate-in { opacity: 1 !important }` patch because the hidden state lives only in the keyframe (see 2.3), so the 1ms `both`-fill animation lands on the visible state. Component-level handling also exists: `src/components/projects/ProjectCard.astro:997`, `src/components/visuals/spine/LayerSpine.astro:526`, `src/components/writing/WritingTimeline.astro:508`, `src/components/home/TechnicalWorlds.astro:1930`, `src/pages/[...locale]/projects/[slug].astro:728`, `src/pages/[...locale]/writing/[slug].astro:637`, and JS gating via `REDUCED_MOTION_QUERY` in `src/lib/motion/media.ts:29`. `tailwind.config.ts` no longer exists. Covered in part by `tests/card-light.test.ts:136-139,211-218`; no test asserts the global block in `global.css`.

_Historical citation (line numbers predate the stylesheet rewrite; `tailwind.config.ts` no longer exists; current locations in Status above):_ `src/styles/global.css:31,92,210,232,254,301-322` · `tailwind.config.ts:41-53`

Zero matches repo-wide. Users get unrequested `scroll-behavior: smooth` on every in-page anchor plus translate-based entrance animations. **Note the ordering dependency:** any reduced-motion block must include `.animate-in { opacity: 1 !important }` or it will trigger 2.3 for exactly the users it is meant to help.

### 2.5 `text-muted` fails WCAG AA and is used for real links

**Status (checked 2026-11-27): Resolved** — the dark palette this finding measured is gone. `src/styles/global.css` no longer holds colours; it imports `src/styles/tokens.css`, where `--color-text-muted`, `--color-text-secondary`, `--color-border`, `--color-bg` and `--color-surface` do not exist, and `text-muted`/`--color-text-muted` has no match anywhere in `src/` or `tests/`. The ground is now light paper: `--color-paper` `#e8e6e0` and `--color-paper-raised` `#f0eee9` (`tokens.css:61,63`). Secondary text is `--color-slate` `#585c64` (`tokens.css:71`), which recomputes (WCAG 2.1 relative luminance) to 5.37:1 on paper and is documented at 5.38:1 on paper and 5.79:1 on paper-raised — all pass 4.5:1. Links use `--color-accent` `#1e3fd8`, documented at 6.10:1 on paper. On the dark band, `--color-on-ink-muted` `#9aa0aa` is documented at 6.82:1 on ink and 6.13:1 on ink-raised. The border point is also fixed: `--color-rule` `#85827b` recomputes to 3.07:1 on paper (documented 3.31:1 on paper-raised), which clears the 3:1 of WCAG 1.4.11, and it is what `src/components/ui/ActionLink.astro:89,101` use for the button border and underline; the dark-ground twin `--color-ink-rule` is documented at 3.66:1 on ink and 3.29:1 on ink-raised. The original file and line references above are stale. Only the paper-ground slate and rule ratios were recomputed by hand; the other ratios are the values documented in the `tokens.css` comments and were not re-measured here.

`src/styles/global.css:15` (`--color-text-muted: #55556a`)

Measured contrast:

| Against                               | Ratio    | AA 4.5:1 |
| ------------------------------------- | -------- | -------- |
| `--color-bg` `#0a0a0f`                | **2.72** | fail     |
| `--color-surface` `#12121a`           | **2.57** | fail     |
| `--color-surface-highlight` `#252535` | **2.07** | fail     |

Applied to non-decorative text at `Footer.astro:22,49,56,63,70,126,131` (tagline + all four nav links + copyright), `ContactSection.astro:80`, `AboutSection.astro:27`, `projects/[slug].astro:31,169`, `global.css:181`. Five navigational links sit below half the required ratio.

**Fix:** raise to ≈`#7a7a92` (≈4.6:1), or switch every link/label above to `text-secondary` (`#8888a0`, measured 5.71:1 — passes).

Separately, `--color-border: #1e1e2e` measures **1.14:1** against surface. It is the sole visual boundary of `.card`, `.btn-ghost`, and the sticky header — WCAG 1.4.11 requires 3:1 for UI component boundaries. `.btn-ghost` is a button whose only affordance is a border nobody can see.

### 2.6 Skip-link target exists, skip link does not

**Status (checked 2026-11-27): Resolved** — `src/components/ui/SkipLink.astro` renders `<a class="skip-link" href="#main-content">`, with the id taken from `MAIN_CONTENT_ID` in `src/config/navigation.ts:45`; `src/layouts/BaseLayout.astro:153` renders it as the first child of `<body>` (the file moved from `src/components/BaseLayout.astro`). The built `dist/about/index.html`, `dist/es/about/index.html` and `dist/projects/index.html` each contain the skip link and `<main id="main-content" tabindex="-1">`; `tests/layout.test.ts:109` asserts the skip link is present.

`src/components/BaseLayout.astro:70`

`<main id="main-content" tabindex="-1">` was written as a skip destination, but no `<a href="#main-content">` exists anywhere. Keyboard users tab through the logo, 4 nav links, the switcher, and the menu button on every page before reaching content (WCAG 2.4.1).

### 2.7 Mobile menu: no Escape, no focus management, static icon

**Status (checked 2026-11-27): Resolved** — all four complaints are fixed in `src/components/navigation/MobileMenu.astro` (the old `Navbar.astro` location is gone). Escape: a document `keydown` handler closes the open menu and restores focus to the toggle (lines 257-262). Focus: `open()` focuses the first item inside the panel (lines 235-242) and a Tab focus trap cycles toggle → panel items (lines 264-287). Outside click and navigation: a `pointerdown` handler closes on clicks outside the panel/toggle (lines 289-297), a panel `click` handler closes on link activation, covering same-document hash links (lines 299-307), and growing past the desktop breakpoint closes it (lines 311-313). Icon: the bars rotate into an X via `.menu-toggle[aria-expanded='true'] .menu-toggle__bar` (lines 135-141), and `aria-label` switches between open/close labels. Automated coverage (added after this check): `tests/mobile-menu.browser.test.ts` drives the built site in headless Chrome at a 390×844 viewport on four ES/EN routes — open, `aria-expanded`/label, focus in and restored on Escape, Tab/Shift+Tab containment, link activation, outside click and the desktop breakpoint. It needs a local Chrome (`CHROME_PATH`), is skipped with a warning without one, and fails under `CI`/`REQUIRE_BROWSER`. Emulated viewport only; no physical-device or screen-reader testing.

`src/components/Navbar.astro:68-96,126-133`

The control is correctly a `<button>` with `aria-expanded` and `aria-controls` — that part is right. But the script only toggles `hidden`. No Escape handler, focus never moves into the menu, it never closes on outside click or navigation, and the hamburger never becomes an X. A keyboard user who opens it has no way to dismiss it (WCAG 2.1.2).

### 2.8 Fourteen user-facing strings bypass the i18n layer

**Status (checked 2026-11-27): Resolved** — none of the cited literals remain in a component or page; a search of `src/**/*.{astro,ts,tsx}` finds them only in the dictionaries. `UIStrings` in `src/i18n/types.ts` now has `a11y` (line 388 onward) and `seo` (line 428) groups, and `src/i18n/en.ts` and `src/i18n/es.ts` both supply them. Navigation labels: `t.a11y.primaryNavigation` (`navigation/Navbar.astro:62`), `t.a11y.homeLink` (`Navbar.astro:57`, `Footer.astro:53`), `t.a11y.toggleMenu`/`closeMenu` (`navigation/MobileMenu.astro:58-60`), `t.a11y.mobileNavigation` (`MobileMenu.astro:69`), `t.a11y.footerNavigation` (`Footer.astro:58`) and `t.footer.rights` (`Footer.astro:97`; `en.ts:269` and `es.ts:269` "Todos los derechos reservados."). Cards and detail pages: `t.a11y.projectGithubLabel`/`projectDemoLabel` (`projects/ProjectCard.astro:268-269`, `projects/[slug].astro:248-249`; `es.ts:296-297`), and the `Technologies` list label is now `t.projects.stack` (`ProjectCard.astro:375`). The empty state is `t.projects.empty` in `projects/ProjectGrid.astro:69`. Contact labels come from `t.contact.emailLabel`/`githubLabel`/`linkedinLabel` (`home/Contact.astro:120-122`; `es.ts:261` is `Correo`). The language switcher's `aria-label` is `t.lang.switchTo` alone (`LanguageSwitcher.astro:45`), so the English frame is gone. `Photo coming soon` no longer exists (only a comment, `types.ts:255`), the three About credentials are the shared `about.facts` (`types.ts:263`), `500+ attendees` survives only as localized prose (`en.ts:229`, `es.ts:229` "más de 500 asistentes"), and `Hero` and `Project details` have no literal left in `src/`, and the Hero role line is the dictionary entry `hero.role` (`en.ts:37`). Page metadata is routed through `t.seo.*` too: `index.astro:74-75`, `about.astro:58-59`, `projects/index.astro:79-80`, `projects/[slug].astro:282-283`, `writing/index.astro:73-74`, `writing/[slug].astro:256-257` and `404.astro:46-47`, with `BaseLayout.astro:39-41` documenting that title and description are never literals. Remaining hardcoded text: `SITE.role` is `'Electronic Engineer · AI Engineer'` in `src/config/site.ts:54` (English-only config, with localized copies in the dictionaries), and `SITE.author` is passed as the link text in `Footer.astro:53`, which is a proper name. All the file references in the table above are stale because the components moved (`navigation/`, `home/`, `projects/`). Parity between the two locales is enforced by the `UIStrings` type.

Concentrated exactly where a translation review never looks — a11y labels and empty states:

| Location                        | String                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `Navbar.astro:26,31,74,100`     | `Primary navigation`, `Lucas Burdman — Home`, `Toggle menu`, `Mobile navigation` |
| `Footer.astro:37,110`           | `Footer navigation`, `All rights reserved.`                                      |
| `ProjectCard.astro:29,44,60`    | `Technologies`, `${title} on GitHub`, `Live demo for ${title}`                   |
| `Hero.astro:12,27`              | `Hero`, `Electronic Engineer · ML · Applied AI`                                  |
| `AboutSection.astro:58,65`      | `Photo coming soon`, `['Electronic Engineer','FIUBA','Buenos Aires']`            |
| `LeadershipSection.astro:14`    | `500+ attendees`                                                                 |
| `FeaturedProjects.astro:45`     | `No featured projects available.`                                                |
| `ContactSection.astro:14,22,30` | `GitHub`, `LinkedIn`, `Email` (should be `Correo`)                               |
| `LanguageSwitcher.astro:19`     | `Switch language to ${t.lang.switchTo}` — translated value, untranslated frame   |
| `projects/[slug].astro:107`     | `Project details`                                                                |

Because `<html lang="es">` tells the screen reader to apply Spanish phonemes, these are read aloud as gibberish. That `es/projects/index.astro:34` _did_ localize its `aria-label` proves the inconsistency is unintentional.

Page `title`/`description` have the same problem (`index.astro:20-21` and five siblings) — hardcoded per file, outside the parity test that the whole i18n design exists to provide.

**Fix:** add `a11y` and `seo` groups to `UIStrings`; the type checker then forces both locales to supply them.

---

## Priority 3 — Tests that do not test

Real results (re-measured 2026-11-28 on the current tree with `npm run test:coverage`): **844 tests pass across 25 files in 4.67 s**, and coverage is **93.23% statements / 87.35% branches / 87.96% functions / 93.3% lines** over the allowlist in `vitest.config.ts:73-79`. The original measurement (50 tests, 13.54% statements / 29.26% branches) predates the rewrite and the allowlist, so the two coverage figures are not comparable: the old number was taken over every file including config, the new one over an explicit allowlist. `.astro` files and the visual-island rendering code are deliberately outside it (see 3.5). Status of each finding below is as of the same date.

The valuable third is real: `tests/routing.test.ts` exercises `localizePath` and `localeFromPath` through their public contract, including the EN→ES→EN round trip (`routing.test.ts:83`), and `src/i18n/routing.ts` reports 100% statements. (Historical: the finding cited `tests/projects.render.test.ts:4-86` and `src/i18n/index.ts` at 100%; that test file no longer exists, and `src/i18n/index.ts` now reports 75% statements, the uncovered line 36 being inside `localeFromURL`.) The recursive key-parity walk now lives at `tests/i18n.test.ts:68-96` (`describe('EN ↔ ES parity')`) and would genuinely catch a missing translation.

Against that:

### 3.1 The schema test validates a copy of the schema

**Status (checked 2026-11-28): Resolved** — `src/content/schema.ts` exists as the bare Zod module the fix proposed (named `schema.ts`, not `schemas.ts`), and `tests/content.schema.test.ts:5` imports `PROJECT_STATUSES`, `externalUrlSchema`, `projectContentSchema` and `projectMetaSchema` from it. `src/content.config.ts` wraps the same objects (the old `src/content/config.ts` location no longer exists). The test reads the real `project.json` of every directory under `src/content/projects` (`content.schema.test.ts:38-100`), so the fixture drift (5 vs 6 `quantum-audio` tags at `:143`, mismatched summaries) cannot recur: there are no fixtures left to drift. The rejection cases mutate a real project (`:102-179`). The rewrite landed in `9e13776` ("rebuild portfolio on Astro 7"); `tests/project-scaffold.test.ts` additionally validates the `project:new` scaffold against the production schema (`2452478`, PR #9). `src/content/schema.ts` is inside the coverage allowlist (`src/content/**/*.ts`).

_Historical finding:_ `tests/content.schema.test.ts:4-20` re-declared `projectSchema` verbatim, under a comment that admitted it: _"Mirror the project schema from content/config.ts"_. `src/content/config.ts` had **0% coverage** — the production schema never executed. Change it and all 17 tests stayed green. Fixtures had already drifted: `:143` listed 5 tags for `quantum-audio` where the real file had 6 (`CREMA-D` missing), and every fixture `summary` differed from the real frontmatter.

### 3.2 Three test blocks cannot fail

**Status (checked 2026-11-28): Resolved** — none of the three blocks exists any more.

- `tests/content.schema.test.ts` no longer holds fixture-only assertions: the file was rewritten (see 3.1) and every case now parses the real files or a mutation of one. The old `:163,176,182` self-fulfilling checks (including sorting a fixture's own `order: 1,2,3,4`) are gone.
- `tests/projects.render.test.ts` no longer exists (nothing of that name in `tests/`; the `would show GitHub link when present` case went with it). Real rendering is now tested through `experimental_AstroContainer` in `tests/pages.test.ts:4,95` (inline-`style` ban and detail-page CSP replacements, `:104,150`) and in `tests/layout.test.ts`, `tests/anchors.test.ts` and `tests/writing-routes.test.ts`; `tests/project-card.test.ts` adds static source assertions on the card components. The header comment of `vitest.config.ts` (lines 15-30) records this.
- `tests/i18n.test.ts` has no `const check: UIStrings = en` / `toBeDefined()` block (no match in the file). `UIStrings` is used only to type `DICTIONARIES` (`i18n.test.ts:11,13`) and in typed key lookups.

The files were rewritten or removed in `9e13776`. I did not run mutation testing, so "cannot fail" was checked by reading the cases, not by breaking the code under them.

_Historical finding:_ `content.schema.test.ts:163,176,182` asserted properties of literals declared five lines above; `projects.render.test.ts:88-124` was named "rendering" and rendered nothing (zero of `ProjectCard.astro`'s 79 lines executed; `:119` was titled _"would show GitHub link when present"_); `i18n.test.ts:120-129` wrote `const check: UIStrings = en` then asserted `toBeDefined()`.

### 3.3 The highest-risk behavior is untested

**Status (checked 2026-11-28): Partly resolved** — the logic the finding named now lives in plain `.ts` modules that Vitest covers, and the gate order is fixed; `.astro` files themselves still contribute nothing to the coverage number.

- `status` predicates: `isVisible`, `isFeatured` and `isWorkInProgress` are in `src/lib/projects/visibility.ts:40,45,51` and tested in `tests/projects.test.ts:111` (`visibility`), `:144` (`a wip project is treated identically by every consumer`) and `:184` (`a draft project is invisible everywhere`).
- Tag aggregation: the `[...new Set()]` is now `visibleDomains` in `src/lib/projects/query.ts:123` (a `Set` filtered against `DOMAIN_IDS`), tested at `tests/projects.test.ts:237`; `projectsByDomain` is tested at `:249`.
- Client filter script: I found no domain-filter script left in `src/`. The only `<script>` in the projects components, `src/components/projects/ProjectGrid.astro:139`, is the pointer raking-light; its math lives in `src/lib/motion/card-light.ts`, tested by `tests/card-light.test.ts`, with source-level assertions on the script itself at `card-light.test.ts:164,240`.
- Still current: `.astro` files are not in the coverage allowlist (`vitest.config.ts:73-79`), so no `.astro` line counts as covered, even though several are rendered in tests (see 3.2).
- CI order: the `ci` job now runs `Build site` (`.github/workflows/deploy.yml:73`) before `Test (with coverage thresholds)` (`:81`), mirroring `npm run verify`, so a broken build fails inside the gating job before merge. The separate `build` job (`:102`, `needs: ci`) only produces the Pages artifact. The workflow was reworked in `9e13776` and edited again in `0b05cf2`; I did not attribute the `Build site` step to one of the two.

_Historical finding:_ No `.astro` file had a single line covered, and the untested surface held logic that had **already diverged**: the `status` predicates (2.1), the `[...new Set()]` tag aggregation and the client filter script. The real safety net was `npm run build`, but it ran in a separate job _after_ the gates, so it protected deploys without blocking a bad merge earlier.

### 3.4 CI serializes every PR behind deploys

**Status (checked 2026-11-28): Resolved** — `.github/workflows/deploy.yml:23-25` now sets workflow-level `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: ${{ github.event_name == 'pull_request' }} }`, so a new push to a PR cancels the superseded run and `main` runs are not cancelled. The shared `pages` group is on the `deploy` job only (`:148-150`, `cancel-in-progress: false`), which is the fix this finding proposed. Introduced in `9e13776`. I read the workflow only; I did not trigger a run to observe cancellation.

_Historical finding:_ `deploy.yml:16-18` set a workflow-level `concurrency: { group: 'pages', cancel-in-progress: false }`, which applied to `pull_request` too, so three pushes to a PR ran three full cycles in series.

### 3.5 No coverage gate, and the number is inflated

**Status (checked 2026-11-28): Resolved** — `vitest.config.ts` now has an explicit coverage `include` allowlist (`:73-79`: `src/lib`, `src/i18n`, `src/content`, and the two pure modules `traverse.ts` and `stage-geometry.ts`), an `exclude` list for config files, `*.d.ts`, build output, `scripts/`, `tests/`, `src/config/**` and the value-only dictionaries (`:96-111`), and `thresholds` of 80 statements / 82 branches / 72 functions / 78 lines (`:131-136`). Config files therefore no longer count as 0%-covered source. CI runs it: the `ci` job's `Test (with coverage thresholds)` step runs `npm run test:coverage` (`deploy.yml:81-82`). `npm run test:coverage` passed against those thresholds on 2026-11-28 (figures in the intro). Introduced in `9e13776`, with `vitest.config.ts` edited again in `0b05cf2`. Two caveats: the comment above the thresholds (`vitest.config.ts:114-129`) is stale. It quotes 82.60 / 85.29 / 74.60 / 79.85 and says `traverse.ts`, `stage-geometry.ts` and `src/lib/projects/index.ts` are "currently failing this gate on purpose", but the measured run has `traverse.ts` at 98.33% statements (`stage-geometry.ts` is not listed as uncovered), while `src/lib/projects/index.ts` and `src/lib/writing/index.ts` remain at 0% because they read `astro:content`. And the allowlist is a scope decision: the rest of `src/components/visuals/**` and all `.astro` files are unmeasured by design.

_Historical finding:_ `vitest.config.ts:8-11` set reporters but no `thresholds` and no `exclude`, so `astro.config.mjs` and `tailwind.config.ts` counted as 0%-covered source, and `test:coverage` ran in no CI job.

---

## Priority 4 — Security & supply chain

**Section status (checked 2026-11-28):** the dependency findings below were measured on Astro 4.16.19 and are superseded by the move to Astro 7 (`package.json:35`, `astro: ^7.2.8`; `package-lock.json` resolves 7.2.8). The advisory counts were **not re-measured**: `npm audit` needs the registry and this pass ran offline, so every number below is _historical, not re-measured_. The workflow, CSP, URL-schema and pinning findings were re-checked against the current files; their statuses follow each item.

No live vulnerability. The static output, absence of forms, and lack of any server runtime structurally eliminate most of the attack surface. Both `set:html` sites (`TechnicalAreas.astro:58`, `ContactSection.astro:67`) render static SVG literals from the same file — correctly safe. All three inline scripts write only to `classList` and `style.display`. All 9 `target="_blank"` links carry `rel="noopener noreferrer"`. No secrets in source or in the 16-commit history. `pull_request_target` is correctly not used.

**Status (checked 2026-11-28): Partly re-verified, citations stale** — `TechnicalAreas.astro` and `ContactSection.astro` no longer exist and `src/` contains no `set:html` at all. The only `target="_blank"` left is `src/pages/[...locale]/about.astro:124`, and it carries `rel="noopener noreferrer"`. `.github/workflows/deploy.yml` has no `pull_request_target` trigger (it triggers on `push`, `pull_request` and `workflow_dispatch`, lines 3-9). The claims about inline scripts only writing `classList`/`style.display` and about the 16-commit history were **not re-verified**; the site now ships React islands and GSAP (see Performance).

Real advisory counts (`node_modules` present, 682 deps):

| Severity | Prod only | Full tree |
| -------- | --------- | --------- |
| Critical | 0         | 2         |
| High     | 7         | 9         |
| Moderate | 1         | 7         |
| Low      | 1         | 1         |

_Historical, not re-measured (2026-11-28): `npm audit` was not run — it needs network access, and these counts describe the Astro 4.16 tree (682 deps), not the current lockfile._

**HIGH — `astro@4.16.19` carries 15 advisories.** Nearly all require SSR, middleware, server islands, or an adapter, none of which this repo uses (verified: no `define:vars`, no spread props, no named slots, no `Astro.request`). The one that genuinely applies is **GHSA-x3h8-62x9-952g, arbitrary local file read in the dev server** — exploitable against a developer running `npm run dev` who visits a malicious page. `npm audit fix` (non-forced) clears `@babel/core`, `devalue`, `js-yaml`, `nanoid`, and `postcss` today with no breaking change; the Astro major is a separate migration.

**Status (checked 2026-11-28): Superseded** — `astro` is `^7.2.8` (`package.json:35`) and the lockfile resolves 7.2.8, so `astro@4.16.19` and its 15 advisories no longer describe the tree. Whether Astro 7.2.8 or its transitive dependencies carry advisories was **not re-verified** (no network audit). The dev-server file-read advisory GHSA-x3h8-62x9-952g was specific to the 4.x dev server and is likewise not re-checked against 7.x.

**MEDIUM — both criticals are `vitest`/`@vitest/coverage-v8`**, requiring `--ui`, which no script passes. Real advisory, not reachable as configured.

**Status (checked 2026-11-28): Superseded, not re-measured** — `vitest` and `@vitest/coverage-v8` are now `^4.1.11` (`package.json:56,46`; lockfile 4.1.11), a different major from the audited tree, so the two criticals are not known to apply. No script passes `--ui` (`package.json:20-22`: `vitest run`, `vitest`, `vitest run --coverage`). Current advisory state: **not re-verified** (offline).

**MEDIUM — CI grants deploy permissions to PR jobs.** `deploy.yml:12-15` sets `pages: write` and `id-token: write` at workflow level, so `ci` and `build` inherit them while running untrusted PR code via `npm ci` lifecycle scripts. Fork PRs are protected by GitHub's read-only default, so this is a same-repo-branch and dependency-compromise vector. Fix: top-level `contents: read`, grant the rest on `deploy` only.

**Status (checked 2026-11-28): Resolved** — `.github/workflows/deploy.yml:16-17` sets workflow-level `permissions: contents: read`; `pages: write` and `id-token: write` appear only on the `deploy` job (`:141-144`), which is gated to `main` and never runs on `pull_request` (`:138`). The `ci` and `build` jobs declare no permissions of their own and so inherit read-only. Read from the file only; no workflow run was observed.

**MEDIUM — no CSP.** GitHub Pages cannot set headers, so a `<meta http-equiv>` in `BaseLayout.astro` is the available option (`frame-ancestors` will not apply in meta form).

**Status (checked 2026-11-28): Resolved, by a different mechanism** — the policy is not hand-written in `BaseLayout.astro`; it is declared in `astro.config.mjs:46-57` (`security.csp.directives`) and Astro emits the `<meta http-equiv="content-security-policy">` with SHA-256 hashes for every inline script. After `npm run build`, `dist/index.html` contains it with `default-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` and a hash-based `script-src`. `src/layouts/BaseLayout.astro:19-28` documents that the CSP deliberately does not live in the layout, and `frame-ancestors` is deliberately absent (`astro.config.mjs:43`). `tests/hero-field.test.ts:101-113` asserts the policy has no `unsafe-inline`/`unsafe-hashes`. The `style-src` hashes were not inspected.

**LOW — `z.string().url()` accepts `javascript:` and `data:`.** Verified against the installed zod. `github`/`demo` flow straight into `href` at `[slug].astro:94,117`. Latent only — the sole content authors have commit access — but it becomes real the day content arrives from a PR or a CMS. Fix: `.refine((u) => u.startsWith('https://'))`.

**Status (checked 2026-11-28): Resolved** — `src/content/schema.ts:58` defines `externalUrlSchema = z.url().refine((value) => value.startsWith('https://'), …)` and uses it for `github`, `demo`, `paper` and `article` (`schema.ts:73-76`). The content schema moved from `src/content/config.ts` to `src/content/schema.ts` (wrapped by `src/content.config.ts`), and the detail route is `src/pages/[...locale]/projects/[slug].astro`, so the old `[slug].astro:94,117` citation is stale. `tests/content.schema.test.ts` exercises the schema (see 3.1); whether it specifically asserts that `javascript:`/`data:` URLs are rejected was **not re-checked**.

**LOW — Actions pinned to mutable tags** (`@v4`, `@v3`) rather than commit SHAs.

**Status (checked 2026-11-28): Resolved** — every `uses:` in `.github/workflows/deploy.yml` is pinned to a full commit SHA with the version in a trailing comment: `actions/checkout` (`:34,108`), `actions/setup-node` (`:37,111`), `actions/configure-pages` (`:118`), `actions/upload-pages-artifact` (`:129`) and `actions/deploy-pages` (`:159`). Whether each SHA matches its commented tag was **not re-verified**.

---

## Priority 5 — Structure and hygiene

### 5.1 86% of the EN/ES page pairs is copy-paste, and it has already drifted

| Pair                    | EN lines | Differing | Identical     |
| ----------------------- | -------- | --------- | ------------- |
| `index.astro`           | 31       | 3         | 28            |
| `about.astro`           | 21       | 3         | 18            |
| `notes.astro`           | 21       | 3         | 18            |
| `projects/index.astro`  | 87       | 20        | 67            |
| `projects/[slug].astro` | 140      | 13        | 127           |
| **Total**               | **300**  | **42**    | **258 (86%)** |

For three of the five pairs the entire delta is `locale`, `title`, `description`. And the drift is not hypothetical: `projects/index.astro:36` carries `hover:bg-accent/20 transition-colors` on the filter buttons that `es/projects/index.astro:31` lacks — **the Spanish filter chips are visually dead on hover.** The two inline filter scripts are re-implementations of the same handler with different formatting, and the ES copy dropped every section comment.

**Fix:** extract each pair's body into one component taking `locale`, leaving three-line page shells. `projects/[slug].astro` collapses best — a `ProjectDetail.astro` removes ~250 duplicated lines and makes this class of drift structurally impossible.

**Status (checked 2026-11-28): Resolved** — the pairs were collapsed with the `[...locale]` route the finding proposed. There is no `src/pages/es/` tree: `src/pages/[...locale]/{index,about}.astro`, `projects/{index,[slug]}.astro` and `writing/{index,[slug]}.astro` each build both locales from `getStaticPaths` over `LOCALES` (e.g. `index.astro:56`, `about.astro:27`), plus a single `src/pages/404.astro`. `notes.astro` became the `writing` routes. The `hover:bg-accent/20` drift is moot: the filter chips and the two filter scripts no longer exist (see 3.3). The line counts in the table are historical.

### 5.2 Astro's i18n config is declared but consumed by nothing

`astro.config.mjs:13-19` declares `i18n: { defaultLocale, locales, routing }`, but `src/` contains zero imports of `astro:i18n` and zero uses of `Astro.currentLocale` or `getRelativeLocaleUrl`. Routing is entirely hand-rolled: a physical `src/pages/es/` tree plus a bespoke `localizeURL`/`getAlternateURL` pair.

The config currently buys locale validation and nothing else, while _looking_ authoritative. Given 5.1, the honest options are to adopt it properly with a `[...locale]` catch-all, or delete the block so it stops implying behavior that does not exist. The current middle state is the worst of the two.

**Status (checked 2026-11-28): Resolved** — both halves landed. The page tree is now the `[...locale]` catch-all (see 5.1), and the `i18n` block is gone from `astro.config.mjs` (the only `i18n` there is the `@astrojs/sitemap` option at `:94`). `src/` still has no `astro:i18n` import and no `Astro.currentLocale`/`getRelativeLocaleUrl`; routing is deliberately hand-rolled in `src/i18n/routing.ts` (`localizePath`, `localeFromPath`, `getAlternates`). The config no longer implies behaviour that does not exist.

### 5.3 `getLocaleFromURL` is broken under `base: '/portfolio'`, and its tests hide it

`src/i18n/index.ts:15-19` splits the pathname and checks the first segment — which under the deployed base is `'portfolio'`, so it returns `'en'` for every Spanish page. It is unused in `src/` today, so nothing is broken; it is a loaded gun. The tests pass only because `tests/projects.render.test.ts:31` feeds base-less URLs, while the sibling `getAlternateURL` tests correctly include `/portfolio`.

**Fix:** give it the `base` parameter its two siblings take, correct the test URLs — or delete it.

**Status (checked 2026-11-28): Resolved** — `src/i18n/index.ts` no longer has `getLocaleFromURL`. Its replacement `localeFromURL(url, base)` (`index.ts:35`) delegates to `localeFromPath(pathname, base)` in `src/i18n/routing.ts`, which takes the `base`. `tests/routing.test.ts:97-105` feeds `/portfolio/…` paths under `BASE = '/portfolio'` and expects `es`/`en` correctly (the file's header, `:9-10`, names the old bug). `tests/projects.render.test.ts` no longer exists. `localeFromURL` itself has no caller in `src/`, so it is still unused — now correct rather than a loaded gun.

### 5.4 Dead and unused

| Item                               | Location                           | Status                                                                      |
| ---------------------------------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `nav.home` key                     | `types.ts:8`, `en.ts:5`, `es.ts:5` | Zero references in `src/`                                                   |
| `Props.base` on `NotesPlaceholder` | `NotesPlaceholder.astro:6`         | Declared, never destructured, still passed by 4 callers                     |
| `LOCALES` export                   | `types.ts:2`                       | Zero references                                                             |
| `NoteFrontmatter`                  | `config.ts:43`                     | Zero references                                                             |
| `--ext` flag                       | `package.json:15,16`               | No-op under flat config                                                     |
| `@` alias                          | `vitest.config.ts:14-16`           | Dead _and_ machine-absolute                                                 |
| `globals: true`                    | `vitest.config.ts:6`               | All tests import explicitly; types not loaded                               |
| `darkMode: 'class'`                | `tailwind.config.ts:7`             | Zero `dark:` variants exist site-wide                                       |
| `animation-delay`                  | `TechnicalAreas.astro:54`          | Applied to elements with no `animation` — 6 no-op inline styles per page    |
| `favicon.ico`                      | `public/`                          | Shipped but never linked; the implicit root request 404s under `/portfolio` |
| JetBrains Mono / Fira Code         | `global.css:96-99,161-162`         | Declared, never loaded — all code blocks fall back to system mono           |
| `notes` collection                 | `config.ts:22-29,37-39`            | Schema'd, zero content, zero `getCollection('notes')` calls                 |
| `LICENSE`                          | referenced `README.md:309`         | File does not exist                                                         |

**Disproved:** `NotesPlaceholder`, `LeadershipSection`, and `TechnicalAreas` are all genuinely imported and rendered. All 12 components have importers — there are no orphaned components.

**Status (checked 2026-11-28): Mostly resolved; table re-checked item by item** (all file references in the table are historical):

- `nav.home` — **no longer dead**: used at `src/components/navigation/Footer.astro:60`.
- `NotesPlaceholder` / `Props.base` — **gone**: the component no longer exists (no match in `src/` or `tests/`).
- `LOCALES` — **no longer dead**: exported from `src/i18n/types.ts:8` and used by every `[...locale]` page and several tests.
- `NoteFrontmatter` — **gone**: `src/content/config.ts` no longer exists; `src/i18n/types.ts:346` mentions it only as a past finding.
- `--ext` flag — **resolved**: `package.json:16` is `eslint . --report-unused-disable-directives --max-warnings 0` (see 1.1).
- `@` alias — **partly resolved**: `vitest.config.ts:140` now resolves from `import.meta.url` (see 1.6), but no file in `tests/` imports through `@/`, so it is still unused by tests.
- `globals: true` — **resolved**: no `globals` key in `vitest.config.ts`.
- `darkMode: 'class'` — **gone**: `tailwind.config.ts` no longer exists (Tailwind 4, CSS-first).
- `animation-delay` in `TechnicalAreas.astro` — **gone**: the file no longer exists. The `animation-delay` rules in `src/styles/global.css:634-643` are stagger classes attached to `.animate-in`; **not re-verified** element by element.
- `favicon.ico` — **now linked**: `src/layouts/BaseLayout.astro:102,147` (`rel="alternate icon"`, base-prefixed). Whether the implicit root `/favicon.ico` request still 404s was **not re-verified**.
- JetBrains Mono / Fira Code — **gone**: no match in `src/`; the mono stack is IBM Plex Mono, self-hosted (`src/styles/tokens.css:229`, imports at `global.css:44-49`).
- `notes` collection — **gone**: `src/content.config.ts:96` defines `projects`, `projectContent`, `writing` and `writingContent` only.
- `LICENSE` — **file still absent**, but `README.md` no longer references one (no match for "licen" in it). Adding a licence is the owner's decision, not a docs fix.
- "All 12 components have importers" — **not re-verified**; the component set was rewritten (`src/components/{home,navigation,projects,ui,visuals,writing}`).

### 5.5 Config hygiene

| File                | Issue                                                                                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.gitignore`        | Missing `coverage/` and `.atl/` — both currently show as `??`. `.atl/skill-registry.md` is the _sole_ current `format:check` failure; committing it breaks CI at step 1.                                                                              |
| `.prettierignore`   | Does not exist. Nothing excludes `dist/`, `coverage/`, `.astro/` from `prettier --write .` — after `test:coverage`, `format:check` reports issues in 46 generated files.                                                                              |
| `tsconfig.json:4-9` | Good flags, but `noUncheckedIndexedAccess` is absent and `astro/tsconfigs/strict` does not supply it. `content.schema.test.ts:186` writes `orders[i-1]!` assuming it _is_ on — ESLint flags the `!` as unnecessary.                                   |
| `deploy.yml:26,60`  | Node pinned to floating `'24'`; `engines` says `>=20`; local is v25. No `.nvmrc`, and nothing tests the declared floor.                                                                                                                               |
| `BaseLayout.astro`  | Lives in `src/components/` but is a layout (owns `<html>`/`<head>`, wraps `<slot/>`). Convention is `src/layouts/`.                                                                                                                                   |
| Naming              | `AboutSection`/`ContactSection`/`LeadershipSection` carry the suffix; `Hero`/`TechnicalAreas`/`FeaturedProjects` do not. Pick one.                                                                                                                    |
| Palette             | Every hex in `tailwind.config.ts:12-22` is restated in `global.css:9-17` with no link, and `global.css:33,37` hardcodes `#0a0a0f` four lines below the `--color-bg` that holds it. `surface` and `surface-elevated` are the same hex under two names. |
| Social links        | `github.com/lburdman` appears in `Footer.astro:16` and `ContactSection.astro:16`; LinkedIn likewise; display forms duplicated again in both dictionaries. `README.md:274-276` documents three files to edit. Needs one `src/config/site.ts`.          |

**Status (checked 2026-11-28): Resolved except where noted** (all file references in the table are historical):

- `.gitignore` — **resolved**: ignores `coverage/` and `.atl/` (`.gitignore:6,22`). `.atl/` does not exist in this checkout, so the old `format:check` failure was not reproduced.
- `.prettierignore` — **resolved**: exists and excludes `dist/`, `coverage/`, `.astro/`, `node_modules/` and `package-lock.json`; its header cites this finding.
- `tsconfig.json` — **resolved**: `noUncheckedIndexedAccess: true` is set at `tsconfig.json:9`, with `exactOptionalPropertyTypes`; `include` now covers `tests`, `scripts` and `vitest.config.ts` (`:17`).
- Node pinning — **partly resolved**: `.nvmrc` exists (`22.23.2`) and `deploy.yml` reads it through `node-version-file: .nvmrc` (`:39,113`) instead of a floating `'24'`. `engines.node` is `>=22.12.0` (`package.json:8`) and nothing in CI tests that floor — **still open**. `README.md` documents the Node 22.18 type-stripping caveat.
- `BaseLayout.astro` placement — **resolved**: `src/layouts/BaseLayout.astro` (alongside `PageLayout.astro`).
- Naming — **resolved by rewrite**: no `*Section` component remains among the page components (`src/components/home/{Hero,Contact,SelectedProjects,…}.astro`); `ui/Section.astro` is a deliberate primitive.
- Palette — **partly re-verified**: `tailwind.config.ts` no longer exists, and `src/styles/global.css:13-14` imports Tailwind and `tokens.css`, the single token file. Whether any hex is still restated elsewhere was **not re-verified**.
- Social links — **resolved**: `src/config/site.ts:61-71` holds the GitHub, LinkedIn and email entries and states that nothing else may hardcode them (`:4`); `README.md:87` points there. The dictionaries carry only the labels (`en.ts:262`, `es.ts:262`).

---

## Performance

**Section status (checked 2026-11-28):** the numbers in this section describe the Astro 4.16 build and **no longer hold**; see each item. Measured on the current `npm run build`: `dist/_astro/*.js` totals 365,586 bytes uncompressed (gzipped size not measured), dominated by `client.DnM_O5Vj.js` (184,048 B, the React runtime), `gsap.wzadwL2c.js` (69,969 B), `TechnicalWorlds.CC2MsZIs.js` (54,279 B) and `ScrollTrigger.BXR6Gh-7.js` (42,760 B).

Genuinely lean and mostly correct. Total client JS is ~1 KB across three inline scripts (217 B menu toggle, 404/408 B filters), all `type="module"` and therefore deferred. No framework runtime, no hydration, no analytics, no CDN JS. Tailwind purge works — 19 KB uncompressed CSS, ~4–5 KB gzipped.

**Status (checked 2026-11-28): Superseded — the claim is false for the current site.** Client JS is ~357 KiB uncompressed (365,586 B across `dist/_astro/*.js`), not ~1 KB. The site now ships React 19 islands and GSAP with ScrollTrigger (`package.json:36-38`, `astro.config.mjs:92`), as `docs/ARCHITECTURE.md` and `docs/MOTION_SYSTEM.md` describe. Only the small modules are still tiny (`page-lifecycle` 315 B, `media` 368 B, `magnet-field` 870 B). CSS is no longer 19 KB: `dist/_astro/PageLayout.DGV-5djr.css` is 35,863 B and `index.D6X2AGAa.css` 29,555 B uncompressed (gzipped not measured). The README Stack section is consistent with this (it says React loads only in the components that need it), so it was left alone.

**HIGH — render-blocking Google Fonts.** `BaseLayout.astro:57-62`. The comment says `<!-- Preload Inter font -->`; there is no preload — it is a plain blocking stylesheet on a third-party origin, creating a serial dependency (CSS must parse before font files are even discovered) on the critical path. It requests five weights; `300` is used exactly once (`Hero.astro:38`). Chrome's cache partitioning means there is no longer any shared-cache upside. **Fix:** self-host Inter as woff2, `@font-face` with `font-display: swap`, preload only above-the-fold weights.

**Status (checked 2026-11-28): Resolved** — there is no Google Fonts request: `dist/index.html` has zero occurrences of `googleapis`, and the CSP is `font-src 'self'`. Fonts are self-hosted through `@fontsource-variable/archivo` and `@fontsource/ibm-plex-mono` (`package.json:32-33`), imported in `src/styles/global.css:43-49` (the comment at `:36-40` records that every face ships `font-display: swap`) and emitted as hashed woff2 files in `dist/_astro/`. Inter is gone; the type is Archivo Variable plus IBM Plex Mono (`src/styles/tokens.css:219-229`). Whether the above-the-fold fonts are preloaded was **not verified**, and no page-speed measurement was taken.

**MEDIUM — raw `<img>` instead of `astro:assets`.** `projects/[slug].astro:53`. No `width`/`height` (CLS), no AVIF/WebP, no `srcset`. Currently latent — no project sets `coverImage`, so only the placeholder branch has ever rendered. Fix before the first real image lands.

**Status (checked 2026-11-28): Resolved** — there is no raw `<img>` in `src/`. The project detail route renders images through `astro:assets`: `src/pages/[...locale]/projects/[slug].astro:53` imports `Image` and uses it at `:347` and `:368`; `ProjectCard.astro:97,325`, `about.astro:23,99`, `WritingTimeline.astro:72,218` and `writing/[slug].astro:59,320,342` do the same. The build emitted 66 optimised WebP variants (`generating optimized images … 66/66`). The schema's `cover` is now a path inside the project directory (`src/content/schema.ts:127-130`) and projects ship media (e.g. `src/content/projects/augmenta/media/trust-boundary.webp`), so the "latent" caveat no longer applies. The `width`/`height` attributes in the built HTML were **not inspected**.

**Alt text is otherwise sound** — every decorative SVG carries `aria-hidden="true"`, verified across all 10 sites.

**Status (checked 2026-11-28): Not re-verified** — the SVG markup was rewritten (`src/components/visuals/**`); this pass did not count `aria-hidden` sites.

---

## Suggested order of work

_Status of each step (checked 2026-11-28, from the finding statuses above; the step text is unchanged):_

1. ESLint parser + `--ext` + CI lint step (1.1) — unblocks everything else and stops the "make it disappear" pattern at the gate. **Done.**
2. `hreflang` absolute URLs + sitemap registration + `og:image` (1.2, 1.7, 1.4) — three small changes, the largest external impact. **Done.**
3. Hero locale + résumé asset (1.3, 1.5) — two broken user paths, minutes of work. **Partly done:** the Hero locale is fixed; the résumé links are gated off because no PDF ships (`SITE.resumePath` is `null`), so shipping the PDF is **pending**.
4. `vitest` alias, `isVisible` predicate, schema test importing the real schema (1.6, 2.1, 3.1). **Done** (test imports still use relative paths rather than `@/`).
5. A11y pass: About `<h1>`, skip link, reduced-motion (with the `.animate-in` override), contrast tokens, menu Escape handling (2.2–2.7). **Done.**
6. Collapse the EN/ES page pairs and move the remaining hardcoded strings into `UIStrings` (5.1, 2.8) — after which most of this class of bug cannot recur. **Done.**
7. Hygiene: `.gitignore`, `.prettierignore`, `npm audit fix`, `.nvmrc` (4, 5.5). **Partly done:** `.gitignore`, `.prettierignore` and `.nvmrc` exist; `npm audit fix` is **superseded** by the Astro 7 migration and no audit was re-run (**not re-verified**); the Node `>=22.12.0` floor is still untested in CI (5.5).

The other Priority 4 items (least-privilege workflow permissions, CSP, `https://` URL schema, SHA-pinned Actions) were never on this list and are all done.

---

## Priority 6 — Defects found live in pass 3 (2026-08-28)

**Section status (checked 2026-11-28):** these findings are newer than the Astro 7 rewrite, so their citations are still accurate (they cite no line numbers). Each item was re-checked against the current tree and is recorded below as fixed-and-guarded; the browser measurements themselves were not repeated.

Added to the do-not-reintroduce baseline. All four had **shipped to production**.
None raised a console error, none was visible in source review, and none would
have been caught by the existing test suite. Every one was found by measuring
rendered output in a real browser against the production build.

The common thread is worth more than the individual fixes: `astro dev` serves no
CSP, and an SVG that computes to nothing still renders as valid, silent markup.
"It looks right in dev" and "the tests pass" were both true the whole time.

### 6.1 A `pathLength` dash under `vector-effect: non-scaling-stroke`

`pathLength` normalises a path in **user** space. `vector-effect:
non-scaling-stroke` measures dash array, width and offset in **screen** space.
An element carrying both paints `1/scale` of itself, silently.

No element transform is needed to trigger it. Every stage SVG is
`viewBox="0 0 320 200"` rendered at up to 544 CSS px, so the plain viewport
scale is up to **1.70x** and a finished `stroke-dasharray: 100 100` covers
1/1.70 = **58.8%**. Measured across nine elements, every painted fraction landed
on 1/scale and none on 100%: the Bloch sphere's rim was a **broken circle** with
41.4% of its arc absent, and the FPGA selected route painted **27.8%** and never
reached its destination block. Four more elements tiled the pattern 1.70x and
drew **two pulses on a strip that has one clock edge to mark**.

**The fix is to drop `vector-effect` from every element that declares
`pathLength`**, which is scale-invariant by construction: with both quantities
in user space, `100 100` over `pathLength="100"` is the whole path by
definition, and no viewport number appears in the fix at all. The trade is
deliberate — **ground** (grid, rules, ticks, outlines, frame) keeps a constant
pen; **subject** (accent lines, signals, pulses, anything whose _length_ is the
meaning) is drawn in the plate's own units, like its geometry and type already
are. `tests/stroke-space.test.ts` now fails if any `pathLength` element is
reached by a `non-scaling-stroke` rule.

**Two earlier diagnoses of this defect were wrong, which is the lesson worth
keeping.** The first blamed a specific element transform and "fixed" it by
adding `pathLength="100"` to the FPGA route — a no-op that left the defect
shipping and made the code look correct. The second, recorded in this file and
in `docs/MOTION_SYSTEM.md`, called it "a dashed stroke under a _scaled group_",
which is also wrong: there is no group, only the viewport. A plausible cause
that explains the symptom is not the cause. This one was only settled by
measuring the painted fraction at three viewport widths and watching every
figure land on 1/scale.

**Status (checked 2026-11-28): Resolved and guarded; still accurate** — `tests/stroke-space.test.ts` exists and tests `pathLength` against `non-scaling-stroke` rules, and `vector-effect` remains in `src/components/home/TechnicalWorlds.astro`, `src/components/visuals/spine/LayerSpine.astro` and `src/lib/worlds/resonance.ts`. Which elements still carry `vector-effect` was **not re-verified** beyond the test passing, and the painted-fraction measurement was not repeated in a browser. `docs/REDESIGN_DECISIONS.md:594` also cites this finding.

### 6.2 An arrival animation replacing a resting value instead of composing with it

The Bloch sphere's entry animated `opacity: 0 → 1` on a group whose glass veil
rested at `opacity: 0.1`. The animation replaced that value rather than
multiplying it, leaving **an opaque disc over the whole sphere**. Fixed by moving
the resting value to a `fill-opacity` attribute so the two compose.

General form: a property written per frame by script must not also be set for
that element in the stylesheet, and a property animated by CSS must not be the
same one a resting value depends on. Keep them on different properties and add a
guard test.

**Status (checked 2026-11-28): Resolved; still accurate** — the Bloch veil's resting value is a `fill-opacity` attribute (`src/components/visuals/worlds/stages/BlochStage.tsx:443`, `fillOpacity="0.1"`), and script writes use `stroke-opacity`/`fill-opacity` attributes on separate groups (`:144-149`). The guard test was not located by name in this pass — **not re-verified** that a test asserts this exact composition rule.

### 6.3 A test whose scope silently widened when a section was renamed

`tests/decision-landscape.test.ts` scoped itself with
`slice(indexOf(start), indexOf(end))`. When the Bloch sphere renamed the end
marker, `indexOf` returned `-1` and `slice(start, -1)` ran to the end of the
file, so an "exactly one accent object" assertion began silently inspecting every
other stage's rules. It passed for the wrong reason.

Any `indexOf`-delimited slice in a test must assert that **both** markers were
found. This is 3.2's pattern — a test block that cannot fail — in a new costume.

**Status (checked 2026-11-28): Resolved; still accurate** — `tests/decision-landscape.test.ts` now asserts both markers before slicing, in both places it slices: `:385-389` (`expect(start).toBeGreaterThan(-1)`, `expect(end).toBeGreaterThan(start)`) and `:422-426`, with a comment at `:418-421` recording the failure mode. Other `indexOf`-delimited slices elsewhere in `tests/` were **not audited**.
