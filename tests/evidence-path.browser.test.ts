import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EVIDENCE_PATH_SLUGS } from '../src/config/evidence-path';
import { useTranslations, type Locale } from '../src/i18n';
import { findChrome, launchBrowser, serveStatic, type Browser, type Page, type StaticSite } from './helpers/browser';

/**
 * The homepage evidence path, rendered in a real browser.
 *
 * Same harness and same skip policy as `mobile-menu.browser.test.ts`: needs a
 * Chrome/Chromium (`CHROME_PATH` or a standard install), is skipped loudly
 * without one, and fails when `CI` or `REQUIRE_BROWSER` is set.
 *
 * For each language at a desktop and a phone viewport it checks that the block
 * is laid out (not hidden), that the page does not scroll sideways, that every
 * internal link in it resolves to a built page when actually fetched, and that
 * the keyboard alone reaches every link in the block, in document order.
 * Viewport emulation is not a physical device; no touch or screen-reader claim
 * is made.
 */

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const BASE = '/portfolio';
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;
const ROUTES: readonly { locale: Locale; path: string }[] = [
  { locale: 'en', path: '/' },
  { locale: 'es', path: '/es/' },
];

const chrome = findChrome();
const mustRun = Boolean(process.env.CI ?? process.env.REQUIRE_BROWSER);

if (!chrome && !mustRun) {
  console.warn('[evidence-path.browser] SKIPPED: no Chrome/Chromium found. Set CHROME_PATH to run these checks.');
}

const LINKS = `[...document.querySelectorAll('[data-evidence-path] a[href]')].map((a) => a.getAttribute('href'))`;

describe.skipIf(!chrome && !mustRun)('evidence path in a real browser', () => {
  let site: StaticSite;
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    if (!chrome)
      throw new Error('No Chrome/Chromium found and CI/REQUIRE_BROWSER is set. Install one or set CHROME_PATH.');
    site = await serveStatic(DIST, BASE);
    browser = await launchBrowser(chrome);
    page = await browser.newPage();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  describe.each(ROUTES)('$locale $path', ({ locale, path }) => {
    const t = useTranslations(locale);

    describe.each(VIEWPORTS)('$name viewport', ({ width, height }) => {
      it('shows the block without horizontal overflow', async () => {
        await page.setViewport(width, height);
        await page.goto(`${site.origin}${BASE}${path}`);

        const metrics = await page.evaluate<{
          shown: boolean;
          items: number;
          overflow: boolean;
          lang: string;
        }>(`(() => {
          const block = document.querySelector('[data-evidence-path]');
          return {
            shown: Boolean(block) && block.getClientRects().length > 0,
            items: block ? block.querySelectorAll('ol > li').length : 0,
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            lang: document.documentElement.lang,
          };
        })()`);

        expect(metrics.shown).toBe(true);
        expect(metrics.items).toBe(EVIDENCE_PATH_SLUGS.length);
        expect(metrics.overflow).toBe(false);
        expect(metrics.lang).toBe(locale);
      });

      it('resolves every internal link to a built page', async () => {
        await page.goto(`${site.origin}${BASE}${path}`);
        const hrefs = await page.evaluate<string[]>(LINKS);
        const internal = hrefs.filter((href) => href.startsWith('/'));
        expect(internal.length).toBeGreaterThanOrEqual(EVIDENCE_PATH_SLUGS.length);

        for (const href of internal) {
          const response = await fetch(`${site.origin}${href}`);
          expect(response.status, href).toBe(200);
        }
      });

      it('reaches every link in the block with Tab, in order, with a visible focus target', async () => {
        await page.goto(`${site.origin}${BASE}${path}`);
        const hrefs = await page.evaluate<string[]>(LINKS);

        await page.evaluate(`(() => {
          const first = document.querySelector('[data-evidence-path] a[href]');
          first.scrollIntoView({ block: 'center' });
          // Park focus on the element just before the block so the next Tab lands inside it.
          const focusable = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
            .filter((el) => el.getClientRects().length > 0 && el.tabIndex >= 0);
          const index = focusable.indexOf(first);
          focusable[index - 1].focus();
          return true;
        })()`);

        const visited: string[] = [];
        for (let i = 0; i < hrefs.length; i++) {
          await page.press('Tab');
          const focused = await page.evaluate<{ href: string | null; inBlock: boolean; visible: boolean }>(`(() => {
            const a = document.activeElement;
            const r = a.getBoundingClientRect();
            return {
              href: a.getAttribute('href'),
              inBlock: Boolean(a.closest('[data-evidence-path]')),
              visible: r.width > 0 && r.height > 0,
            };
          })()`);
          expect(focused.inBlock, `Tab ${i + 1} stays in the block`).toBe(true);
          expect(focused.visible).toBe(true);
          visited.push(focused.href ?? '');
        }

        expect(visited).toEqual(hrefs);
      });

      it('names the case-study link of every item in the page language', async () => {
        await page.goto(`${site.origin}${BASE}${path}`);
        const labels = await page.evaluate<string[]>(
          `[...document.querySelectorAll('[data-evidence-path] a[href]')].map((a) => a.getAttribute('aria-label') ?? '')`,
        );
        expect(labels.filter((label) => label.startsWith(t.a11y.evidenceCaseLabel('').trim()))).toHaveLength(
          EVIDENCE_PATH_SLUGS.length,
        );
      });
    });
  });
});
