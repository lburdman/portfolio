import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PRIMARY_NAV } from '../src/config/navigation';
import { localizePath, useTranslations, type Locale } from '../src/i18n';
import { findChrome, launchBrowser, serveStatic, type Browser, type Page, type StaticSite } from './helpers/browser';

/**
 * The mobile menu, driven in a real browser at a phone-sized viewport.
 *
 * ── Why this file exists ────────────────────────────────────────────────────
 *
 * AUDIT 2.7 fixed four keyboard/focus defects in `MobileMenu.astro` and the
 * record said, accurately, "no test exercises this behaviour". The behaviour is
 * a client script — focus movement, a Tab trap, `pointerdown`, a `matchMedia`
 * listener — so a test that reads the source (or the SSR HTML) proves that the
 * words are there, not that Tab stays inside. This suite loads the **built**
 * `dist/` in Chrome and sends trusted key and pointer events through the
 * DevTools Protocol, so the browser's own focus navigation is what is under test.
 *
 * ── What it needs, and what happens without it ──────────────────────────────
 *
 * A Chrome/Chromium binary (`CHROME_PATH`, or a standard install location) and
 * the `dist/` that `tests/global-setup.ts` builds. There is no dependency to
 * install. With no browser the suite is skipped *loudly* on a developer machine,
 * and FAILS when `CI` or `REQUIRE_BROWSER` is set: a gate that silently turns
 * itself off is a false green.
 *
 * Viewport emulation is not a physical device. Nothing here claims touch,
 * on-screen-keyboard or screen-reader behaviour; it is Chrome headless with a
 * 390×844 mobile viewport and a trusted keyboard/mouse.
 *
 * ── Locales ─────────────────────────────────────────────────────────────────
 *
 * Every assertion about wording is read from the dictionaries for the route's
 * locale (`useTranslations`), so a Spanish page showing an English label — the
 * audit 2.8 defect — fails here.
 */

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const BASE = '/portfolio';
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1024, height: 768 };

const chrome = findChrome();
const mustRun = Boolean(process.env.CI ?? process.env.REQUIRE_BROWSER);

if (!chrome && !mustRun) {
  console.warn(
    '[mobile-menu.browser] SKIPPED: no Chrome/Chromium found. Set CHROME_PATH to run the real-browser menu checks.',
  );
}

interface Route {
  locale: Locale;
  /** Path relative to the base, with leading and trailing slash. */
  path: string;
  /** True when the Contact entry is a same-document hash link on this page. */
  hashIsSameDocument: boolean;
}

/** Representative routes: both home pages, plus an interior page in each language. */
const ROUTES: readonly Route[] = [
  { locale: 'en', path: '/', hashIsSameDocument: true },
  { locale: 'es', path: '/es/', hashIsSameDocument: true },
  { locale: 'en', path: '/writing/', hashIsSameDocument: false },
  { locale: 'es', path: '/es/projects/', hashIsSameDocument: false },
];

interface MenuState {
  expanded: string | null;
  label: string | null;
  panelHidden: boolean;
  panelRendered: boolean;
  bodyLocked: boolean;
  /** `toggle`, `link:<index>`, `other:<tag>`. */
  focus: string;
}

const STATE = `(() => {
  const toggle = document.querySelector('[data-menu-toggle]');
  const panel = document.querySelector('[data-menu-panel]');
  const links = [...panel.querySelectorAll('a[href]')];
  const a = document.activeElement;
  const i = links.indexOf(a);
  return {
    expanded: toggle.getAttribute('aria-expanded'),
    label: toggle.getAttribute('aria-label'),
    panelHidden: panel.hidden,
    panelRendered: panel.getClientRects().length > 0,
    bodyLocked: document.body.hasAttribute('data-menu-open'),
    focus: a === toggle ? 'toggle' : i >= 0 ? 'link:' + i : 'other:' + (a ? a.tagName : 'none'),
  };
})()`;

const CENTER_OF = (selector: string) => `(() => {
  const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`;

/** A point inside the header that is on no link or button — a genuine "outside" click. */
const BLANK_HEADER_POINT = `(() => {
  const header = document.querySelector('header[data-nav]');
  const r = header.getBoundingClientRect();
  const y = r.top + r.height / 2;
  for (let x = 2; x < innerWidth; x += 2) {
    const el = document.elementFromPoint(x, y);
    if (el && header.contains(el) && !el.closest('a, button, [data-menu-panel]')) return { x, y };
  }
  return null;
})()`;

