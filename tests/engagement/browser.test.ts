import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { z } from 'zod';

const browser = process.env.BUSYNC_TEST_CHROME;
const demo = process.env.BUSYNC_TEST_WEB_URL;

async function eventually<T>(read: () => Promise<T>, description: string, timeout = 7500) {
  const deadline = Date.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

interface DevToolsMessage {
  id?: number;
  result?: unknown;
  error?: { message: string };
  method?: string;
}

async function connectDebugger(url: string) {
  const websocket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    websocket.addEventListener('open', () => resolve(), { once: true });
    websocket.addEventListener(
      'error',
      () => reject(new Error('Chrome debugger could not connect.')),
      { once: true },
    );
  });
  let id = 0;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (reason: Error) => void }
  >();
  const exceptions: string[] = [];
  websocket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as DevToolsMessage;
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.method);
    if (!message.id) return;
    const call = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) call?.reject(new Error(message.error.message));
    else call?.resolve(message.result);
  });

  async function send(method: string, params: Record<string, unknown> = {}) {
    const current = ++id;
    return new Promise<unknown>((resolve, reject) => {
      pending.set(current, { resolve, reject });
      websocket.send(JSON.stringify({ id: current, method, params }));
    });
  }

  async function evaluate(expression: string) {
    const response = z
      .object({
        result: z.object({ value: z.unknown().optional() }),
        exceptionDetails: z.unknown().optional(),
      })
      .parse(
        await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
      );
    assert.equal(response.exceptionDetails, undefined, `Browser expression failed: ${expression}`);
    return response.result.value;
  }

  function until(expression: string, description: string) {
    return eventually(() => evaluate(`Boolean(${expression})`), description);
  }

  return { send, evaluate, until, exceptions, close: () => websocket.close() };
}

test(
  'Developer B browser flows are usable with keyboard, phone layouts, and scoped sessions',
  {
    skip: !browser || !demo,
    timeout: 70_000,
  },
  async (t) => {
    assert.ok(browser && demo);
    const url = new URL(demo);
    assert.ok(
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname),
      'Use the isolated local synthetic preview for browser tests.',
    );
    const profile = await mkdtemp(join(tmpdir(), 'busync-browser-'));
    const chrome = spawn(
      browser,
      [
        '--headless=new',
        '--disable-background-networking',
        '--no-first-run',
        `--user-data-dir=${profile}`,
        '--remote-debugging-port=0',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    let launchFailed: Error | undefined;
    chrome.once('error', (error) => {
      launchFailed = error;
    });
    t.after(async () => {
      if (chrome.pid !== undefined && chrome.exitCode === null && chrome.signalCode === null) {
        await new Promise<void>((resolve) => {
          chrome.once('exit', () => resolve());
          chrome.kill();
        });
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    });
    const port = await eventually(async () => {
      if (launchFailed) throw launchFailed;
      const details = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return details.split('\n')[0];
    }, 'Chrome debugging port');
    const browserTabs = await fetch(`http://127.0.0.1:${port}/json/list`);
    const pages = z
      .array(z.object({ type: z.string(), webSocketDebuggerUrl: z.string() }))
      .parse(await browserTabs.json());
    const tab = pages.find(({ type }) => type === 'page');
    assert.ok(tab);
    const page = await connectDebugger(tab.webSocketDebuggerUrl);
    t.after(page.close);
    await page.send('Runtime.enable');
    await page.send('Page.enable');

    async function viewport(width: number, height: number, mobile: boolean) {
      await page.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        mobile,
        deviceScaleFactor: 1,
      });
    }
    async function click(selector: string) {
      const lookup = `document.querySelector(${JSON.stringify(selector)})`;
      await page.until(lookup, selector);
      await page.evaluate(
        `(() => { const button = ${lookup}; button.focus(); button.click(); })()`,
      );
    }

    await viewport(320, 730, true);
    await page.send('Page.navigate', { url: url.href });
    await page.until(
      'document.querySelector("input[name=email]") && !document.querySelector(".feedback.error")',
      'student sign-in form',
    );
    assert.equal(await page.evaluate('document.querySelector(".sign-in img") === null'), true);
    await page.until(
      'document.querySelector(".auth-network")?.getBoundingClientRect().width > 100',
      'responsive CSS route artwork',
    );
    await click('button[aria-label="Show password"]');
    assert.equal(
      await page.evaluate('document.querySelector("input[name=password]").type'),
      'text',
    );
    await click('button[aria-label="Hide password"]');

    const password = process.env.BUSYNC_PREVIEW_PASSWORD ?? 'BusyncDemo2026!';
    await page.evaluate(`(() => {
    document.querySelector('input[name=email]').value = 'student@busync.example';
    document.querySelector('input[name=password]').value = ${JSON.stringify(password)};
    document.querySelector('form').requestSubmit();
  })()`);
    await page.until(
      'location.pathname === "/student" && document.body.innerText.includes("Library Junction")',
      'assigned student journey',
    );
    for (const width of [320, 390, 430]) {
      await viewport(width, 820, true);
      await page.until(
        'document.documentElement.scrollWidth <= window.innerWidth',
        `no overflow at ${width}px`,
      );
      assert.equal(
        await page.evaluate('getComputedStyle(document.querySelector(".mobile-dock")).display'),
        'grid',
      );
    }
    await click('.mobile-dock button');
    await page.until('document.querySelector("#portal-menu")?.open', 'open portal menu');
    await page.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await page.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await page.until(
      '!document.querySelector("#portal-menu").open && document.activeElement.matches(".mobile-dock button")',
      'menu focus restoration',
    );

    await click('.journey-card a[href^="/student/track/"]');
    await page.until(
      'location.pathname.startsWith("/student/track/") && document.body.innerText.includes("Campus Gate")',
      'assigned journey opens the real transport tracker',
    );
    await page.send('Page.navigate', { url: new URL('/student', url).href });
    await page.until(
      'document.querySelector(\'.journey-card a[href^="/student/leave?"]\')',
      'journey leave shortcut',
    );
    await click('.journey-card a[href^="/student/leave?"]');
    await page.until(
      'location.pathname === "/student/leave" && document.querySelector("input[type=date]")',
      'prefilled leave form',
    );
    assert.equal(
      await page.evaluate('Boolean(new URL(location.href).searchParams.get("date"))'),
      true,
    );
    await page.evaluate('document.querySelector("form").requestSubmit()');
    await page.until(
      'document.body.innerText.includes("Confirm non-travel")',
      'affected journey preview',
    );

    await viewport(1440, 900, false);
    await page.until(
      'getComputedStyle(document.querySelector(".mobile-dock")).display === "none"',
      'desktop portal navigation',
    );
    await page.send('Page.navigate', { url: new URL('/admin/users', url).href });
    await page.until(
      'document.body.innerText.includes("Access restricted")',
      'student denied an administrator route',
    );
    assert.deepEqual(page.exceptions, []);
  },
);
