import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

/**
 * A real-browser harness with no new dependency.
 *
 * The repo has no Playwright, Puppeteer or jsdom, and `package-lock.json` is
 * not ours to change for a test. What it does have is Node 22 (global
 * `WebSocket`) and, on any developer machine or GitHub-hosted runner, a Chrome.
 * Chrome speaks the DevTools Protocol over a WebSocket, which is all a keyboard
 * and pointer test needs: `Input.dispatchKeyEvent` produces trusted key events
 * that run the browser's own focus navigation, and
 * `Emulation.setDeviceMetricsOverride` gives a real mobile viewport whose
 * `matchMedia` listeners fire when it is resized.
 *
 * This is deliberately a thin client, not a framework. It exposes only what
 * `tests/mobile-menu.browser.test.ts` uses.
 */

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/** Path of a usable Chrome/Chromium, or `null` when the machine has none. */
export function findChrome(): string | null {
  for (const candidate of CANDIDATES) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
};

export interface StaticSite {
  /** `http://127.0.0.1:<port>` */
  origin: string;
  close(): Promise<void>;
}

/**
 * Serves `root` (the built `dist/`) under `base`, the way GitHub Pages serves a
 * project site: `/portfolio/es/` reads `dist/es/index.html`. Loopback only, no
 * network beyond this machine.
 */
export async function serveStatic(root: string, base: string): Promise<StaticSite> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (!pathname.startsWith(`${base}/`)) {
      res.writeHead(404).end('outside base');
      return;
    }
    pathname = pathname.slice(base.length);
    let file = normalize(join(root, pathname));
    if (file !== root && !file.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('static server has no port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

export interface Page {
  /** Navigates and resolves once the document has finished loading. */
  goto(url: string): Promise<void>;
  /** Evaluates `expression` in the page and returns its JSON value. */
  evaluate<T>(expression: string): Promise<T>;
  /** Polls `expression` until it is truthy; throws with `description` on timeout. */
  waitFor(expression: string, description: string, timeoutMs?: number): Promise<void>;
  /** A trusted key press (down + up) going through the browser's default actions. */
  press(key: 'Tab' | 'Escape' | 'Enter', options?: { shift?: boolean }): Promise<void>;
  /** A trusted left click at viewport coordinates. */
  click(x: number, y: number): Promise<void>;
  /** Resizes the emulated viewport; `mobile` turns on the phone-style meta-viewport path. */
  setViewport(width: number, height: number): Promise<void>;
}

export interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

const KEYS = {
  Tab: { code: 'Tab', vk: 9 },
  Escape: { code: 'Escape', vk: 27 },
  Enter: { code: 'Enter', vk: 13 },
} as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function launchBrowser(executable: string): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), 'portfolio-chrome-'));
  const child: ChildProcess = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-background-networking',
      '--no-sandbox',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome did not report a DevTools port in 20s')), 20_000);
    let buffer = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(buffer);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (code ${code})`));
    });
  });

  const sockets: WebSocket[] = [];

  async function newPage(): Promise<Page> {
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    const target = (await response.json()) as { webSocketDebuggerUrl: string };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('DevTools socket failed to open')), { once: true });
    });

    let nextId = 0;
    const pending = new Map<number, Pending>();
    let loadWaiters: Array<() => void> = [];

    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        method?: string;
        result?: unknown;
        error?: { message: string };
      };
      if (message.id !== undefined) {
        const entry = pending.get(message.id);
        if (!entry) return;
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message));
        else entry.resolve(message.result);
      } else if (message.method === 'Page.loadEventFired') {
        const waiters = loadWaiters;
        loadWaiters = [];
        for (const wake of waiters) wake();
      }
    });

    const send = <T = unknown>(method: string, params: Record<string, unknown> = {}) =>
      new Promise<T>((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Runtime.enable');

    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await send<{
        result: { value?: T };
        exceptionDetails?: { text: string; exception?: { description?: string } };
      }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      }
      return result.result.value as T;
    };

    const waitFor: Page['waitFor'] = async (expression, description, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        try {
          if (await evaluate<boolean>(`Boolean(${expression})`)) return;
        } catch {
          // The execution context is briefly gone while a navigation commits.
        }
        if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${description}`);
        await sleep(25);
      }
    };

    return {
      async goto(url) {
        const loaded = new Promise<void>((resolve) => loadWaiters.push(resolve));
        await send('Page.navigate', { url });
        await loaded;
        // Module scripts run before `load`, but the menu script is hoisted and inline;
        // wait for its observable effect rather than assuming ordering.
        await waitFor(`document.readyState === 'complete'`, 'document complete');
      },
      evaluate,
      waitFor,
      async press(key, { shift = false } = {}) {
        const { code, vk } = KEYS[key];
        const base = {
          key,
          code,
          windowsVirtualKeyCode: vk,
          nativeVirtualKeyCode: vk,
          modifiers: shift ? 8 : 0,
        };
        // Enter must carry `text` to produce the `keypress` that activates a button.
        const down = key === 'Enter' ? { type: 'keyDown', text: '\r' } : { type: 'rawKeyDown' };
        await send('Input.dispatchKeyEvent', { ...down, ...base });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      },
      async click(x, y) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      },
      async setViewport(width, height) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 2,
          mobile: width < 768,
        });
      },
    };
  }

  return {
    newPage,
    async close() {
      for (const ws of sockets) ws.close();
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGKILL');
      await exited;
      // Chrome's helper processes can still be flushing the profile for a moment
      // after the main process is gone; a leftover temp dir is not a test failure.
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        /* best effort */
      }
    },
  };
}