describe.skipIf(!chrome && !mustRun)('mobile menu in a real browser', () => {
  let site: StaticSite;
  let browser: Browser;
  let page: Page;

  const state = () => page.evaluate<MenuState>(STATE);
  const tap = async (selector: string) => {
    const { x, y } = await page.evaluate<{ x: number; y: number }>(CENTER_OF(selector));
    await page.click(x, y);
  };
  const linkSelector = (index: number) => `[data-menu-panel] li:nth-child(${index + 1}) a`;

  async function openMenu(): Promise<void> {
    await tap('[data-menu-toggle]');
    await page.waitFor(
      `document.querySelector('[data-menu-toggle]').getAttribute('aria-expanded') === 'true'`,
      'menu open',
    );
  }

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

  describe.each(ROUTES)('$locale $path', (route) => {
    const t = useTranslations(route.locale);
    const url = () => `${site.origin}${BASE}${route.path}`;

    beforeEach(async () => {
      await page.setViewport(MOBILE.width, MOBILE.height);
      await page.goto(url());
      // The inline script has run once the toggle answers to a click; waiting on
      // matchMedia is a cheap proxy that it has at least been evaluated.
      await page.waitFor(`document.querySelector('[data-menu-toggle]')`, 'toggle present');
    }, 30_000);

    it('starts closed, with localized, correctly wired controls', async () => {
      expect(await page.evaluate<string>('document.documentElement.lang')).toBe(route.locale);
      const wiring = await page.evaluate<{
        controls: string | null;
        panelId: string;
        navLabel: string | null;
        labels: string[];
        toggleVisible: boolean;
      }>(`(() => {
        const toggle = document.querySelector('[data-menu-toggle]');
        const panel = document.querySelector('[data-menu-panel]');
        return {
          controls: toggle.getAttribute('aria-controls'),
          panelId: panel.id,
          navLabel: panel.querySelector('nav').getAttribute('aria-label'),
          labels: [...panel.querySelectorAll('.menu-panel__label')].map((n) => n.textContent.trim()),
          toggleVisible: toggle.getClientRects().length > 0,
        };
      })()`);

      expect(wiring.toggleVisible).toBe(true);
      expect(wiring.controls).toBe(wiring.panelId);
      expect(wiring.navLabel).toBe(t.a11y.mobileNavigation);
      expect(wiring.labels).toEqual(PRIMARY_NAV.map((item) => t.nav[item.labelKey]));

      expect(await state()).toMatchObject({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelHidden: true,
        panelRendered: false,
        bodyLocked: false,
      });
    });

    it('opens on click: aria-expanded, label, visible panel, scroll lock, focus on the first link', async () => {
      await openMenu();
      expect(await state()).toEqual({
        expanded: 'true',
        label: t.a11y.closeMenu,
        panelHidden: false,
        panelRendered: true,
        bodyLocked: true,
        focus: 'link:0',
      });
    });

    it('opens from the keyboard (Enter on the focused toggle)', async () => {
      await page.evaluate(`document.querySelector('[data-menu-toggle]').focus()`);
      await page.press('Enter');
      await page.waitFor(
        `document.querySelector('[data-menu-toggle]').getAttribute('aria-expanded') === 'true'`,
        'open via Enter',
      );
      expect(await state()).toMatchObject({ expanded: 'true', label: t.a11y.closeMenu, focus: 'link:0' });
    });

    it('toggles closed again from the toggle and restores its label and focus', async () => {
      await openMenu();
      await tap('[data-menu-toggle]');
      await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'menu closed');
      expect(await state()).toEqual({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelHidden: true,
        panelRendered: false,
        bodyLocked: false,
        focus: 'toggle',
      });
    });

    it('Escape closes the menu and returns focus to the toggle', async () => {
      await openMenu();
      expect((await state()).focus).toBe('link:0');
      await page.press('Escape');
      await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'closed by Escape');
      expect(await state()).toEqual({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelHidden: true,
        panelRendered: false,
        bodyLocked: false,
        focus: 'toggle',
      });
    });

    it('Escape also closes the menu while focus is on the toggle itself', async () => {
      await openMenu();
      await page.evaluate(`document.querySelector('[data-menu-toggle]').focus()`);
      await page.press('Escape');
      await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'closed by Escape on toggle');
      expect(await state()).toMatchObject({ expanded: 'false', focus: 'toggle' });
    });

    it('Tab never leaves [toggle, …links]: it walks forward through every item and wraps', async () => {
      await openMenu();
      const count = PRIMARY_NAV.length;
      const visited: string[] = [(await state()).focus];
      for (let step = 0; step < count + 2; step += 1) {
        await page.press('Tab');
        visited.push((await state()).focus);
      }
      const expected = ['link:0', 'link:1', 'link:2', 'link:3', 'toggle', 'link:0', 'link:1'];
      expect(count).toBe(4);
      expect(visited).toEqual(expected);
      expect((await state()).expanded).toBe('true');
    });

    it('Shift+Tab never leaves the cycle: first link → toggle → last link → back up', async () => {
      await openMenu();
      const visited: string[] = [(await state()).focus];
      for (let step = 0; step < 4; step += 1) {
        await page.press('Tab', { shift: true });
        visited.push((await state()).focus);
      }
      expect(visited).toEqual(['link:0', 'toggle', 'link:3', 'link:2', 'link:1']);
    });

    it('pulls focus back into the cycle if it has escaped to the header behind the panel', async () => {
      await openMenu();
      // The language switcher sits before the toggle in the header, outside the trap.
      await page.evaluate(
        `document.querySelector('header[data-nav] a[hreflang], header[data-nav] .nav__aside a').focus()`,
      );
      expect((await state()).focus).toMatch(/^other:/);
      await page.press('Tab');
      expect((await state()).focus).toBe('toggle');
    });

    it('activating a link closes the menu and leads to the localized destination', async () => {
      const contactIndex = PRIMARY_NAV.findIndex((item) => item.id === 'contact');
      const contactHref = `${localizePath('/', route.locale, BASE)}#contact`;
      const hrefs = await page.evaluate<string[]>(
        `[...document.querySelectorAll('[data-menu-panel] a[href]')].map((a) => a.getAttribute('href'))`,
      );
      expect(hrefs[contactIndex]).toBe(contactHref);

      if (route.hashIsSameDocument) {
        // Same-document navigation leaves the page alive, so the script — not a
        // teardown — has to dismiss the panel that would otherwise cover the target.
        await openMenu();
        await tap(linkSelector(contactIndex));
        await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'closed after hash link');
        expect(await page.evaluate<string>('location.hash')).toBe('#contact');
        expect(await state()).toMatchObject({ expanded: 'false', bodyLocked: false, panelRendered: false });
      }

      // A cross-document link (Projects) loads the localized page with the menu closed.
      const projectsIndex = PRIMARY_NAV.findIndex((item) => item.id === 'projects');
      const projectsPath = localizePath('/projects', route.locale, BASE);
      await page.goto(url());
      await openMenu();
      await tap(linkSelector(projectsIndex));
      await page.waitFor(`location.pathname === ${JSON.stringify(projectsPath)}`, `navigation to ${projectsPath}`);
      await page.waitFor(
        `document.readyState === 'complete' && document.querySelector('[data-menu-toggle]')`,
        'destination loaded',
      );
      expect(await page.evaluate<string>('document.documentElement.lang')).toBe(route.locale);
      expect(await state()).toMatchObject({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelHidden: true,
        bodyLocked: false,
      });
    });

    it('a click outside the panel and toggle closes the menu without stealing focus back', async () => {
      await openMenu();
      const point = await page.evaluate<{ x: number; y: number } | null>(BLANK_HEADER_POINT);
      expect(point, 'no blank spot in the header to click').not.toBeNull();
      await page.click(point!.x, point!.y);
      await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'closed by outside click');
      expect(await state()).toMatchObject({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelRendered: false,
        bodyLocked: false,
      });
    });

    it('a click inside the panel but off a link leaves the menu open', async () => {
      await openMenu();
      await page.click(MOBILE.width - 4, MOBILE.height - 4);
      expect((await state()).expanded).toBe('true');
    });

    it('growing to a desktop viewport closes the menu and hides the toggle', async () => {
      await openMenu();
      await page.setViewport(DESKTOP.width, DESKTOP.height);
      await page.waitFor(`document.querySelector('[data-menu-panel]').hidden`, 'closed on desktop breakpoint');
      expect(await state()).toMatchObject({
        expanded: 'false',
        label: t.a11y.toggleMenu,
        panelHidden: true,
        panelRendered: false,
        bodyLocked: false,
      });
      expect(
        await page.evaluate<boolean>(`document.querySelector('[data-menu-toggle]').getClientRects().length === 0`),
      ).toBe(true);
      // Desktop primary navigation takes over.
      expect(await page.evaluate<boolean>(`document.querySelector('.nav__primary').getClientRects().length > 0`)).toBe(
        true,
      );

      // Back to mobile: still closed, and it opens again.
      await page.setViewport(MOBILE.width, MOBILE.height);
      await page.waitFor(`document.querySelector('[data-menu-toggle]').getClientRects().length > 0`, 'toggle back');
      expect((await state()).expanded).toBe('false');
      await openMenu();
      expect((await state()).expanded).toBe('true');
    });
  });
});
